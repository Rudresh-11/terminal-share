import { useCallback } from "react"
import { toast } from "sonner"

import { useSessionPresence } from "@/hooks/use-session-presence"
import { sendTerminalInput } from "@/lib/terminal-input"

/** Puts a command in the shared terminal, for the buttons in the AI and Chat tabs. */
export function useRunCommand(sessionCode: string) {
  const { canType, readOnly } = useSessionPresence()
  /** Why the buttons are off, or undefined when they are not. */
  const blocked = canType ? undefined : readOnly ? "This session is read-only" : "Ask the host to let you type first"

  const runCommand = useCallback(
    (command: string, exec: boolean = true) => {
      if (blocked) {
        toast.error(blocked)
        return
      }

      // A carriage return is what the Enter key sends. PowerShell takes "\n" as "continue on
      // the next line", so the command would sit there unrun.
      if (!sendTerminalInput(sessionCode, command.trim() + (exec ? "\r" : ""))) {
        toast.error("Not connected right now. Try again once the session reconnects")
        return
      }

      toast.success(exec ? "Executing command" : "Pasted in terminal")
    },
    [blocked, sessionCode]
  )

  return { runCommand, blocked }
}
