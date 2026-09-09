"use client"

import { useState } from "react"

import { SidebarProvider, SidebarInset } from "@/components/ui/sidebar"
import { SessionPresenceProvider } from "@/hooks/use-session-presence"
import TerminalView, { type SessionStatus } from "./terminal-view"
import AISidebar from "./ai-prompt"

type Props = {
  sessionCode: string
}

/**
 * Owns the connection status for the whole session screen.
 *
 * TerminalView is the only thing that talks to the relay, but the AI sidebar
 * must not be mounted until the session is actually live — otherwise it renders
 * beside the "Connecting…" / "Invalid Session" overlays (which only cover the
 * terminal column) and offers to run commands against a session that may not exist.
 */
export default function SessionShell({ sessionCode }: Props) {
  const [status, setStatus] = useState<SessionStatus>("connecting")

  return (
    <SessionPresenceProvider sessionCode={sessionCode}>
      <SidebarProvider
        style={
          {
            "--sidebar-width": "24rem",
          } as React.CSSProperties
        }
      >
        <div className="flex h-screen w-full overflow-hidden bg-background">
          {/* Main Terminal */}
          <SidebarInset className="flex-1 overflow-hidden">
            <main className="h-full w-full">
              <TerminalView sessionCode={sessionCode} onStatusChange={setStatus} />
            </main>
          </SidebarInset>

          {/* AI + chat sidebar — only once the session is live */}
          {status === "connected" && <AISidebar sessionCode={sessionCode} />}
        </div>
      </SidebarProvider>
    </SessionPresenceProvider>
  )
}
