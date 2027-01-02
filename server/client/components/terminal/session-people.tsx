"use client"

import { useState } from "react"
import { Check, Crown, Hand, Keyboard, Link2, UserMinus, X } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Switch } from "@/components/ui/switch"
import { useSessionPresence, type Participant } from "@/hooks/use-session-presence"

function statusOf(person: Participant, mayType: boolean, isTyping: boolean) {
  if (isTyping) return "Typing…"
  if (person.host) return "Host"
  if (person.asking) return "Wants to type"
  return mayType ? "Can type" : "Watching"
}

export default function SessionPeople() {
  const { selfId, participants, typingIds, managed, isHost, readOnly, policy, mayType, hostAction } =
    useSessionPresence()
  // Removing somebody also blocks them, so it takes a second press.
  const [removing, setRemoving] = useState<string | null>(null)

  const people = [...participants].sort(
    (a, b) => Number(b.host) - Number(a.host) || Number(b.asking) - Number(a.asking)
  )

  const copyInvite = async () => {
    try {
      // The host key was taken out of the address when the page opened, see lib/session-link.ts.
      await navigator.clipboard.writeText(window.location.href)
      toast.success("Invite link copied")
    } catch {
      toast.error("Could not copy. Copy the address from your browser instead")
    }
  }

  return (
    <div className="flex h-full flex-col">
      <div className="space-y-3 border-b border-border p-4">
        <Button variant="outline" className="w-full gap-2" onClick={copyInvite}>
          <Link2 className="h-4 w-4" />
          Copy invite link
        </Button>
        {managed && !isHost && !participants.some((p) => p.host) && (
          <p className="text-xs text-muted-foreground">
            The host isn&apos;t here in the browser yet, so nobody can answer requests to type.
          </p>
        )}
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <ul aria-label="People in this session" className="divide-y divide-border">
          {people.map((person) => {
            const manage = isHost && !person.host
            return (
              <li key={person.id} className="space-y-3 px-4 py-3">
                <div className="flex items-center gap-3">
                  <span
                    className="flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-medium text-black"
                    style={{ backgroundColor: person.color }}
                  >
                    {person.nickname[0]?.toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">
                      {person.nickname}
                      {person.id === selfId && <span className="text-muted-foreground"> (you)</span>}
                    </p>
                    <p className="flex items-center gap-1 text-xs text-muted-foreground">
                      {typingIds.includes(person.id) ? (
                        <Keyboard className="h-3 w-3 text-green-500" />
                      ) : person.host ? (
                        <Crown className="h-3 w-3" />
                      ) : person.asking ? (
                        <Hand className="h-3 w-3 text-yellow-500" />
                      ) : null}
                      {statusOf(person, mayType(person), typingIds.includes(person.id))}
                    </p>
                  </div>

                  {manage && !person.asking && !readOnly && (
                    <label className="flex items-center gap-2 text-xs text-muted-foreground">
                      Type
                      <Switch
                        aria-label={`Let ${person.nickname} type`}
                        checked={mayType(person)}
                        disabled={policy.write}
                        title={policy.write ? "Everyone can type. Change that in Settings" : undefined}
                        onCheckedChange={(value) => hostAction("write", { id: person.id, value })}
                      />
                    </label>
                  )}
                  {manage && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 shrink-0 text-muted-foreground"
                      aria-label={`Remove ${person.nickname}`}
                      title="Remove from session"
                      onClick={() => setRemoving(removing === person.id ? null : person.id)}
                    >
                      <UserMinus className="h-4 w-4" />
                    </Button>
                  )}
                </div>

                {manage && person.asking && (
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      className="flex-1 gap-1.5"
                      onClick={() => hostAction("write", { id: person.id, value: true })}
                    >
                      <Check className="h-3.5 w-3.5" />
                      Let them type
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="flex-1 gap-1.5"
                      onClick={() => hostAction("write", { id: person.id, value: false })}
                    >
                      <X className="h-3.5 w-3.5" />
                      Not now
                    </Button>
                  </div>
                )}

                {manage && removing === person.id && (
                  <div className="space-y-2">
                    <p className="text-xs text-muted-foreground">
                      They can&apos;t rejoin from this browser. Lock the session in Settings to keep them out
                      completely.
                    </p>
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant="destructive"
                        className="flex-1"
                        onClick={() => hostAction("remove", { id: person.id })}
                      >
                        Remove
                      </Button>
                      <Button size="sm" variant="outline" className="flex-1" onClick={() => setRemoving(null)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      </ScrollArea>
    </div>
  )
}
