"use client"

import { useEffect, useState } from "react"
import { Sparkles, Loader2, Terminal, ChevronRight, Bot, ArrowUpLeft, Settings, MessagesSquare } from "lucide-react"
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
import { useSessionPresence } from "@/hooks/use-session-presence"
import { useAIConfig } from "@/hooks/use-ai-config"
import { generateCommand } from "@/lib/ai-service"
import { fetchModels, AIModel } from "@/lib/ai-models"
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

type SidebarTab = "ai" | "chat"

export default function AISidebar({ sessionCode }: Props) {
  const { config, setProvider, setModel } = useAIConfig()
  const { messages: chatMessages, readOnly } = useSessionPresence()
  const [tab, setTab] = useState<SidebarTab>("ai")
  const [seenMessages, setSeenMessages] = useState(0)
  const [prompt, setPrompt] = useState("")
  const [isLoading, setIsLoading] = useState(false)
  const [messages, setMessages] = useState<AIMessage[]>([])
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  const [availableModels, setAvailableModels] = useState<Record<string, AIModel[]>>({})
  const [isFetchingModels, setIsFetchingModels] = useState(false)

  // const provider = config.provider
  // const apiKey = config.keys[provider]
  // const currentModel = config.model

  useEffect(() => {
    const updateModels = async () => {
      console.log("Updating models for provider:", config.provider)
      // You should probably uncomment this to prevent unnecessary API calls
      // if (!apiKey) return

      setIsFetchingModels(true)
      const openaimodels = await fetchModels("openai")
      const geminimodels = await fetchModels("gemini")
      const claudemodels = await fetchModels("claude")
      const localmodels = await fetchModels("local", config.keys.local)
      setAvailableModels({ openai: openaimodels, gemini: geminimodels, claude: claudemodels, local: localmodels })

      // Local models come from whatever is actually pulled on the user's Ollama instance,
      // so there's no sane hardcoded default — pick the first one automatically instead of
      // leaving the request to fail against a model that was never pulled.
      if (localmodels.length > 0 && !config.models.local) {
        setModel("local", localmodels[0].id)
      }

      setIsFetchingModels(false)
    }

    updateModels()
  }, [config])

  const handleAI = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!prompt.trim()) return

    const key = config.keys[config.provider]

    if (!key) {
      toast.error(
        config.provider === "local"
          ? "Set your Cloudflare Tunnel URL first"
          : `Configure ${config.provider} API key first`
      )
      return
    }

    setIsLoading(true)

    try {
      const result = await generateCommand(config.provider, key, prompt, config.models[config.provider] ?? "")
      if (!result) {
        toast.error("AI failed to generate response")
        return
      }
      try {
        const parsed = JSON.parse(result)

        const message: AIMessage = {
          id: crypto.randomUUID(),
          prompt,
          response: parsed.response,
          command: parsed.command,
        }

        setMessages((prev) => [...prev, message])
      } catch {
        const parsed = result

        const message: AIMessage = {
          id: crypto.randomUUID(),
          prompt,
          response: parsed,
          command: "",
        }

        setMessages((prev) => [...prev, message])
        toast.error("Failed to parse AI response")
      }
    } catch (err: any) {
      toast.error(err.message || "AI request failed")
    } finally {
      setIsLoading(false)
      setPrompt("")
    }
  }

  // Chat arriving while the AI tab is open is counted, not lost. Anything already on
  // screen counts as read, so the badge only ever reflects the AI tab.
  const unreadCount = tab === "chat" ? 0 : Math.max(0, chatMessages.length - seenMessages)

  const openTab = (next: SidebarTab) => {
    setTab(next)
    setSeenMessages(chatMessages.length)
  }

  const executeCommand = (command: string, exec: boolean = true) => {
    if (readOnly) {
      toast.error("This session is read-only — the host disabled remote input")
      return
    }

    const cmd = command.trim() + (exec ? "\n" : "") // Add newline if executing, otherwise just paste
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
            {tab === "ai" ? (
              <Bot className="h-4 w-4 text-primary" />
            ) : (
              <MessagesSquare className="h-4 w-4 text-primary" />
            )}
            <div className="flex flex-col">
              <span className="text-sm font-medium">{tab === "ai" ? "AI Assistant" : "Session Chat"}</span>
              <span className="text-[10px] tracking-wide text-muted-foreground uppercase">
                {tab === "ai" ? config.provider : `session ${sessionCode}`}
              </span>
            </div>
          </div>

          {tab === "ai" && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsSettingsOpen(true)}
              className="h-8 w-8 rounded-full p-0"
            >
              <Settings className="h-4 w-4" />
            </Button>
          )}
        </div>

        <div className="flex items-center gap-1 rounded-md bg-muted/50 p-1">
          <Button
            type="button"
            size="sm"
            variant={tab === "ai" ? "default" : "ghost"}
            className="h-7 flex-1 text-xs"
            onClick={() => openTab("ai")}
          >
            AI
          </Button>
          <Button
            type="button"
            size="sm"
            variant={tab === "chat" ? "default" : "ghost"}
            className="h-7 flex-1 gap-1.5 text-xs"
            onClick={() => openTab("chat")}
          >
            Chat
            {unreadCount > 0 && tab !== "chat" && (
              <span className="rounded-full bg-primary px-1.5 text-[10px] text-primary-foreground">{unreadCount}</span>
            )}
          </Button>
        </div>
      </SidebarHeader>

      {tab === "chat" && (
        <SidebarContent className="min-h-0 overflow-hidden">
          <SessionChat />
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
                        Ask AI to debug logs, generate commands, install packages, explain errors, or automate
                        workflows.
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

                      {/* Command */}
                      <div className="space-y-2 px-3 py-3">
                        <div className="text-xs text-muted-foreground">Command</div>
                        <code className="block overflow-x-auto rounded-md bg-black/40 px-2 py-2 font-mono text-xs">
                          {msg.command}
                        </code>
                        <div className="flex items-center justify-center gap-2">
                          <Button
                            size="sm"
                            className="max-w-[50%] gap-2"
                            disabled={readOnly}
                            title={readOnly ? "This session is read-only" : undefined}
                            onClick={() => executeCommand(msg.command)}
                          >
                            <Terminal className="max-h-3.5 max-w-3.5" />
                            Execute Command
                          </Button>
                          <Button
                            size="sm"
                            variant={"outline"}
                            className="max-w-[50%] gap-2 bg-blend-color-burn"
                            disabled={readOnly}
                            title={readOnly ? "This session is read-only" : undefined}
                            onClick={() => executeCommand(msg.command, false)}
                          >
                            <ArrowUpLeft className="max-h-3.5 max-w-3.5" />
                            Paste in Terminal
                          </Button>
                        </div>
                      </div>
                    </div>
                  ))}
                  <div className="animate-pulse text-center text-xs text-muted-foreground">
                    Waiting for your input...
                  </div>
                  {/* <div className="animate-pulse text-center text-xs text-muted-foreground">{JSON.stringify(config)}</div> */}
                </div>
              </ScrollArea>
            </SidebarGroup>
          </SidebarContent>

          {/* Footer */}
          <SidebarFooter className="border-t border-border p-3">
            <form onSubmit={handleAI} className="flex items-center gap-2">
              {/* Provider and Model Selection */}
              <Select
                value={`${config.provider}:${config.models[config.provider] ?? ""}`}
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
                <SelectTrigger className="h-8 w-32 bg-muted/50 text-xs capitalize">
                  <SelectValue placeholder="Select Model" />
                </SelectTrigger>

                <SelectContent align="start">
                  {(["openai", "claude", "gemini", "local"] as const).map((provider) => (
                    <SelectGroup key={provider}>
                      <SelectLabel className="capitalize">{provider}</SelectLabel>
                      {availableModels[provider]?.length > 0 ? (
                        availableModels[provider].map((m) => (
                          <SelectItem key={m.id} value={`${provider}:${m.id}`}>
                            {m.name}
                          </SelectItem>
                        ))
                      ) : (
                        <SelectItem value={`${provider}:unknown`} disabled>
                          {provider === "local" ? "Set a tunnel URL first" : "No models available"}
                        </SelectItem>
                      )}
                    </SelectGroup>
                  ))}
                </SelectContent>
              </Select>

              <Input
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder={`Ask ${config.provider}...`}
                className="h-8 flex-1 text-sm"
              />

              <Button type="submit" disabled={isLoading} size="icon" className="h-8 w-8 shrink-0">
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
