"use client"

import { useCallback, useRef } from "react"

import { useScrollFrame } from "@/hooks/use-scroll-frame"

const STOPS = [
  {
    name: "Their browser",
    body: "A viewer presses a key. The page sends it over a WebSocket. There's no plugin and no install.",
  },
  {
    name: "The relay",
    body: "It checks that the sender joined with the right key and that the session accepts input, then passes it on.",
  },
  {
    name: "Your shell",
    body: "The agent writes the key into a real shell on your machine. The output goes back the same way to everyone.",
  },
]

/** Follows one keystroke to the host and its output back, tied to scroll. */
export default function KeystrokePath() {
  const ref = useRef<HTMLDivElement | null>(null)

  useScrollFrame(
    useCallback(() => {
      const el = ref.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      const seen = Math.min(1, Math.max(0, (window.innerHeight * 0.85 - rect.top) / (window.innerHeight * 0.75)))
      // Out during the first half, back during the second.
      el.style.setProperty("--at", String(1 - Math.abs(seen * 2 - 1)))
      el.dataset.returning = String(seen > 0.5)
    }, [])
  )

  return (
    <section className="border-t">
      <div className="mx-auto max-w-7xl px-6 py-28 md:py-40">
        <h2 className="max-w-3xl text-4xl leading-tight font-medium tracking-[-0.03em] text-balance md:text-6xl">
          Where a keystroke goes
        </h2>
        <div ref={ref} className="group mt-16 md:mt-24">
          <div className="relative mr-[33.333%] hidden h-px bg-white/20 md:block" aria-hidden>
            <span
              className="absolute top-1/2 flex h-9 min-w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center border border-[#7c9cff] bg-primary px-3 font-mono text-sm group-data-[returning=true]:border-green-400 group-data-[returning=true]:bg-green-950"
              style={{ left: "calc(var(--at, 0) * 100%)" }}
            >
              <span className="group-data-[returning=true]:hidden">↵</span>
              <span className="hidden text-green-400 group-data-[returning=true]:inline">output</span>
            </span>
          </div>
          <ol className="grid gap-12 md:mt-12 md:grid-cols-3 md:gap-0">
            {STOPS.map((stop) => (
              <li key={stop.name} className="md:pr-12">
                <h3 className="text-2xl font-medium tracking-tight">{stop.name}</h3>
                <p className="mt-3 max-w-sm leading-relaxed text-muted-foreground">{stop.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  )
}
