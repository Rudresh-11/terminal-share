// app/page.tsx

"use client"

import { useRouter } from "next/navigation"
import Link from "next/link"
import { useState } from "react"
import { Check, Copy, Plus } from "lucide-react"

import CommandMarquee from "@/components/landing/command-marquee"
import FeatureStage from "@/components/landing/feature-stage"
import Floor from "@/components/landing/floor"
import KeystrokePath from "@/components/landing/keystroke-path"
import ProductDemo from "@/components/landing/product-demo"
import SiteNav from "@/components/landing/site-nav"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

const GITHUB_URL = "https://github.com/Rudresh-11/terminal-share"
const NPM_URL = "https://www.npmjs.com/package/@rudresh-11/termirror"
const INSTALL_COMMAND = "npm i -g @rudresh-11/termirror@latest"

function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    await navigator.clipboard.writeText(command)
    setCopied(true)
    setTimeout(() => setCopied(false), 1200)
  }

  return (
    <div className="flex items-center justify-between gap-3 border bg-muted/40 pl-4">
      <code className="min-w-0 overflow-x-auto py-3 font-mono text-[13px] whitespace-nowrap">{command}</code>
      <button
        type="button"
        onClick={copy}
        aria-label={copied ? "Copied" : `Copy ${command}`}
        className="shrink-0 p-3 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        {copied ? <Check className="size-4 text-green-500" /> : <Copy className="size-4" />}
      </button>
    </div>
  )
}

const FLAGS = [
  { flag: "--read-only", body: "Viewers can watch and chat, but not type, resize or stop the session." },
  { flag: "--tail", body: "Mirror the shared output in your own terminal as well." },
  { flag: "--relay <url>", body: "Use a relay you host yourself instead of the public one." },
  { flag: "--frontend <url>", body: "Change the viewer address printed in the link." },
  { flag: "--debug", body: "Log every socket event, for when something isn't connecting." },
]

const QUESTIONS = [
  {
    q: "Can anyone with the link run commands on my machine?",
    a: "Yes, unless you start with --read-only. Anyone who joins with the full link can type into your shell with your permissions, so send it only to people you trust.",
  },
  {
    q: "What does the relay keep?",
    a: "While a session is live it holds up to 64 KB of recent output and the last 100 chat messages in memory, so late joiners can catch up. Nothing is written to disk, and it's dropped when the session ends. Traffic isn't end-to-end encrypted, so use your own relay for sensitive work.",
  },
  {
    q: "What if everyone closes the tab?",
    a: "The session waits 60 seconds in case someone is only refreshing, then ends and stops the agent.",
  },
  {
    q: "Which shell does it open?",
    a: "PowerShell on Windows, and whatever your SHELL variable points to on macOS and Linux. It starts in your home folder when the first viewer joins.",
  },
  {
    q: "Where does my AI key go?",
    a: "It's saved in your browser. Requests to OpenAI, Gemini and Ollama go straight from your browser. Claude requests pass through this site's server, which forwards them.",
  },
]

export default function Page() {
  const router = useRouter()
  const [sessionCode, setSessionCode] = useState("")
  const [joinError, setJoinError] = useState(false)

  function joinSession(event: React.FormEvent) {
    event.preventDefault()

    // Accepts a bare code, "123456#key", or the whole link the host copied out of
    // their terminal — the key travels in the fragment either way.
    const raw = sessionCode.trim()
    const [codePart, keyPart] = raw.split("#")
    const code = codePart.replace(/.*\/session\//, "")

    if (!/^\d{6}$/.test(code)) {
      setJoinError(true)
      return
    }
    router.push(keyPart ? `/session/${code}#${encodeURIComponent(keyPart)}` : `/session/${code}`)
  }

  return (
    <div className="dark relative bg-background text-foreground [font-variant-ligatures:none] selection:bg-green-500/30">
      {/* Sits above the footer, which stays pinned behind it and is uncovered at the end */}
      <main className="relative z-10 overflow-x-clip bg-background">
        <SiteNav />

        <section className="mx-auto grid max-w-7xl gap-8 px-6 pt-14 pb-12 lg:grid-cols-[1.35fr_1fr] lg:items-end lg:gap-16 lg:pt-20">
          <h1 className="text-5xl leading-[1.02] font-medium tracking-[-0.045em] text-balance sm:text-6xl lg:text-[5.25rem]">
            Your terminal, live in their browser.
          </h1>

          <div>
            <p className="max-w-md leading-relaxed text-muted-foreground">
              Run one command and send the link. Teammates watch your shell, type into it, and fix the problem with you.
            </p>

            <form id="join" onSubmit={joinSession} className="mt-6 max-w-md scroll-mt-40">
              <label htmlFor="session-code" className="text-sm font-medium">
                Join a session
              </label>
              <div className="mt-2 flex">
                <Input
                  id="session-code"
                  value={sessionCode}
                  onChange={(e) => {
                    setSessionCode(e.target.value)
                    setJoinError(false)
                  }}
                  placeholder="Link or 6-digit code"
                  maxLength={300}
                  autoComplete="off"
                  aria-invalid={joinError}
                  aria-describedby={joinError ? "session-code-error" : undefined}
                  className="h-12 border-r-0 px-4"
                />
                <Button type="submit" className="h-12 px-6">
                  Join session
                </Button>
              </div>
              {joinError && (
                <p id="session-code-error" role="alert" className="mt-2 text-sm text-destructive">
                  That isn&apos;t a session link or a 6-digit code. Copy it again from the host&apos;s terminal.
                </p>
              )}
            </form>
          </div>
        </section>

        <section aria-label="Product demo" className="relative mx-auto max-w-7xl px-6 pb-20">
          {/* Light spilling out from under the window, so the tilt reads as depth */}
          <div className="pointer-events-none absolute inset-x-[-12%] -top-24 h-[900px] bg-[radial-gradient(ellipse_at_center,var(--primary),transparent_68%)] opacity-80" />
          <ProductDemo />
        </section>

        <CommandMarquee />
        <FeatureStage />
        <KeystrokePath />

        <section id="how-it-works" className="scroll-mt-16 border-t">
          <div className="mx-auto max-w-7xl px-6 py-28 md:py-40">
            <h2 className="max-w-3xl text-4xl leading-tight font-medium tracking-[-0.03em] md:text-6xl">
              Sharing in under a minute
            </h2>

            <ol className="mt-14 grid gap-12 md:grid-cols-3 md:gap-8">
              <li>
                <h3 className="text-lg font-medium">1. Install the agent</h3>
                <p className="mt-2 mb-5 text-sm leading-relaxed text-muted-foreground">
                  You need{" "}
                  <Link
                    href="https://nodejs.org/en/download"
                    target="_blank"
                    className="text-foreground underline underline-offset-4"
                  >
                    Node.js
                  </Link>{" "}
                  on the machine you want to share.
                </p>
                <CopyCommand command={INSTALL_COMMAND} />
              </li>
              <li>
                <h3 className="text-lg font-medium">2. Start a session</h3>
                <p className="mt-2 mb-5 text-sm leading-relaxed text-muted-foreground">
                  It prints a session code, an access key and a link.
                </p>
                <CopyCommand command="termirror" />
              </li>
              <li>
                <h3 className="text-lg font-medium">3. Send the link</h3>
                <p className="mt-2 mb-5 text-sm leading-relaxed text-muted-foreground">
                  Viewers open it in a browser. They have nothing to install.
                </p>
                <div className="overflow-x-auto border bg-muted/40 px-4 py-3 font-mono text-[13px] whitespace-nowrap">
                  /session/901162<span className="text-green-400">#kcbguaatytwj</span>
                </div>
              </li>
            </ol>
          </div>
        </section>

        <section id="options" className="scroll-mt-16 border-t">
          <div className="mx-auto grid max-w-7xl gap-12 px-6 py-28 md:py-40 lg:grid-cols-[1fr_1.5fr] lg:gap-20">
            <h2 className="text-4xl leading-tight font-medium tracking-[-0.03em] text-balance md:text-6xl lg:sticky lg:top-32 lg:self-start">
              One command, a few useful flags
            </h2>
            <dl className="border-t">
              {FLAGS.map(({ flag, body }) => (
                <div key={flag} className="grid gap-2 border-b py-7 sm:grid-cols-[13rem_1fr] sm:gap-6">
                  <dt className="font-mono text-green-400">{flag}</dt>
                  <dd className="leading-relaxed text-muted-foreground">{body}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section id="questions" className="scroll-mt-16 border-t">
          <div className="mx-auto grid max-w-7xl gap-12 px-6 py-28 md:py-40 lg:grid-cols-[1fr_1.5fr] lg:gap-20">
            <h2 className="text-4xl leading-tight font-medium tracking-[-0.03em] text-balance md:text-6xl lg:sticky lg:top-32 lg:self-start">
              Before you share your shell
            </h2>
            <div className="border-t">
              {QUESTIONS.map(({ q, a }, i) => (
                <details key={q} open={i === 0} className="group border-b">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-6 text-lg font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                    {q}
                    <Plus className="size-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-45" />
                  </summary>
                  <p className="max-w-xl pb-7 leading-relaxed text-muted-foreground">{a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="relative flex min-h-svh items-center border-t">
          <Floor />
          <div className="relative mx-auto w-full max-w-3xl px-6 py-28 text-center">
            <h2 className="text-5xl leading-[1.02] font-medium tracking-[-0.045em] text-balance md:text-7xl">
              Stop describing the error. Show them.
            </h2>
            <div className="mx-auto mt-10 max-w-md text-left">
              <CopyCommand command={INSTALL_COMMAND} />
            </div>
            <p className="mt-5 text-muted-foreground">
              Got a link already?{" "}
              <Link href="#join" className="text-foreground underline underline-offset-4">
                Join a session
              </Link>
            </p>
          </div>
        </section>
      </main>

      <footer className="landing-footer sticky bottom-0 flex min-h-[70svh] flex-col justify-between overflow-hidden px-6 pt-16">
        <div className="mx-auto grid w-full max-w-7xl grid-cols-2 gap-10 md:grid-cols-[2fr_1fr_1fr]">
          <p className="col-span-2 max-w-sm text-lg leading-relaxed md:col-span-1">
            Share a live terminal with a link. Open source, and yours to host.
          </p>
          <ul className="space-y-3">
            {[
              ["Features", "#features"],
              ["How it works", "#how-it-works"],
              ["Options", "#options"],
              ["Questions", "#questions"],
            ].map(([label, href]) => (
              <li key={href}>
                <Link href={href} className="text-white/75 hover:text-white">
                  {label}
                </Link>
              </li>
            ))}
          </ul>
          <ul className="space-y-3">
            <li>
              <Link href={GITHUB_URL} target="_blank" className="text-white/75 hover:text-white">
                GitHub
              </Link>
            </li>
            <li>
              <Link href={NPM_URL} target="_blank" className="text-white/75 hover:text-white">
                npm
              </Link>
            </li>
          </ul>
        </div>
        <div className="mx-auto w-full max-w-7xl">
          <p className="text-sm text-white/75">© 2026 Terminal Share</p>
          <div
            className="pb-[0.08em] text-center text-[13vw] leading-none font-semibold tracking-[-0.06em] whitespace-nowrap text-white/90"
            aria-hidden
          >
            terminal.share
          </div>
        </div>
      </footer>
    </div>
  )
}
