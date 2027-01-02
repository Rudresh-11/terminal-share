"use client"

import { useEffect, useState } from "react"
import {
  Sparkles,
  Loader2,
  Terminal,
  ChevronRight,
  Bot,
  ArrowUpLeft,
  Settings,
  MessagesSquare,
  Users,
  SlidersHorizontal,
} from "lucide-react"
import { Sidebar, SidebarContent, SidebarFooter, SidebarHeader, SidebarGroup } from "@/components/ui/sidebar"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import AISettings from "./ai-settings"
import SessionChat from "./session-chat"
import SessionPeople from "./session-people"
import SessionSettings from "./session-settings"
import { useSessionPresence } from "@/hooks/use-session-presence"
import { PROVIDERS, useAIConfig, type AIProvider } from "@/hooks/use-ai-config"
import { generateCommand } from "@/lib/ai-service"
import { DEFAULT_MODELS, PROVIDER_NAMES, fetchModels, pickModel, type AIModel } from "@/lib/ai-models"
import { sendTerminalInput } from "@/lib/terminal-input"
import { toast } from "sonner"

type Props = {
  sessionCode: string
}

type AIMessage = {
  id: string
  prompt: string
  response: string
  command: string
}

type SidebarTab = "ai" | "chat" | "people" | "settings"

const TABS = {
  ai: { label: "AI", title: "AI Assistant", icon: Bot },
  chat: { label: "Chat", title: "Chat", icon: MessagesSquare },
  people: { label: "People", title: "People", icon: Users },
  settings: { label: "Settings", title: "Settings", icon: SlidersHorizontal },
} satisfies Record<SidebarTab, { label: string; title: string; icon: typeof Bot }>

export default function AISidebar({ sessionCode }: Props) {
  const { config, setProvider, setModel } = useAIConfig()
  const { messages: chatMessages, participants, waiting, isHost, canType, readOnly, system } = useSessionPresence()
  const [tab, setTab] = useState<SidebarTab>("ai")
  const [seenMessages, setSeenMessages] = useState(0)
  const [prompt, setPrompt] = useState("")
  const [isLoading, setIsLoading] = useState(false)
  const [messages, setMessages] = useState<AIMessage[]>([])
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  const [availableModels, setAvailableModels] = useState<Partial<Record<AIProvider, AIModel[]>>>({})

  const keys = config.keys
  const models = availableModels[config.provider] ?? DEFAULT_MODELS[config.provider]
  const model = pickModel(config.provider, models, config.models[config.provider])

  // Each provider's list is loaded when its key changes, and only then.
  const keyList = JSON.stringify(PROVIDERS.map((provider) => keys[provider] ?? ""))
  useEffect(() => {
    let cancelled = false

    ;(JSON.parse(keyList) as string[]).forEach(async (key, index) => {
      const provider = PROVIDERS[index]
      // A refused key is reported where it is entered, and again if it is used.
      const list = await fetchModels(provider, key).catch(() => DEFAULT_MODELS[provider])
      if (!cancelled) {
        setAvailableModels((prev) => ({ ...prev, [provider]: list.length ? list : DEFAULT_MODELS[provider] }))
      }
    })

    return () => {
      cancelled = true
    }
  }, [keyList])

  const handleAI = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!prompt.trim() || isLoading) return

    const key = keys[config.provider]
    if (!key) {
      setIsSettingsOpen(true)
      return
    }

    if (!model) {
      toast.error("No models found. Pull one with `ollama pull`, then test the connection in settings")
      return
    }

    setIsLoading(true)

    try {
      const answer = await generateCommand(config.provider, key, prompt, model, system)
      setMessages((prev) => [...prev, { id: crypto.randomUUID(), prompt, ...answer }])
      setPrompt("")
    } catch (err) {
      // fetch reports every network failure, a blocked origin included, as a TypeError.
      const unreachable = err instanceof TypeError
      toast.error(
        unreachable
          ? `Could not reach ${PROVIDER_NAMES[config.provider]}. Check the connection in settings`
          : (err as Error).message
      )
    } finally {
      setIsLoading(false)
    }
  }

  // Chat arriving while the AI tab is open is counted, not lost. Anything already on
  // screen counts as read, so the badge only ever reflects the AI tab.
  const unreadCount = tab === "chat" ? 0 : Math.max(0, chatMessages.length - seenMessages)

  const requests = isHost ? waiting.length + participants.filter((person) => person.asking).length : 0
  const badges: Record<SidebarTab, number> = {
    ai: 0,
    chat: unreadCount,
    people: tab === "people" ? 0 : requests,
    settings: 0,
  }
  const TabIcon = TABS[tab].icon
  const cannotType = readOnly ? "This session is read-only" : "Ask the host to let you type first"

  const openTab = (next: SidebarTab) => {
    setTab(next)
    setSeenMessages(chatMessages.length)
  }

  const executeCommand = (command: string, exec: boolean = true) => {
    if (!canType) {
      toast.error(cannotType)
      return
    }

    // A carriage return is what the Enter key sends. PowerShell takes "\n" as "continue on
    // the next line", so the command would sit there unrun.
    const cmd = command.trim() + (exec ? "\r" : "")
    if (!sendTerminalInput(sessionCode, cmd)) {
      toast.error("Not connected right now. Try again once the session reconnects")
      return
    }

    toast.success(exec ? "Executing command" : "Pasted in terminal")
  }

  return (
    <Sidebar side="right" variant="sidebar" collapsible="offcanvas" className="border-l border-border">
      {/* Header */}
      <SidebarHeader className="space-y-3 border-b border-border px-4 py-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <TabIcon className="h-4 w-4 text-primary" />
            <div className="flex flex-col">
              <span className="text-sm font-medium">{TABS[tab].title}</span>
              <span className="text-xs text-muted-foreground">
                {tab === "ai" ? PROVIDER_NAMES[config.provider] : `Session ${sessionCode}`}
              </span>
            </div>
          </div>

          {tab === "ai" && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsSettingsOpen(true)}
              className="h-8 w-8 rounded-full p-0"
              aria-label="AI settings"
            >
              <Settings className="h-4 w-4" />
            </Button>
          )}
        </div>

        <div className="flex items-center gap-1 rounded-md bg-muted/50 p-1">
          {(Object.keys(TABS) as SidebarTab[]).map((name) => (
            <Button
              key={name}
              type="button"
              size="sm"
              variant={tab === name ? "default" : "ghost"}
              aria-pressed={tab === name}
              className="h-7 flex-1 gap-1.5 px-2 text-xs"
              onClick={() => openTab(name)}
            >
              {TABS[name].label}
              {badges[name] > 0 && (
                <span className="rounded-full bg-primary px-1.5 text-[10px] text-primary-foreground">
                  {badges[name]}
                </span>
              )}
            </Button>
          ))}
        </div>
      </SidebarHeader>

      {tab === "chat" && (
        <SidebarContent className="min-h-0 overflow-hidden">
          <SessionChat />
        </SidebarContent>
      )}

      {tab === "people" && (
        <SidebarContent className="min-h-0 overflow-hidden">
          <SessionPeople />
        </SidebarContent>
      )}

      {tab === "settings" && (
        <SidebarContent className="min-h-0 overflow-hidden">
          <SessionSettings />
        </SidebarContent>
      )}

      {tab === "ai" && (
        <>
          {/* Content */}
          <SidebarContent>
            <SidebarGroup className="h-full px-0">
              <ScrollArea className="h-full">
                <div className="flex flex-col gap-4 p-4">
                  {messages.length === 0 && (
                    <>
                      <div className="rounded-lg border border-dashed border-border p-4 text-xs text-muted-foreground">
                        {system
                          ? `Describe what you need and get a ${system.shell} command for the host's ${system.os} machine.`
                          : "Describe what you need and get a command for the shared terminal."}{" "}
                        Nothing runs until you press Execute.
                      </div>
                      <div className="rounded-lg border border-dashed border-border p-4 text-xs text-muted-foreground">
                        Use <kbd>ctrl</kbd> + <kbd>b</kbd> to toggle this sidebar.
                      </div>
                    </>
                  )}

                  {messages.map((msg) => (
                    <div key={msg.id} className="overflow-hidden rounded-xl border border-border bg-muted/20">
                      {/* Prompt */}
                      <div className="border-b border-border px-3 py-3">
                        <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
                          <Sparkles className="h-3 w-3" />
                          Prompt
                        </div>
                        <div className="text-sm leading-relaxed">{msg.prompt}</div>
                      </div>

                      {/* Response */}
                      <div className="border-b border-border px-3 py-3">
                        <div className="mb-2 text-xs text-muted-foreground">Output</div>
                        <pre className="font-mono text-xs leading-relaxed whitespace-pre-wrap">{msg.response}</pre>
                      </div>

                      {/* Command, absent when the answer is only words */}
                      {msg.command && (
                        <div className="space-y-2 px-3 py-3">
                          <div className="text-xs text-muted-foreground">Command</div>
                          <code className="block overflow-x-auto rounded-md bg-black/40 px-2 py-2 font-mono text-xs">
                            {msg.command}
                          </code>
                          <div className="flex items-center justify-center gap-2">
                            <Button
                              size="sm"
                              className="flex-1 gap-2"
                              disabled={!canType}
                              title={canType ? undefined : cannotType}
                              onClick={() => executeCommand(msg.command)}
                            >
                              <Terminal className="max-h-3.5 max-w-3.5" />
                              Execute
                            </Button>
                            <Button
                              size="sm"
                              variant={"outline"}
                              className="flex-1 gap-2"
                              disabled={!canType}
                              title={canType ? undefined : cannotType}
                              onClick={() => executeCommand(msg.command, false)}
                            >
                              <ArrowUpLeft className="max-h-3.5 max-w-3.5" />
                              Paste
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </ScrollArea>
            </SidebarGroup>
          </SidebarContent>

          {/* Footer */}
          <SidebarFooter className="border-t border-border p-3">
            <form onSubmit={handleAI} className="flex items-center gap-2">
              {/* Provider and Model Selection */}
              <Select
                value={`${config.provider}:${model}`}
                onValueChange={(value) => {
                  // Split on the first ":" only — Ollama model ids commonly contain their own
                  // colon-separated tag (e.g. "llama3.2:3b"), which a naive split would truncate.
                  const sep = value.indexOf(":")
                  if (sep === -1) return
                  const provider = value.slice(0, sep) as typeof config.provider
                  const model = value.slice(sep + 1)
                  setProvider(provider)
                  setModel(provider, model)
                }}
              >
                <SelectTrigger aria-label="AI model" className="h-8 w-32 bg-muted/50 text-xs">
                  <SelectValue placeholder="Select Model" />
                </SelectTrigger>

                <SelectContent align="start">
                  {PROVIDERS.map((provider) => (
                    <SelectGroup key={provider}>
                      <SelectLabel>{PROVIDER_NAMES[provider]}</SelectLabel>
                      {(availableModels[provider] ?? DEFAULT_MODELS[provider]).length > 0 ? (
                        (availableModels[provider] ?? DEFAULT_MODELS[provider]).map((m) => (
                          <SelectItem key={m.id} value={`${provider}:${m.id}`}>
                            {m.name}
                          </SelectItem>
                        ))
                      ) : (
                        <SelectItem value={`${provider}:unknown`} disabled>
                          Set a tunnel URL first
                        </SelectItem>
                      )}
                    </SelectGroup>
                  ))}
                </SelectContent>
              </Select>

              <Input
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Describe a command"
                aria-label="Describe a command"
                className="h-8 flex-1 text-sm"
              />

              <Button
                type="submit"
                disabled={isLoading || !prompt.trim()}
                size="icon"
                className="h-8 w-8 shrink-0"
                aria-label="Ask"
              >
                {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ChevronRight className="h-4 w-4" />}
              </Button>
            </form>
          </SidebarFooter>
        </>
      )}

      <AISettings isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} />
    </Sidebar>
  )
}
