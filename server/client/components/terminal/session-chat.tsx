"use client"

import { useEffect, useRef, useState } from "react"
import { Check, ChevronRight, Pencil, ShieldCheck, Shuffle, Users } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import { useSessionPresence } from "@/hooks/use-session-presence"
import { randomNickname } from "@/lib/identity"

function timeLabel(at: number) {
  return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
}

export default function SessionChat() {
  const { identity, selfId, controllerId, participants, messages, sendMessage, setNickname } = useSessionPresence()
  const [draft, setDraft] = useState("")
  const [isEditingName, setIsEditingName] = useState(false)
  const [nameDraft, setNameDraft] = useState(identity.nickname)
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

  const submitName = (e: React.FormEvent) => {
    e.preventDefault()
    const next = nameDraft.trim()
    if (next && next !== identity.nickname) setNickname(next)
    setIsEditingName(false)
  }

  return (
    <div className="flex h-full flex-col">
      {/* Who is here */}
      <div className="space-y-2 border-b border-border px-4 py-3">
        <div className="flex items-center gap-2 text-[10px] tracking-wide text-muted-foreground uppercase">
          <Users className="h-3 w-3" />
          {participants.length} in session
        </div>

        <div className="flex flex-wrap gap-1.5">
          {participants.map((participant) => (
            <span
              key={participant.id}
              className="flex items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-[11px]"
            >
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: participant.color }} />
              {participant.nickname}
              {participant.id === selfId && <span className="text-muted-foreground">(you)</span>}
              {participant.id === controllerId && (
                <ShieldCheck className="h-3 w-3 text-muted-foreground" aria-label="Controls this session" />
              )}
            </span>
          ))}
        </div>

        {isEditingName ? (
          <form onSubmit={submitName} className="flex items-center gap-1.5">
            <Input
              autoFocus
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              maxLength={24}
              aria-label="Nickname"
              className="h-7 text-xs"
            />
            <Button
              type="button"
              size="icon"
              variant="outline"
              className="h-7 w-7 shrink-0"
              title="Suggest another name"
              aria-label="Suggest another name"
              onClick={() => setNameDraft(randomNickname())}
            >
              <Shuffle className="h-3 w-3" />
            </Button>
            <Button
              type="submit"
              size="icon"
              className="h-7 w-7 shrink-0"
              title="Save nickname"
              aria-label="Save nickname"
            >
              <Check className="h-3 w-3" />
            </Button>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => {
              setNameDraft(identity.nickname)
              setIsEditingName(true)
            }}
            className="flex items-center gap-1.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
          >
            <Pencil className="h-3 w-3" />
            You are <span style={{ color: identity.color }}>{identity.nickname}</span> — rename
          </button>
        )}
      </div>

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
          placeholder="Message everyone…"
          aria-label="Message everyone"
          maxLength={2000}
          className="h-8 flex-1 text-sm"
        />
        <Button
          type="submit"
          size="icon"
          className="h-8 w-8 shrink-0"
          disabled={!draft.trim()}
          aria-label="Send message"
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
      </form>
    </div>
  )
}
