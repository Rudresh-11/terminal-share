"use client"

import { useEffect, useRef, useState } from "react"
import { ChevronRight, Copy, Terminal } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import { useRunCommand } from "@/hooks/use-run-command"
import { useSessionPresence } from "@/hooks/use-session-presence"
import { commandInMessage } from "@/lib/chat-command"

function timeLabel(at: number) {
  return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
}

function SharedCommand({ sessionCode, command }: { sessionCode: string; command: string }) {
  const { runCommand, blocked } = useRunCommand(sessionCode)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command)
      toast.success("Command copied")
    } catch {
      toast.error("Could not copy. Select the command and copy it instead")
    }
  }

  return (
    <div className="space-y-2 rounded-xl border border-border bg-muted/20 p-3">
      <code className="block overflow-x-auto rounded-md bg-muted px-2 py-2 font-mono text-xs whitespace-pre">
        {command}
      </code>
      <div className="flex gap-2">
        <Button
          size="sm"
          className="flex-1 gap-2"
          disabled={Boolean(blocked)}
          title={blocked}
          onClick={() => runCommand(command)}
        >
          <Terminal className="max-h-3.5 max-w-3.5" />
          Execute
        </Button>
        <Button size="sm" variant="outline" className="flex-1 gap-2" onClick={copy}>
          <Copy className="max-h-3.5 max-w-3.5" />
          Copy
        </Button>
      </div>
    </div>
  )
}

export default function SessionChat({ sessionCode }: { sessionCode: string }) {
  const { selfId, messages, sendMessage, policy, isHost } = useSessionPresence()
  const [draft, setDraft] = useState("")
  const bottomRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" })
  }, [messages.length])

  const submitMessage = (e: React.FormEvent) => {
    e.preventDefault()
    if (!draft.trim()) return
    sendMessage(draft)
    setDraft("")
  }

  const muted = !policy.chat && !isHost

  return (
    <div className="flex h-full flex-col">
      {/* Messages */}
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-3 p-4">
          {messages.length === 0 && (
            <div className="rounded-lg border border-dashed border-border p-4 text-xs text-muted-foreground">
              Chat with everyone watching this session. Messages live in the session and disappear when the host ends
              it.
              <p className="mt-2">
                Start a message with <code className="font-mono text-foreground">!</code> to share a command, like{" "}
                <code className="font-mono text-foreground">!echo hello</code>. It gets Execute and Copy buttons.
              </p>
            </div>
          )}

          {messages.map((message) => {
            const command = commandInMessage(message.text)
            return (
              <div key={message.id} className="space-y-1">
                <div className="flex items-baseline gap-2">
                  <span className="text-xs font-medium" style={{ color: message.color }}>
                    {message.nickname}
                    {message.from === selfId && <span className="ml-1 text-muted-foreground">(you)</span>}
                  </span>
                  <span className="text-[10px] text-muted-foreground">{timeLabel(message.at)}</span>
                </div>
                {command ? (
                  <SharedCommand sessionCode={sessionCode} command={command} />
                ) : (
                  <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">{message.text}</p>
                )}
              </div>
            )
          })}

          <div ref={bottomRef} />
        </div>
      </ScrollArea>

      {/* Composer */}
      <form onSubmit={submitMessage} className="flex items-center gap-2 border-t border-border p-3">
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={muted ? "The host turned off chat" : "Message, or !command"}
          disabled={muted}
          aria-label="Message everyone"
          maxLength={2000}
          className="h-8 flex-1 text-sm"
        />
        <Button
          type="submit"
          size="icon"
          className="h-8 w-8 shrink-0"
          disabled={muted || !draft.trim()}
          aria-label="Send message"
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
      </form>
    </div>
  )
}
