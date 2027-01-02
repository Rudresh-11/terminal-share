"use client"

import { useCallback, useRef, useState } from "react"
import { Check, Eye, KeyRound, ShieldCheck, Sparkles, X } from "lucide-react"

import Floor from "@/components/landing/floor"
import { useReducedMotion } from "@/hooks/use-reduced-motion"
import { useScrollFrame } from "@/hooks/use-scroll-frame"
import { cn } from "@/lib/utils"

/**
 * A pinned scene that the features swing through one at a time. Scroll position is the
 * only clock: it moves the panels, types the commands and drives the floor, so scrolling
 * back up runs everything in reverse.
 */

// Screens of scrolling each feature gets while the stage is pinned.
const SCREENS_PER_SCENE = 1.15

const OTTER = { nickname: "quiet-otter", color: "#38bdf8" }
const FOX = { nickname: "amber-fox", color: "#fb923c" }
const HERON = { nickname: "mellow-heron", color: "#a78bfa" }

const clamp = (value: number) => Math.min(1, Math.max(0, value))
/** How far `value` is through the span from..to, eased at both ends. */
const span = (value: number, from: number, to: number) => {
  const x = clamp((value - from) / (to - from))
  return x * x * (3 - 2 * x)
}
const typed = (text: string, c: number, from: number, to: number) =>
  text.slice(0, Math.round(clamp((c - from) / (to - from)) * text.length))

type SceneProps = { c: number }

function Prompt({ children }: { children: React.ReactNode }) {
  return (
    <div>
      <span className="text-green-400">~/api $</span> <span className="text-white">{children}</span>
    </div>
  )
}

function Pointer({ who, x, y }: { who: typeof OTTER; x: number; y: number }) {
  return (
    <div className="absolute" style={{ left: `${x}%`, top: `${y}%` }}>
      <svg width="20" height="20" viewBox="0 0 18 18" fill="none">
        <path d="M3 2.5 L14 8.2 L8.9 9.6 L6.7 14.4 Z" fill={who.color} stroke="#0a0a0a" strokeLinejoin="round" />
      </svg>
      <span
        className="absolute top-4 left-3 rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap text-black"
        style={{ backgroundColor: who.color }}
      >
        {who.nickname}
      </span>
    </div>
  )
}

function CursorsScene({ c }: SceneProps) {
  const a = span(c, 0, 0.4)
  const b = span(c, 0.35, 0.75)
  return (
    <>
      <Prompt>kubectl get pods</Prompt>
      <div className="whitespace-pre text-neutral-400">{"NAME      READY  STATUS"}</div>
      <div className="whitespace-pre text-neutral-300">{"web-5c8   1/1    Running"}</div>
      <div className={cn("whitespace-pre", c > 0.3 ? "text-red-400" : "text-neutral-300")}>
        {"api-7d9   0/1    CrashLoopBackOff"}
      </div>
      <div className="mt-3">
        <Prompt>{typed("kubectl logs api-7d9", c, 0.45, 0.7)}</Prompt>
      </div>
      {c > 0.78 && <div className="text-neutral-300">Error: STRIPE_KEY is not set</div>}
      <Pointer who={OTTER} x={78 - a * 12} y={80 - a * 40} />
      <Pointer who={FOX} x={16 + b * 38} y={86 - b * 24} />
      <Pointer who={HERON} x={66 - b * 8} y={14 + b * 64} />
    </>
  )
}

function AiScene({ c }: SceneProps) {
  return (
    <div className="flex h-full flex-col gap-3 font-sans md:gap-4">
      <div className="border bg-card">
        <div className="flex min-h-12 items-center gap-2 border-b px-4 text-sm">
          <Sparkles className="size-4 shrink-0 text-muted-foreground" />
          {typed("what is using port 3000?", c, 0, 0.3)}
        </div>
        <div className={cn("space-y-2 p-3 md:space-y-3 md:p-4", c < 0.38 && "invisible")}>
          <p className="hidden text-sm text-muted-foreground md:block">Find the process listening on port 3000.</p>
          <code className="block bg-black/50 px-3 py-2 font-mono text-sm">lsof -i :3000</code>
          <div
            className={cn(
              "flex h-9 items-center justify-center bg-primary text-sm font-medium",
              c > 0.58 && c < 0.68 && "brightness-150"
            )}
          >
            Execute command
          </div>
        </div>
      </div>
      <div className={cn("font-mono text-[13px] leading-6 md:text-sm", c < 0.68 && "invisible")}>
        <Prompt>lsof -i :3000</Prompt>
        <div className={cn("whitespace-pre text-neutral-300", c < 0.78 && "invisible")}>
          {"COMMAND  PID    NAME\nnode     48213  *:3000 (LISTEN)"}
        </div>
      </div>
    </div>
  )
}

const EVENTS = [
  { action: "Types a command", allowed: false },
  { action: "Resizes the terminal", allowed: false },
  { action: "Tries to stop the session", allowed: false },
  { action: "Sends a chat message", allowed: true },
  { action: "Points with a cursor", allowed: true },
]

function ReadOnlyScene({ c }: SceneProps) {
  return (
    <div className="font-sans">
      <div className="flex items-center justify-between gap-4 font-mono text-[13px] md:text-sm">
        <Prompt>termirror --read-only</Prompt>
        <span className="hidden items-center gap-1.5 text-yellow-400 sm:flex">
          <Eye className="size-4" /> Read-only
        </span>
      </div>
      <ul className="mt-5 border-t">
        {EVENTS.map((event, i) => {
          const shown = span(c, i * 0.16, i * 0.16 + 0.14)
          return (
            <li
              key={event.action}
              className="flex items-center justify-between border-b py-3 text-sm md:py-3.5"
              style={{ opacity: shown }}
            >
              <span>{event.action}</span>
              <span className={cn("flex items-center gap-1.5", event.allowed ? "text-green-400" : "text-red-400")}>
                {event.allowed ? <Check className="size-4" /> : <X className="size-4" />}
                {event.allowed ? "Allowed" : "Blocked"}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

const KEY = "kcbguaatytwj"

function KeyScene({ c }: SceneProps) {
  const connected = c > 0.82
  return (
    <div className="flex h-full flex-col justify-center gap-8 font-sans">
      <div className="font-mono text-lg sm:text-2xl md:text-3xl">
        <span className="text-muted-foreground">/session/</span>
        <span className="text-white">901162</span>
        <span className="text-green-400" style={{ opacity: 0.15 + 0.85 * span(c, 0.1, 0.35) }}>
          #{KEY}
        </span>
      </div>
      <div className="border bg-card p-5">
        <div className="flex items-center gap-2 text-sm font-medium">
          {connected ? <Check className="size-4 text-green-400" /> : <KeyRound className="size-4" />}
          {connected ? "Connected to session 901162" : "Access key required"}
        </div>
        <div className="mt-4 h-11 border bg-input/30 px-4 font-mono leading-11 tracking-widest">
          {typed(KEY, c, 0.42, 0.78)}
        </div>
      </div>
    </div>
  )
}

function ControlScene({ c }: SceneProps) {
  const allowed = c > 0.55
  const people = [
    { who: OTTER, status: "Host", on: true },
    {
      who: FOX,
      status: allowed ? (c > 0.72 ? "Typing…" : "Can type") : c > 0.25 ? "Wants to type" : "Watching",
      on: allowed,
    },
    { who: HERON, status: "Watching", on: false },
  ]
  return (
    <div className="font-sans">
      <p className="text-sm text-muted-foreground">People in this session</p>
      <ul className="mt-4 space-y-3">
        {people.map(({ who, status, on }, i) => (
          <li key={who.nickname} className="flex h-16 items-center justify-between border bg-card px-4 text-sm">
            <span className="flex items-center gap-3">
              <span className="size-2.5 rounded-full" style={{ backgroundColor: who.color }} />
              <span className="leading-tight">
                {who.nickname}
                <span className="mt-1 block text-xs text-muted-foreground">{status}</span>
              </span>
            </span>
            {i === 0 ? (
              <ShieldCheck className="size-4 text-green-400" />
            ) : (
              <span
                className={cn(
                  "flex h-5 w-9 items-center rounded-full px-0.5 transition-colors",
                  on ? "justify-end bg-green-500" : "bg-input"
                )}
              >
                <span className="size-4 rounded-full bg-white" />
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

const SCENES = [
  {
    title: "Everyone's hands on one shell",
    body: "Every viewer sees the same output and, if you let them, types into the same prompt. You can always see who is typing and who is pointing at what.",
    Panel: CursorsScene,
  },
  {
    title: "Ask for a command in plain words",
    body: "Describe what you need and the assistant writes the command. Nothing runs until someone presses Execute. Bring a key for OpenAI, Claude or Gemini, or use your own Ollama.",
    Panel: AiScene,
  },
  {
    title: "Let them look without touching",
    body: "Add one flag for demos and interviews. The relay itself refuses the input, so it holds even if someone tampers with the page.",
    Panel: ReadOnlyScene,
  },
  {
    title: "Guessing the code isn't enough",
    body: "Every session gets a 12-character key alongside its 6-digit code. Send the full link and it's filled in. Send only the code and they're asked for it.",
    Panel: KeyScene,
  },
  {
    title: "You decide who types",
    body: "You let people in to watch, and they ask when they want to type. Allow them one by one, take it back at any time, remove someone or lock the session.",
    Panel: ControlScene,
  },
]

function PanelFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative h-[340px] border border-white/15 bg-[#0a0a0a] shadow-[0_0_90px_-10px_rgba(60,95,255,0.45)] md:h-[430px]">
      <div className="flex h-10 items-center border-b px-5 text-xs text-muted-foreground">Session 901162</div>
      <div className="absolute inset-x-0 top-10 bottom-0 overflow-hidden p-5 font-mono text-[13px] leading-6 md:p-7 md:text-base md:leading-8">
        {children}
      </div>
    </div>
  )
}

function SceneText({ title, body }: { title: string; body: string }) {
  return (
    <>
      <h3 className="text-3xl leading-[1.05] font-medium tracking-[-0.035em] text-balance md:text-5xl lg:text-6xl">
        {title}
      </h3>
      <p className="mt-4 max-w-md text-sm leading-relaxed text-muted-foreground md:mt-6 md:text-base">{body}</p>
    </>
  )
}

export default function FeatureStage() {
  const sectionRef = useRef<HTMLElement | null>(null)
  const reducedMotion = useReducedMotion()
  // Position in scenes: 1.5 is halfway through the second. Starts just before the first.
  const [position, setPosition] = useState(-0.5)

  useScrollFrame(
    useCallback(() => {
      const section = sectionRef.current
      if (!section) return
      const raw = -section.getBoundingClientRect().top / (window.innerHeight * SCREENS_PER_SCENE)
      // Rounded and clamped so scrolling elsewhere on the page never re-renders this.
      setPosition(Math.round(Math.min(SCENES.length, Math.max(-0.5, raw)) * 500) / 500)
    }, [])
  )

  if (reducedMotion) {
    return (
      <section id="features" ref={sectionRef} className="scroll-mt-20">
        {SCENES.map(({ title, body, Panel }) => (
          <div key={title} className="mx-auto grid max-w-7xl gap-8 px-6 py-20 md:grid-cols-2 md:items-center md:gap-16">
            <div>
              <SceneText title={title} body={body} />
            </div>
            <div role="presentation" aria-hidden>
              <PanelFrame>
                <Panel c={1} />
              </PanelFrame>
            </div>
          </div>
        ))}
      </section>
    )
  }

  const current = Math.min(SCENES.length - 1, Math.max(0, Math.floor(position)))

  return (
    <section
      id="features"
      ref={sectionRef}
      className="relative"
      style={{ height: `${(SCENES.length * SCREENS_PER_SCENE + 1) * 100}vh` }}
    >
      <div
        className="sticky top-0 h-svh overflow-hidden"
        style={{ "--travel": position.toFixed(3) } as React.CSSProperties}
      >
        <Floor />

        {SCENES.map(({ title, body, Panel }, i) => {
          const t = position - i
          const last = i === SCENES.length - 1
          // The first scene arrives with the section; the last stays until it scrolls away.
          const enter = i === 0 ? span(t, -0.45, -0.05) : span(t, -0.01, 0.14)
          const exit = last ? 0 : span(t, 0.86, 1)
          const visible = enter * (1 - exit)
          // Alternate sides, so each panel swings in from the edge it sits against.
          const side = i % 2 === 0 ? 1 : -1
          const turn = side * ((1 - enter) * 65 - exit * 55 - 16 + clamp(t) * 12)

          return (
            <div
              key={title}
              className={cn(
                "absolute inset-0 mx-auto flex max-w-7xl flex-col justify-center gap-7 px-6 pt-20 pb-10 md:items-center md:gap-14",
                side === 1 ? "md:flex-row" : "md:flex-row-reverse"
              )}
              style={{ opacity: visible }}
            >
              <div
                className="md:w-[38%]"
                style={{ transform: `translateY(${((1 - enter) * 60 - exit * 60).toFixed(1)}px)` }}
              >
                <SceneText title={title} body={body} />
              </div>
              <div className="md:w-[62%]" style={{ perspective: 1500 }} aria-hidden>
                {/* Only the panel on stage does any work */}
                {visible > 0 && (
                  <div
                    style={{
                      transform: `translate3d(${(side * ((1 - enter) * 35 - exit * 25)).toFixed(2)}%, 0, ${(-500 * (1 - visible)).toFixed(0)}px) rotateX(8deg) rotateY(${turn.toFixed(2)}deg)`,
                    }}
                  >
                    <PanelFrame>
                      <Panel c={clamp((t - 0.1) / 0.62)} />
                    </PanelFrame>
                  </div>
                )}
              </div>
            </div>
          )
        })}

        <div className="absolute inset-x-0 bottom-8 flex justify-center gap-2" aria-hidden>
          {SCENES.map(({ title }, i) => (
            <span key={title} className="h-0.5 w-10 bg-white/15">
              <span
                className="block h-full origin-left bg-white"
                style={{ transform: `scaleX(${i < current ? 1 : clamp(position - i).toFixed(3)})` }}
              />
            </span>
          ))}
        </div>
      </div>
    </section>
  )
}
