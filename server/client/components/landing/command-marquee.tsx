"use client"

import { useCallback, useRef } from "react"

import { useScrollFrame } from "@/hooks/use-scroll-frame"

const ROWS = [
  ["npm test", "docker compose logs -f", "vim nginx.conf", "htop", "git rebase -i main", "psql", "ssh staging"],
  [
    "kubectl get pods",
    "terraform plan",
    "python manage.py shell",
    "tail -f app.log",
    "cargo build",
    "redis-cli",
    "top",
  ],
]

/** Two rows of commands that slide past each other as the page scrolls. */
export default function CommandMarquee() {
  const ref = useRef<HTMLDivElement | null>(null)

  useScrollFrame(
    useCallback(() => {
      const el = ref.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      if (rect.bottom < 0 || rect.top > window.innerHeight) return
      el.style.setProperty("--slide", String(1 - rect.bottom / (window.innerHeight + rect.height)))
    }, [])
  )

  return (
    <section className="border-y py-24 md:py-32">
      <h2 className="mx-auto max-w-7xl px-6 text-4xl leading-tight font-medium tracking-[-0.03em] text-balance md:text-6xl">
        If it runs in your shell, you can share it.
      </h2>
      <div ref={ref} className="mt-14 space-y-4 overflow-hidden" aria-hidden>
        {ROWS.map((row, i) => (
          <div
            key={i}
            className="flex w-max gap-4 will-change-transform motion-reduce:transform-none!"
            style={{
              transform: i
                ? "translateX(calc(-36% + var(--slide, 0) * 32%))"
                : "translateX(calc(var(--slide, 0) * -36%))",
            }}
          >
            {[...row, ...row].map((command, j) => (
              <span key={j} className="border bg-card/60 px-6 py-4 font-mono text-lg whitespace-nowrap md:text-2xl">
                <span className="text-green-400">$</span> {command}
              </span>
            ))}
          </div>
        ))}
      </div>
    </section>
  )
}
