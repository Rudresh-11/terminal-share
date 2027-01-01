// app/api/claude/route.ts
import { NextRequest, NextResponse } from "next/server"

// The sidebar sends one short prompt, so anything near these limits is not the sidebar.
const MAX_BODY_LENGTH = 32 * 1024
const MAX_OUTPUT_TOKENS = 1024
const TIMEOUT_MS = 50_000

// Same shape as Anthropic's own errors, which is what the client already reads.
function failure(status: number, message: string) {
  return NextResponse.json({ error: { message } }, { status })
}

/** Forwards one request to Anthropic with the caller's own key, which is never stored or logged. */
export async function POST(req: NextRequest) {
  const raw = await req.text()
  if (raw.length > MAX_BODY_LENGTH) return failure(413, "Request is too large")

  let input: Record<string, unknown>
  try {
    input = JSON.parse(raw) ?? {}
  } catch {
    return failure(400, "Request is not valid JSON")
  }

  const { apiKey, model, system, messages, max_tokens } = input
  if (typeof apiKey !== "string" || !apiKey || /[^\x21-\x7e]/.test(apiKey))
    return failure(400, "API key is missing or malformed")
  if (typeof model !== "string" || !Array.isArray(messages)) return failure(400, "Model and messages are required")

  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      // Only the fields the sidebar uses, so this cannot serve as a general-purpose proxy.
      body: JSON.stringify({
        model,
        system,
        messages,
        max_tokens: Math.min(Number(max_tokens) || 256, MAX_OUTPUT_TOKENS),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })

    return NextResponse.json(await response.json(), { status: response.status })
  } catch {
    return failure(502, "Could not reach Anthropic. Try again in a moment")
  }
}
