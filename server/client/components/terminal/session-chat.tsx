"use client"

import { useEffect, useRef, useState } from "react"
import { ChevronRight } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import { useSessionPresence } from "@/hooks/use-session-presence"

function timeLabel(at: number) {
  return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
}

export default function SessionChat() {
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
            </div>
          )}

          {messages.map((message) => (
            <div key={message.id} className="space-y-1">
              <div className="flex items-baseline gap-2">
                <span className="text-xs font-medium" style={{ color: message.color }}>
                  {message.nickname}
                  {message.from === selfId && <span className="ml-1 text-muted-foreground">(you)</span>}
                </span>
                <span className="text-[10px] text-muted-foreground">{timeLabel(message.at)}</span>
              </div>
              <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">{message.text}</p>
            </div>
          ))}

          <div ref={bottomRef} />
        </div>
      </ScrollArea>

      {/* Composer */}
      <form onSubmit={submitMessage} className="flex items-center gap-2 border-t border-border p-3">
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={muted ? "The host turned off chat" : "Message everyone…"}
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
