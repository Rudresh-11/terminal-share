// Invisible characters that reorder or hide text. Left in, a command could read as one thing
// and run as another.
const DECEPTIVE = /[\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g

/**
 * The command in a chat message that starts with "!", or null: !echo hello
 * "!!" and "!?" are somebody being emphatic, not a command.
 */
export function commandInMessage(text: string): string | null {
  const match = text.match(/^\s*!(?![!?])([^]*)$/)
  return match?.[1].replace(DECEPTIVE, "").trim() || null
}
