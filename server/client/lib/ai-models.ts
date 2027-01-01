import type { AIProvider } from "@/hooks/use-ai-config"

export interface AIModel {
  id: string
  name: string
}

export const PROVIDER_NAMES: Record<AIProvider, string> = {
  openai: "OpenAI",
  claude: "Claude",
  gemini: "Gemini",
  local: "Ollama",
}

/**
 * Shown before a key is saved, and when a provider's list cannot be loaded. The first is
 * the default. Once there is a key the provider's own list replaces these, so a model that
 * is retired drops out of the picker without a release.
 */
export const DEFAULT_MODELS: Record<AIProvider, AIModel[]> = {
  openai: [
    { id: "gpt-6.2-sol", name: "gpt-6.2-sol" },
    { id: "gpt-6.3-astra", name: "gpt-6.3-astra" },
    { id: "gpt-6-luna", name: "gpt-6-luna" },
  ],
  claude: [
    { id: "claude-opus-5-6", name: "Claude Opus 5.6" },
    { id: "claude-sonnet-5-6", name: "Claude Sonnet 5.6" },
    { id: "claude-haiku-5-5", name: "Claude Haiku 5.5" },
  ],
  gemini: [
    { id: "gemini-3.8-flash", name: "Gemini 3.8 Flash" },
    { id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash Lite" },
  ],
  local: [],
}

/** Anthropic refuses browser requests without the last header. The key is the viewer's own. */
export function claudeHeaders(key: string) {
  return {
    "x-api-key": key,
    "anthropic-version": "2023-06-01",
    "anthropic-dangerous-direct-browser-access": "true",
  }
}

export function localEndpoint(value: string) {
  const base = value.trim().replace(/\/+$/, "")
  return /^https?:\/\//.test(base) ? base : `https://${base}`
}

/** Keys with this prefix exercise the sidebar without calling a provider. */
export function isMockKey(key: string) {
  return key.startsWith("test-")
}

/** Providers disagree on error shape: Ollama sends a string where the rest send an object. */
export async function readJson(response: Response) {
  const data = await response.json().catch(() => null)
  if (!response.ok || !data || data.error) {
    const message = typeof data?.error === "string" ? data.error : data?.error?.message
    throw new Error(message || `The provider answered with status ${response.status}`)
  }
  return data
}

// OpenAI lists every model it has in one place, most of which cannot answer a text prompt.
const OPENAI_TEXT = /^(gpt-|o\d|chatgpt-)/
const OPENAI_OTHER = /audio|realtime|image|tts|transcribe|search|instruct|embedding|moderation|codex|live/

/** Loads the models this key can use. Throws with the provider's own message if it is refused. */
export async function fetchModels(provider: AIProvider, key: string): Promise<AIModel[]> {
  if (!key || isMockKey(key)) return DEFAULT_MODELS[provider]

  if (provider === "local") {
    const data = await readJson(await fetch(`${localEndpoint(key)}/api/tags`))
    return (data.models ?? []).map((m: { name: string }) => ({ id: m.name, name: m.name }))
  }

  if (provider === "openai") {
    const headers = { Authorization: `Bearer ${key}` }
    const data = await readJson(await fetch("https://api.openai.com/v1/models", { headers }))
    return (data.data as { id: string; created: number }[])
      .filter((m) => OPENAI_TEXT.test(m.id) && !OPENAI_OTHER.test(m.id))
      .sort((a, b) => b.created - a.created)
      .map((m) => ({ id: m.id, name: m.id }))
  }

  if (provider === "claude") {
    const headers = claudeHeaders(key)
    const data = await readJson(await fetch("https://api.anthropic.com/v1/models?limit=100", { headers }))
    return (data.data as { id: string; display_name?: string }[]).map((m) => ({
      id: m.id,
      name: m.display_name || m.id,
    }))
  }

  const headers = { "x-goog-api-key": key }
  const url = "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000"
  const data = await readJson(await fetch(url, { headers }))
  return (data.models as { name: string; displayName?: string; supportedGenerationMethods?: string[] }[])
    .map((m) => ({ ...m, id: m.name.replace("models/", "") }))
    .filter(
      (m) =>
        m.id.startsWith("gemini-") &&
        m.supportedGenerationMethods?.includes("generateContent") &&
        !/image|tts|audio|live|embedding|robotics|computer-use/.test(m.id)
    )
    .map((m) => ({ id: m.id, name: m.displayName || m.id }))
}

/** The saved choice if it still exists, then our default, then whatever the provider offers. */
export function pickModel(provider: AIProvider, models: AIModel[], saved?: string): string {
  const has = (id?: string) => models.some((m) => m.id === id)
  if (saved && has(saved)) return saved
  return DEFAULT_MODELS[provider].find((m) => has(m.id))?.id ?? models[0]?.id ?? ""
}
