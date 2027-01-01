import { socket } from "@/lib/socket"

// The relay drops any single input over 64 KB, so a large paste goes out in pieces.
const CHUNK_LENGTH = 16 * 1024

/**
 * Sends input to the shared shell. Returns false while disconnected: Socket.io would
 * otherwise queue the input and run it, unseen, whenever the connection came back.
 */
export function sendTerminalInput(sessionId: string, data: string): boolean {
  if (!socket.connected) return false

  for (let i = 0; i < data.length; i += CHUNK_LENGTH) {
    socket.emit("terminal-input", { sessionId, data: data.slice(i, i + CHUNK_LENGTH) })
  }
  return true
}
