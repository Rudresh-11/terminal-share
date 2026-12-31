"use client"

import Link from "next/link"
import { useCallback, useState } from "react"

import { Button } from "@/components/ui/button"
import { useScrollFrame } from "@/hooks/use-scroll-frame"
import { cn } from "@/lib/utils"

const LINKS = [
  ["Features", "#features"],
  ["How it works", "#how-it-works"],
  ["Questions", "#questions"],
]

/** Full-width at the top of the page, condensing into a floating bar once you scroll. */
export default function SiteNav() {
  const [floating, setFloating] = useState(false)
  useScrollFrame(useCallback(() => setFloating(window.scrollY > 80), []))

  return (
    <header className="pointer-events-none sticky top-0 z-50 h-16">
      <div
        className={cn(
          "pointer-events-auto mx-auto flex h-16 items-center justify-between border border-transparent px-6 transition-[max-width,translate,background-color,border-color] duration-500 ease-out motion-reduce:transition-none",
          floating ? "max-w-3xl translate-y-3 border-border bg-background/80 backdrop-blur-xl" : "max-w-7xl"
        )}
      >
        <Link href="/" className="text-sm font-semibold tracking-[0.12em]">
          TERMINAL<span className="text-green-500">.</span>SHARE
        </Link>
        <nav className="flex items-center gap-6 text-sm text-muted-foreground">
          {LINKS.map(([label, href]) => (
            <Link key={href} href={href} className="hidden transition-colors hover:text-foreground md:block">
              {label}
            </Link>
          ))}
          <Button asChild>
            <Link href="#join">Join</Link>
          </Button>
        </nav>
      </div>
    </header>
  )
}
