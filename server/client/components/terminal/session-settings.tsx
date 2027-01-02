"use client"

import { useId, useState } from "react"
import { Shuffle } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Switch } from "@/components/ui/switch"
import { useSessionPresence } from "@/hooks/use-session-presence"
import { randomNickname } from "@/lib/identity"

function Setting({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string
  hint?: string
  checked: boolean
  disabled?: boolean
  onChange: (value: boolean) => void
}) {
  const id = useId()
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <label htmlFor={id} className="text-sm">
          {label}
        </label>
        {hint && (
          <p id={`${id}-hint`} className="mt-0.5 text-xs text-muted-foreground">
            {hint}
          </p>
        )}
      </div>
      <Switch
        id={id}
        aria-describedby={hint ? `${id}-hint` : undefined}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
      />
    </div>
  )
}

export default function SessionSettings() {
  const { identity, setNickname, preferences, setPreference, managed, isHost, readOnly, policy, hostAction } =
    useSessionPresence()
  const [name, setName] = useState(identity.nickname)
  const setPolicy = (name: keyof typeof policy) => (value: boolean) => hostAction("policy", { name, value })

  return (
    <ScrollArea className="h-full">
      <div className="divide-y divide-border">
        {isHost && (
          <section className="space-y-5 p-4">
            <h2 className="text-sm font-medium">Host controls</h2>
            <Setting
              label="Everyone can type"
              hint={
                readOnly
                  ? "Off for the whole session, because you started it with --read-only."
                  : "When off, only people you allow can type."
              }
              checked={policy.write && !readOnly}
              disabled={readOnly}
              onChange={setPolicy("write")}
            />
            <Setting
              label="Everyone can chat"
              hint="When off, only you can send messages."
              checked={policy.chat}
              onChange={setPolicy("chat")}
            />
            <Setting
              label="Cursors in this session"
              hint="When off, nobody sees anyone's cursor."
              checked={policy.cursors}
              onChange={setPolicy("cursors")}
            />
            <Setting
              label="Lock session"
              hint="Nobody new can join or ask to. People who were already here can still come back."
              checked={policy.locked}
              onChange={setPolicy("locked")}
            />
            {!readOnly && (
              <Button variant="outline" className="w-full" onClick={() => hostAction("stop-typing")}>
                Stop everyone else typing
              </Button>
            )}
          </section>
        )}

        <section className="space-y-5 p-4">
          <h2 className="text-sm font-medium">You</h2>
          <form
            className="space-y-2"
            onSubmit={(event) => {
              event.preventDefault()
              setNickname(name)
            }}
          >
            <label htmlFor="nickname" className="text-sm">
              Your name
            </label>
            <div className="flex gap-2">
              <Input
                id="nickname"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={24}
                className="h-9 text-sm"
              />
              <Button
                type="button"
                size="icon"
                variant="outline"
                className="h-9 w-9 shrink-0"
                aria-label="Suggest another name"
                title="Suggest another name"
                onClick={() => setName(randomNickname())}
              >
                <Shuffle className="h-4 w-4" />
              </Button>
              <Button type="submit" className="h-9" disabled={!name.trim() || name.trim() === identity.nickname}>
                Save
              </Button>
            </div>
          </form>
          <Setting
            label="Show other people's cursors"
            checked={preferences.showCursors}
            onChange={(value) => setPreference("showCursors", value)}
          />
          <Setting
            label="Share my cursor"
            checked={preferences.shareCursor}
            onChange={(value) => setPreference("shareCursor", value)}
          />
          <Setting
            label="Tell me when people join or leave"
            checked={preferences.announcePeople}
            onChange={(value) => setPreference("announcePeople", value)}
          />
        </section>

        {managed && !isHost && (
          <p className="p-4 text-xs text-muted-foreground">Who can type, chat and join is up to the host.</p>
        )}
      </div>
    </ScrollArea>
  )
}
