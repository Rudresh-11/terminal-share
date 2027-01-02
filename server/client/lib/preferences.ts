/** Choices that only affect this browser. */
export type Preferences = {
  showCursors: boolean
  shareCursor: boolean
  announcePeople: boolean
}

const STORAGE_KEY = "termirror-preferences"
const DEFAULTS: Preferences = { showCursors: true, shareCursor: true, announcePeople: true }

// Storage access throws in private windows and when cookies are blocked.
export function loadPreferences(): Preferences {
  if (typeof window === "undefined") return DEFAULTS
  try {
    return { ...DEFAULTS, ...JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") }
  } catch {
    return DEFAULTS
  }
}

export function savePreferences(preferences: Preferences) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences))
  } catch {
    // Still applies until the page is closed.
  }
}
