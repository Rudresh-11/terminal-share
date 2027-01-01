"use client"

import { useState } from "react"
import { Check, CircleAlert, Eye, EyeOff, Loader2, X } from "lucide-react"
import { Dialog } from "radix-ui"

import { PROVIDERS, useAIConfig, type AIProvider } from "@/hooks/use-ai-config"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { PROVIDER_NAMES, fetchModels } from "@/lib/ai-models"

interface AISettingsProps {
  isOpen: boolean
  onClose: () => void
}

export default function AISettings({ isOpen, onClose }: AISettingsProps) {
  const { config, updateKey, setProvider } = useAIConfig()

  return (
    <Dialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed top-1/2 left-1/2 z-50 max-h-[90svh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto border border-border bg-background shadow-2xl"
        >
          <div className="flex items-center justify-between border-b border-border px-6 py-4">
            <Dialog.Title className="font-medium">AI settings</Dialog.Title>
            <Dialog.Close asChild>
              <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Close">
                <X className="h-4 w-4" />
              </Button>
            </Dialog.Close>
          </div>

          <div className="space-y-6 p-6">
            <div role="group" aria-label="AI provider" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {PROVIDERS.map((provider) => (
                <Button
                  key={provider}
                  variant={config.provider === provider ? "default" : "outline"}
                  aria-pressed={config.provider === provider}
                  onClick={() => setProvider(provider)}
                  className="h-9"
                >
                  {PROVIDER_NAMES[provider]}
                </Button>
              ))}
            </div>

            {/* Keyed, so nothing typed or tested for one provider carries over to the next */}
            <ProviderForm
              key={config.provider}
              provider={config.provider}
              savedKey={config.keys[config.provider] ?? ""}
              onSave={(key) => updateKey(config.provider, key)}
            />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

type TestResult = { ok: boolean; message: string }

function ProviderForm({
  provider,
  savedKey,
  onSave,
}: {
  provider: AIProvider
  savedKey: string
  onSave: (key: string) => void
}) {
  const [value, setValue] = useState(savedKey)
  const [showKey, setShowKey] = useState(false)
  const [testing, setTesting] = useState(false)
  const [result, setResult] = useState<TestResult | null>(null)

  const isLocal = provider === "local"
  const name = PROVIDER_NAMES[provider]
  const key = value.trim()

  const save = (event: React.FormEvent) => {
    event.preventDefault()
    onSave(key)
    setResult({ ok: true, message: key ? "Saved in this browser." : "Removed from this browser." })
  }

  const test = async () => {
    setTesting(true)
    setResult(null)
    try {
      const count = (await fetchModels(provider, key)).length
      setResult(
        count
          ? { ok: true, message: `Connected. ${count} model${count === 1 ? "" : "s"} available.` }
          : { ok: false, message: "Connected, but there are no models yet. Run `ollama pull` with a model name." }
      )
    } catch (error) {
      const reason = error instanceof TypeError ? `Could not reach ${name}.` : (error as Error).message
      setResult({
        ok: false,
        message: isLocal
          ? `${reason} Check that Ollama and the tunnel are running, and allow this site as below.`
          : reason,
      })
    } finally {
      setTesting(false)
    }
  }

  return (
    <>
      <form onSubmit={save} className="space-y-3">
        <label htmlFor="ai-key" className="block text-sm">
          {isLocal ? "Tunnel URL" : `${name} API key`}
        </label>
        <div className="relative">
          <Input
            id="ai-key"
            type={isLocal || showKey ? "text" : "password"}
            autoComplete="off"
            spellCheck={false}
            placeholder={isLocal ? "https://xyz.trycloudflare.com" : undefined}
            value={value}
            onChange={(event) => {
              setValue(event.target.value)
              setResult(null)
            }}
            className="h-10 pr-10 font-mono text-sm"
          />
          {!isLocal && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="absolute top-0 right-0 h-10 w-10 text-muted-foreground"
              onClick={() => setShowKey(!showKey)}
              aria-label={showKey ? "Hide key" : "Show key"}
            >
              {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </Button>
          )}
        </div>

        <div className="flex gap-2">
          <Button type="submit" className="h-9 flex-1" disabled={key === savedKey}>
            {!key && savedKey ? "Remove" : "Save"}
          </Button>
          <Button type="button" variant="outline" className="h-9 flex-1" onClick={test} disabled={!key || testing}>
            {testing && <Loader2 className="h-4 w-4 animate-spin" />}
            Test connection
          </Button>
        </div>

        <p
          role="status"
          className={`flex items-start gap-2 text-sm ${result?.ok ? "text-green-600 dark:text-green-500" : "text-red-600 dark:text-red-400"}`}
        >
          {result &&
            (result.ok ? (
              <Check className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            ))}
          {result?.message}
        </p>
      </form>

      <p className="text-sm leading-relaxed text-muted-foreground">
        {isLocal
          ? "The URL is saved in this browser and called straight from it. It never reaches our servers."
          : `Your key is saved in this browser and sent straight from it to ${name === "Claude" ? "Anthropic" : name}. It never reaches our servers.`}
      </p>

      {provider === "local" && (
        <div className="space-y-2 rounded-sm border border-border/50 bg-muted/30 p-3">
          <p className="text-xs font-medium text-foreground">How to connect</p>
          <ol className="list-decimal space-y-2 pl-4 text-xs leading-relaxed text-muted-foreground">
            <li>
              Install{" "}
              <a href="https://ollama.com" target="_blank" rel="noreferrer" className="text-foreground underline">
                Ollama
              </a>{" "}
              and pull a model, e.g. <code className="font-mono text-foreground">ollama pull llama3.2</code>.
            </li>
            <li>
              Allow this site to call it. Before starting Ollama, set:
              <br />
              <code className="mt-1 block rounded bg-muted px-2 py-1 font-mono break-all text-foreground">
                OLLAMA_ORIGINS={window.location.origin}
              </code>
              then (re)start Ollama — it only reads this on startup. Use{" "}
              <code className="font-mono text-foreground">OLLAMA_ORIGINS=*</code> instead to allow every origin
              (simpler, less strict).
            </li>
            <li>
              Expose it publicly with a tunnel, e.g.{" "}
              <code className="font-mono text-foreground">cloudflared tunnel --url http://localhost:11434</code> (or a
              VS Code dev tunnel), and paste the resulting HTTPS URL above.
            </li>
            <li>
              Press <span className="text-foreground">Save</span>, then{" "}
              <span className="text-foreground">Test connection</span> to confirm it works before asking the AI
              anything.
            </li>
          </ol>
        </div>
      )}
    </>
  )
}
