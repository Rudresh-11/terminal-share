import type { AIProvider } from "@/hooks/use-ai-config"
import type { HostSystem } from "@/hooks/use-session-presence"
import { claudeHeaders, isMockKey, localEndpoint, readJson } from "@/lib/ai-models"

export interface AIAnswer {
  response: string
  command: string
}

// Reasoning models spend from this same allowance before they write the answer.
const MAX_OUTPUT_TOKENS = 4096

const ANSWER_SCHEMA = {
  type: "object",
  properties: {
    response: { type: "string", description: "One or two plain sentences for the user" },
    command: { type: "string", description: "The shell command, or an empty string" },
  },
  required: ["response", "command"],
  additionalProperties: false,
}

function systemPrompt(system: HostSystem | null) {
  const target = system
    ? `The terminal runs ${system.shell || "the default shell"} on ${system.os || "an unknown system"}. Write commands for exactly that shell.`
    : "The host did not report its system. Assume bash on Linux unless the request says otherwise, and say so in the response."

  return `You turn a request into a shell command for a live terminal shared by several people.
${target}

Answer with JSON only, in this shape:
{"response": "what the command does, in one or two plain sentences", "command": "the command"}

- Keep the command short, on one line, and free of markdown.
- If the request is a question that needs no command, answer it in "response" and leave "command" empty.
- If the request is unclear, ask for what is missing in "response" and leave "command" empty.
- If the command deletes or overwrites anything, say exactly what in "response".`
}

/** Smaller local models wrap JSON in a code fence, or in chatter, even when told not to. */
export function parseAnswer(text: string): AIAnswer {
  const start = text.indexOf("{")
  const end = text.lastIndexOf("}")

  if (start !== -1 && end > start) {
    try {
      const parsed = JSON.parse(text.slice(start, end + 1))
      if (typeof parsed.response === "string" || typeof parsed.command === "string") {
        return { response: String(parsed.response ?? ""), command: String(parsed.command ?? "").trim() }
      }
    } catch {
      // Not JSON after all, so it is shown as it came.
    }
  }

  return { response: text.trim(), command: "" }
}

const MOCK_ANSWERS: Record<string, AIAnswer> = {
  list: { response: "Lists all files.", command: "ls" },
  process: { response: "Lists running processes.", command: "ps" },
  who: { response: "Shows the current user.", command: "whoami" },
}

async function mockAnswer(prompt: string): Promise<AIAnswer> {
  await new Promise((resolve) => setTimeout(resolve, 600))
  const match = Object.entries(MOCK_ANSWERS).find(([word]) => prompt.toLowerCase().includes(word))
  return match?.[1] ?? { response: `Test reply to: ${prompt}`, command: "echo test" }
}

function post(url: string, headers: Record<string, string>, body: unknown) {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  })
}

type Part = { type?: string; text?: string; thought?: boolean }

/** Every provider is called from the browser with the viewer's own key. Throws on failure. */
export async function generateCommand(
  provider: AIProvider,
  key: string,
  prompt: string,
  model: string,
  system: HostSystem | null
): Promise<AIAnswer> {
  if (isMockKey(key)) return mockAnswer(prompt)

  const instructions = systemPrompt(system)
  let text = ""

  if (provider === "openai") {
    const data = await readJson(
      await post(
        "https://api.openai.com/v1/responses",
        { Authorization: `Bearer ${key}` },
        {
          model,
          instructions,
          input: prompt,
          max_output_tokens: MAX_OUTPUT_TOKENS,
          text: { format: { type: "json_schema", name: "answer", strict: true, schema: ANSWER_SCHEMA } },
        }
      )
    )
    const message = data.output?.find((item: Part) => item.type === "message")
    text = message?.content?.find((part: Part) => part.type === "output_text")?.text ?? ""
  } else if (provider === "claude") {
    const data = await readJson(
      await post("https://api.anthropic.com/v1/messages", claudeHeaders(key), {
        model,
        max_tokens: MAX_OUTPUT_TOKENS,
        system: instructions,
        messages: [{ role: "user", content: prompt }],
        output_config: { format: { type: "json_schema", schema: ANSWER_SCHEMA } },
      })
    )
    if (data.stop_reason === "refusal") throw new Error("Claude declined this request")
    // Anything but a normal finish leaves the JSON cut short, or not matching the schema.
    if (data.stop_reason === "end_turn") {
      text = data.content?.filter((part: Part) => part.type === "text").at(-1)?.text ?? ""
    }
  } else if (provider === "gemini") {
    const data = await readJson(
      await post(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        { "x-goog-api-key": key },
        {
          systemInstruction: { parts: [{ text: instructions }] },
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { maxOutputTokens: MAX_OUTPUT_TOKENS, responseMimeType: "application/json" },
        }
      )
    )
    const parts: Part[] = data.candidates?.[0]?.content?.parts ?? []
    text = parts.find((part) => !part.thought && part.text)?.text ?? ""
  } else {
    const data = await readJson(
      await post(
        `${localEndpoint(key)}/api/chat`,
        {},
        {
          model,
          messages: [
            { role: "system", content: instructions },
            { role: "user", content: prompt },
          ],
          stream: false,
          format: "json",
        }
      )
    )
    text = data.message?.content ?? ""
  }

  if (!text.trim()) throw new Error("The model sent back no answer. Try again, or pick another model")
  return parseAnswer(text)
}
