/**
 * Keys travel in the fragment (…/session/123456#key), which browsers never send to the
 * website's server. The host's own link carries a second one: #key.hostkey
 */
export type SessionKeys = { accessKey: string; hostKey: string }

const storageKey = (sessionCode: string) => `termirror-host-${sessionCode}`

export function parseKeys(value: string): SessionKeys {
  let text = value.trim().replace(/^.*#/, "")
  try {
    text = decodeURIComponent(text)
  } catch {
    // A mangled link is not worth crashing over: the relay will ask for the key instead.
  }
  const [accessKey, hostKey = ""] = text.split(".")
  return { accessKey, hostKey }
}

export function keysFromLocation(sessionCode: string): SessionKeys {
  if (typeof window === "undefined") return { accessKey: "", hostKey: "" }
  const keys = parseKeys(window.location.hash)
  if (!keys.hostKey) {
    try {
      keys.hostKey = window.sessionStorage.getItem(storageKey(sessionCode)) ?? ""
    } catch {
      // Without storage a refresh needs the host link again.
    }
  }
  return keys
}

/**
 * Moves the host key out of the address bar into this tab's storage. What is left there is
 * the invite link, so a host who copies the address does not hand over their controls.
 */
export function hideHostKey(sessionCode: string, { accessKey, hostKey }: SessionKeys) {
  if (!hostKey) return
  try {
    window.sessionStorage.setItem(storageKey(sessionCode), hostKey)
  } catch {
    return
  }
  window.history.replaceState(window.history.state, "", `#${encodeURIComponent(accessKey)}`)
}
