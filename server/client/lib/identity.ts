// server/client/lib/identity.ts

export type Identity = {
  id: string
  nickname: string
  color: string
}

const STORAGE_KEY = "termirror-identity"

const ADJECTIVES = [
  "swift",
  "quiet",
  "brave",
  "clever",
  "cosmic",
  "amber",
  "silent",
  "lucky",
  "nimble",
  "curious",
  "bold",
  "sunny",
  "electric",
  "wandering",
  "hidden",
  "gentle",
]

const NOUNS = [
  "otter",
  "falcon",
  "cactus",
  "comet",
  "panther",
  "walrus",
  "beacon",
  "koala",
  "raven",
  "lantern",
  "badger",
  "maple",
  "heron",
  "pixel",
  "mantis",
  "harbor",
]

// Cursor colors are picked from a fixed set so every participant stays legible on the
// dark terminal background instead of landing on a random unreadable hue.
const COLORS = ["#22c55e", "#38bdf8", "#f472b6", "#facc15", "#a78bfa", "#fb923c", "#2dd4bf", "#f87171"]

function pick<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)]
}

export function randomNickname(): string {
  return `${pick(ADJECTIVES)}-${pick(NOUNS)}`
}

function createIdentity(): Identity {
  return {
    id: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
    nickname: randomNickname(),
    color: pick(COLORS),
  }
}

function isIdentity(value: unknown): value is Identity {
  if (!value || typeof value !== "object") return false
  const candidate = value as Partial<Identity>
  return (
    typeof candidate.id === "string" &&
    typeof candidate.nickname === "string" &&
    typeof candidate.color === "string" &&
    candidate.nickname.trim().length > 0
  )
}

/**
 * Returns the identity stored for this browser, creating and persisting one on the
 * first visit so a returning viewer keeps the nickname and color other people
 * already associate with them. Every storage access is guarded: private windows and
 * blocked-cookie settings throw rather than return null.
 */
export function loadIdentity(): Identity {
  if (typeof window === "undefined") return createIdentity()

  try {
    const saved = window.localStorage.getItem(STORAGE_KEY)
    if (saved) {
      const parsed = JSON.parse(saved)
      if (isIdentity(parsed)) return parsed
    }
  } catch {
    // Unreadable storage just means a fresh identity for this visit.
  }

  const identity = createIdentity()
  saveIdentity(identity)
  return identity
}

export function saveIdentity(identity: Identity): void {
  if (typeof window === "undefined") return

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(identity))
  } catch {
    // Nickname still applies for this session even if it cannot be persisted.
  }
}
