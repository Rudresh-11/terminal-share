"use client"

import { Eye, Hand, Keyboard, MousePointer2, MousePointer2Off } from "lucide-react"

import { Button } from "@/components/ui/button"
import { useSessionPresence } from "@/hooks/use-session-presence"

/** Under the terminal: who is typing, and whether you may. */
export default function SessionBar() {
  const { participants, typingIds, self, managed, canType, readOnly, policy, preferences, setPreference, askToType } =
    useSessionPresence()

  const typing = participants.filter((person) => typingIds.includes(person.id))
  const names = typing.slice(0, 2).map((person) => person.nickname)
  const others = typing.length - names.length

  return (
    <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-t bg-background px-3 text-xs sm:px-4">
      <div role="status" className="flex min-w-0 items-center gap-2">
        {typing.length > 0 && (
          <>
            <span className="flex shrink-0 -space-x-1">
              {typing.slice(0, 3).map((person) => (
                <span
                  key={person.id}
                  className="size-2.5 animate-pulse rounded-full motion-reduce:animate-none"
                  style={{ backgroundColor: person.color }}
                />
              ))}
            </span>
            <span className="truncate">
              {names.join(" and ")}
              {others > 0 && ` and ${others} more`} {typing.length === 1 ? "is" : "are"} typing
            </span>
          </>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {canType ? (
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <Keyboard className="h-3.5 w-3.5" />
            You can type
          </span>
        ) : managed && !readOnly ? (
          <Button
            size="sm"
            variant={self?.asking ? "outline" : "default"}
            className="h-7 gap-1.5 text-xs"
            onClick={() => askToType(!self?.asking)}
          >
            <Hand className="h-3.5 w-3.5" />
            {self?.asking ? "Cancel request" : "Ask to type"}
          </Button>
        ) : (
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <Eye className="h-3.5 w-3.5" />
            View only
          </span>
        )}
        {policy.cursors && (
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7"
            aria-pressed={preferences.showCursors}
            aria-label="Show other people's cursors"
            title={preferences.showCursors ? "Hide other people's cursors" : "Show other people's cursors"}
            onClick={() => setPreference("showCursors", !preferences.showCursors)}
          >
            {preferences.showCursors ? (
              <MousePointer2 className="h-3.5 w-3.5" />
            ) : (
              <MousePointer2Off className="h-3.5 w-3.5" />
            )}
          </Button>
        )}
      </div>
    </div>
  )
}
