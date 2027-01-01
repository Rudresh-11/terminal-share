import { socket } from "@/lib/socket"

// The relay drops any single input over 64 KB, so a large paste goes out in pieces.
const CHUNK_LENGTH = 16 * 1024

let hostOnline = true

/** Told by the terminal view whether the host's agent is currently connected to the relay. */
export function setHostOnline(online: boolean) {
  hostOnline = online
}

/**
 * Sends input to the shared shell. Returns false while either end is disconnected: Socket.io would
 * otherwise queue the input and run it, unseen, whenever the connection came back.
 */
export function sendTerminalInput(sessionId: string, data: string): boolean {
  if (!socket.connected || !hostOnline) return false

  for (let i = 0; i < data.length; i += CHUNK_LENGTH) {
    socket.emit("terminal-input", { sessionId, data: data.slice(i, i + CHUNK_LENGTH) })
  }
  return true
}
