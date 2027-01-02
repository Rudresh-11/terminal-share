const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { customAlphabet } = require("nanoid");

const nanoid = customAlphabet("1234567890", 6);

// The 6-digit code is only a room name — it is small enough to enumerate, so the
// access key is what actually authorizes a viewer. Ambiguous characters (0/o, 1/l)
// are left out because people read this key off a terminal and type it back in.
const nanoidKey = customAlphabet("abcdefghijkmnpqrstuvwxyz23456789", 12);

const DEFAULT_RELAY_URL = "https://terminal-share-backend.onrender.com";
const DEFAULT_FRONTEND_URL = "https://terminal-share-2.onrender.com";

// Next's dev server, which is where a viewer looks when the relay is on this machine.
const LOCAL_FRONTEND_PORT = "3000";
const LOCAL_HOSTNAMES = ["localhost", "127.0.0.1", "::1", "0.0.0.0"];

function stripTrailingSlash(url) {
  return url.replace(/\/+$/, "");
}

function parseUrl(value) {
  // "localhost:3001" is a *valid* URL to the parser — protocol "localhost:", no host —
  // so a scheme-less value has to be spotted up front rather than in a catch block.
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `http://${value}`;

  try {
    const url = new URL(withScheme);
    return url.hostname ? url : null;
  } catch {
    return null;
  }
}

/**
 * Works out the viewer URL to print.
 *
 * Pointing the agent at a different relay used to leave the "Live at" link aimed at
 * the hosted frontend, which is never where that relay's viewers are. So an explicit
 * --frontend/FRONTEND_URL wins, otherwise a custom relay decides: a relay on this
 * machine means the local dev server, and any other relay means its own origin
 * (which is how the single-project Vercel deployment serves both). Only an
 * unchanged relay keeps the hosted default.
 */
function resolveFrontendUrl(relayUrl, explicitFrontend) {
  const explicit = explicitFrontend || process.env.FRONTEND_URL;
  if (explicit) return stripTrailingSlash(explicit);

  if (!relayUrl || stripTrailingSlash(relayUrl) === DEFAULT_RELAY_URL) return DEFAULT_FRONTEND_URL;

  const relay = parseUrl(relayUrl);
  if (!relay) return DEFAULT_FRONTEND_URL;

  if (LOCAL_HOSTNAMES.includes(relay.hostname)) {
    // 0.0.0.0 is a bind address, not something a browser can open.
    const hostname = relay.hostname === "0.0.0.0" ? "localhost" : relay.hostname;
    return `${relay.protocol}//${hostname}:${LOCAL_FRONTEND_PORT}`;
  }

  return relay.origin;
}

const shell = os.platform() === "win32" ? "powershell.exe" : process.env.SHELL || "bash";
const OS_NAMES = { win32: "Windows", darwin: "macOS", linux: "Linux" };

module.exports = {
  DEFAULT_RELAY_URL,
  DEFAULT_FRONTEND_URL,
  RELAY_URL: process.env.SITE_URL || DEFAULT_RELAY_URL,
  frontendUrl: resolveFrontendUrl(process.env.SITE_URL || DEFAULT_RELAY_URL),
  resolveFrontendUrl,
  shell,
  shellName: path.basename(shell).replace(/\.exe$/i, ""),
  osName: OS_NAMES[os.platform()] || os.platform(),
  sessionId: nanoid(),
  sessionKey: nanoidKey(),
  // Added to the host's own link, and never to the invite: it unlocks the host controls.
  hostKey: nanoidKey(),
  // Proves to the relay that a reconnecting agent is this one. Never printed or shared:
  // the access key cannot do that job, because every viewer has it.
  hostSecret: crypto.randomBytes(32).toString("hex"),
};
