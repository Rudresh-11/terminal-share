"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Pause, Play, RotateCcw, Sparkles, Terminal } from "lucide-react"

import { useReducedMotion } from "@/hooks/use-reduced-motion"
import { useScrollFrame } from "@/hooks/use-scroll-frame"
import { cn } from "@/lib/utils"

/**
 * A scripted replay of a real session, drawn as a tilted window that straightens as
 * it scrolls into view.
 *
 * Everything on screen is derived from one elapsed-time value, so pausing, replaying,
 * and jumping to the end (reduced motion) are all just a matter of setting it.
 */

const TICK_MS = 50
const END_MS = 11500
const TYPE_MS = 55

// Same names and palette the relay hands to real viewers (lib/identity.ts).
const OTTER = { nickname: "quiet-otter", color: "#38bdf8" }
const FOX = { nickname: "amber-fox", color: "#fb923c" }

type Line = { at: number; text: string; kind?: "command" | "fail" | "ok" | "dim"; typed?: boolean }

const LINES: Line[] = [
  { at: 400, text: "npm test", kind: "command", typed: true },
  { at: 1300, text: "FAIL  test/orders.test.js", kind: "fail" },
  { at: 1300, text: "  Error: connect ECONNREFUSED 127.0.0.1:5432" },
  { at: 1500, text: "Tests: 9 failed, 15 passed, 24 total", kind: "dim" },
  { at: 6700, text: "docker compose up -d db", kind: "command" },
  { at: 7500, text: "✔ Container api-db-1  Started", kind: "ok" },
  { at: 8500, text: "npm test", kind: "command", typed: true },
  { at: 9600, text: "PASS  test/orders.test.js", kind: "ok" },
  { at: 9800, text: "Tests: 24 passed, 24 total", kind: "dim" },
]

const CHAT = [
  { at: 2500, from: OTTER, text: "Port 5432 refused. Postgres isn't running on your side." },
  { at: 3700, from: FOX, text: "Asking the AI to start it" },
  { at: 10600, from: OTTER, text: "All 24 green. Nice." },
]

const AI_PROMPT_AT = 4300
const AI_COMMAND_AT = 5200
const EXECUTE_AT = 6400

// Percentages of the window, like the fractions the relay streams for real cursors.
const OTTER_PATH = [
  { at: 0, x: 52, y: 62 },
  { at: 1700, x: 37, y: 27 },
  { at: 7600, x: 30, y: 47 },
  { at: 9900, x: 28, y: 63 },
]
const FOX_PATH = [
  { at: 0, x: 22, y: 78 },
  { at: 3000, x: 50, y: 48 },
  { at: 5500, x: 58, y: 90 },
  { at: 7000, x: 56, y: 50 },
]

function positionAt(path: typeof OTTER_PATH, elapsed: number) {
  return path.findLast((point) => point.at <= elapsed) ?? path[0]
}

function Cursor({ who, x, y }: { who: typeof OTTER; x: number; y: number }) {
  return (
    <div
      className="absolute transition-[left,top] duration-700 ease-in-out"
      style={{ left: `${x}%`, top: `${y}%`, transform: "translateZ(90px)" }}
    >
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

function TerminalLine({ line, elapsed }: { line: Line; elapsed: number }) {
  if (line.kind === "command") {
    const shown = line.typed ? line.text.slice(0, Math.ceil((elapsed - line.at) / TYPE_MS)) : line.text
    return (
      <div className="mt-3 first:mt-0">
        <span className="text-green-400">~/api $</span> <span className="text-white">{shown}</span>
      </div>
    )
  }

  return (
    <div
      className={cn(
        "whitespace-pre-wrap text-neutral-300",
        line.kind === "fail" && "text-red-400",
        line.kind === "ok" && "text-green-400",
        line.kind === "dim" && "text-neutral-400"
      )}
    >
      {line.text}
    </div>
  )
}

export default function ProductDemo() {
  const stageRef = useRef<HTMLDivElement | null>(null)
  const reducedMotion = useReducedMotion()
  const [elapsed, setElapsed] = useState(0)
  const [running, setRunning] = useState(false)

  const finished = elapsed >= END_MS
  const playing = running && !finished

  // Start on first sight, or go straight to the finished session for reduced motion.
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        observer.disconnect()
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) setElapsed(END_MS)
        else setRunning(true)
      },
      { threshold: 0.4 }
    )

    observer.observe(stage)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!playing) return
    const timer = setInterval(() => setElapsed((prev) => Math.min(END_MS, prev + TICK_MS)), TICK_MS)
    return () => clearInterval(timer)
  }, [playing])

  // Scrolling the demo toward the middle of the screen lays it flat. Written to a CSS
  // variable rather than state so scrolling never re-renders the window. Measured on the
  // stage, which is never transformed, so the tilt cannot feed back into itself.
  useScrollFrame(
    useCallback(() => {
      const stage = stageRef.current
      if (!stage || reducedMotion) return

      const top = stage.getBoundingClientRect().top + window.scrollY
      // Stays fully tilted until the window is well on screen, and is flat once centered.
      const start = Math.max(0, top - window.innerHeight * 0.6)
      const end = Math.max(start + 1, top - (window.innerHeight - stage.offsetHeight) / 2)
      const progress = Math.min(1, Math.max(0, (window.scrollY - start) / (end - start)))
      stage.style.setProperty("--tilt", String(1 - progress))
    }, [reducedMotion])
  )

  const toggle = () => {
    if (finished) {
      setElapsed(0)
      setRunning(true)
    } else {
      setRunning(!running)
    }
  }

  const executing = elapsed >= EXECUTE_AT && elapsed < EXECUTE_AT + 350
  const otter = positionAt(OTTER_PATH, elapsed)
  const fox = positionAt(FOX_PATH, elapsed)

  return (
    <div ref={stageRef} className="demo-stage relative">
      {/* The window is always dark, like the terminal it shows, whatever the page theme. */}
      <div
        className="demo-rotor dark relative h-[600px] text-foreground md:h-[580px]"
        role="img"
        aria-label="A shared terminal session. Tests fail because the database is down, a viewer spots it in chat, another runs the command the AI suggests, and the tests pass."
      >
        {/* Slab behind the window, which gives it a visible edge when tilted */}
        <div
          className="absolute inset-0 border border-white/10 bg-neutral-900"
          style={{ transform: "translateZ(-22px)" }}
        />

        <div
          className="absolute inset-0 flex flex-col overflow-hidden border border-white/15 bg-background"
          aria-hidden
        >
          <div className="flex h-13 shrink-0 items-center justify-between border-b px-5 text-xs">
            <div className="flex items-center gap-4">
              <span className="font-medium">Session 901162</span>
              <span className="text-green-500">2 viewers</span>
            </div>
            <span className="border px-3 py-1.5 text-muted-foreground">Leave session</span>
          </div>

          <div className="flex min-h-0 flex-1">
            <div className="min-w-0 flex-1 bg-[#0a0a0a] p-5 font-mono text-[13px] leading-6 md:text-sm md:leading-7">
              {LINES.filter((line) => line.at <= elapsed).map((line) => (
                <TerminalLine key={line.at + line.text} line={line} elapsed={elapsed} />
              ))}
              <div className="mt-1 h-4 w-2 bg-neutral-400" />
            </div>

            <div className="hidden w-72 shrink-0 flex-col border-l bg-sidebar md:flex">
              <div className="border-b p-4">
                <div className="text-sm font-medium">Session chat</div>
                <div className="mt-2 flex gap-3 text-xs">
                  {[OTTER, FOX].map((who) => (
                    <span key={who.nickname} className="flex items-center gap-1.5">
                      <span className="size-2 rounded-full" style={{ backgroundColor: who.color }} />
                      {who.nickname}
                    </span>
                  ))}
                </div>
              </div>
              <div className="flex flex-1 flex-col gap-4 p-4">
                {CHAT.filter((message) => message.at <= elapsed).map((message) => (
                  <div key={message.at} className="space-y-1">
                    <div className="text-xs font-medium" style={{ color: message.from.color }}>
                      {message.from.nickname}
                    </div>
                    <p className="text-sm leading-relaxed">{message.text}</p>
                  </div>
                ))}
              </div>
              <div className="border-t p-3">
                <div className="border bg-input/30 px-3 py-2 text-xs text-muted-foreground">Message everyone…</div>
              </div>
            </div>
          </div>
        </div>

        {/* Siblings of the window, not children: its overflow clipping would flatten them. */}
        <div className="absolute inset-0" style={{ transformStyle: "preserve-3d" }} aria-hidden>
          <div
            className={cn(
              "absolute right-4 bottom-5 w-72 border border-white/15 bg-card shadow-2xl shadow-black/60 transition-opacity duration-300 md:right-76 md:bottom-7 md:w-80",
              elapsed < AI_PROMPT_AT && "opacity-0"
            )}
            style={{ transform: "translateZ(56px)" }}
          >
            <div className="flex items-center gap-2 border-b px-4 py-3 text-sm">
              <Sparkles className="size-3.5 text-muted-foreground" />
              start the database
            </div>
            <div
              className={cn("space-y-3 p-4 transition-opacity duration-300", elapsed < AI_COMMAND_AT && "opacity-0")}
            >
              <code className="block bg-black/50 px-3 py-2 font-mono text-xs">docker compose up -d db</code>
              <span
                className={cn(
                  "flex h-8 w-full items-center justify-center gap-2 bg-primary text-xs font-medium text-primary-foreground transition-transform duration-150",
                  executing && "scale-95 brightness-150"
                )}
              >
                <Terminal className="size-3.5" />
                Execute command
              </span>
            </div>
          </div>

          <Cursor who={OTTER} x={otter.x} y={otter.y} />
          <Cursor who={FOX} x={fox.x} y={fox.y} />
        </div>
      </div>

      <div className="relative mt-14 flex justify-center">
        <button
          type="button"
          onClick={toggle}
          className="flex items-center gap-2 px-3 py-2 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          {playing ? (
            <Pause className="size-4" />
          ) : finished ? (
            <RotateCcw className="size-4" />
          ) : (
            <Play className="size-4" />
          )}
          {playing ? "Pause demo" : finished ? "Replay demo" : "Play demo"}
        </button>
      </div>
    </div>
  )
}
