"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Eye } from "lucide-react"
import { toast } from "sonner"
import { socket } from "@/lib/socket"
import { sendTerminalInput, setHostOnline } from "@/lib/terminal-input"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { SidebarTrigger } from "../ui/sidebar"
import CursorLayer from "./cursor-layer"
import { useSessionPresence } from "@/hooks/use-session-presence"

// After a dropped connection the host may be reconnecting too (a relay restart drops both),
// so a missing session is retried for a while before it is treated as gone.
const REJOIN_ATTEMPTS = 10
const REJOIN_DELAY_MS = 1500

const FONT_SIZE = 14
// Below this, text is unreadable, so a small screen scrolls sideways instead.
const MIN_FONT_SIZE = 8
// Long enough to sit out the sidebar's slide, so the shell is resized once and not per frame.
const RESIZE_SETTLE_MS = 120

export type SessionStatus = "connecting" | "connected" | "invalid" | "ended" | "key-required"

type TerminalSize = { cols: number; rows: number }

type SessionJoinedPayload = {
  status: string
  reason?: string
  message?: string
  readOnly?: boolean
  size?: TerminalSize | null
  hostOnline?: boolean
}

type Props = {
  sessionCode: string
  onStatusChange?: (status: SessionStatus) => void
}

// The host's link carries the access key in the fragment (…/session/123456#key) so it
// never reaches the Next.js server in a request line or ends up in its access logs.
function keyFromLocation() {
  if (typeof window === "undefined") return ""
  const raw = window.location.hash.replace(/^#/, "")
  try {
    return decodeURIComponent(raw)
  } catch {
    // A mangled link is not worth crashing over: the relay will ask for the key instead.
    return raw
  }
}

export default function TerminalView({ sessionCode, onStatusChange }: Props) {
  const router = useRouter()
  const terminalRef = useRef<HTMLDivElement | null>(null)
  const [viewerCount, setViewerCount] = useState(0)
  const [status, setStatus] = useState<SessionStatus>("connecting")
  const [reconnecting, setReconnecting] = useState(false)
  const [hostAway, setHostAway] = useState(false)
  const [accessKey, setAccessKey] = useState(keyFromLocation)
  const [keyInput, setKeyInput] = useState("")
  const { identity, readOnly, isController, controllerId, selfId } = useSessionPresence()
  const sawAnotherController = useRef(false)

  // Control moves down the join queue as viewers leave, so tell whoever inherits it —
  // but only on a real handover, not to the first viewer who had it from the start.
  useEffect(() => {
    if (!controllerId || !selfId) return

    if (controllerId !== selfId) {
      sawAnotherController.current = true
    } else if (sawAnotherController.current) {
      sawAnotherController.current = false
      toast.info("You now control this session")
    }
  }, [controllerId, selfId])

  // Held in a ref so renaming yourself mid-session does not re-run the effect below
  // and tear down the terminal — the relay is told about renames over its own event.
  const identityRef = useRef(identity)
  useEffect(() => {
    identityRef.current = identity
  }, [identity])

  // Report status upward without pulling the callback into the socket effect below —
  // an inline callback there would tear down and re-create the terminal on every render.
  useEffect(() => {
    onStatusChange?.(status)
  }, [status, onStatusChange])

  useEffect(() => {
    if (!terminalRef.current) return

    const container = terminalRef.current
    let cancelled = false
    let cleanup: (() => void) | undefined

    // Dynamically import xterm only in the browser
    Promise.all([import("xterm"), import("@xterm/addon-fit")]).then(([{ Terminal }, { FitAddon }]) => {
      if (cancelled) return

      const term = new Terminal({
        cursorBlink: true,
        convertEol: true,
        fontSize: FONT_SIZE,
        theme: { background: "#0a0a0a" },
      })

      const fitAddon = new FitAddon()
      term.loadAddon(fitAddon)
      term.open(container)

      // One shell has one size. The viewer in control sets it from their window; everyone
      // else draws that same grid, shrunk to fit, so lines wrap identically for all.
      let inControl = false
      let sharedSize: TerminalSize | null = null

      // The cursor layer covers exactly the drawn grid, which for most viewers is smaller
      // (or, when scrolling, larger) than the box around it.
      const placeCursorLayer = () => {
        const screen = container.querySelector(".xterm-screen")
        const box = container.parentElement
        if (!screen || !box) return

        const grid = screen.getBoundingClientRect()
        const outer = box.getBoundingClientRect()
        box.style.setProperty("--grid-left", `${grid.left - outer.left}px`)
        box.style.setProperty("--grid-top", `${grid.top - outer.top}px`)
        box.style.setProperty("--grid-width", `${grid.width}px`)
        box.style.setProperty("--grid-height", `${grid.height}px`)
      }

      const applySize = () => {
        if (!term.element) return
        term.element.style.width = ""
        term.options.fontSize = FONT_SIZE

        if (inControl || !sharedSize) {
          fitAddon.fit()
        } else {
          const { cols, rows } = sharedSize
          const fits = () => {
            const room = fitAddon.proposeDimensions()
            return !room || (room.cols >= cols && room.rows >= rows)
          }
          let size = FONT_SIZE
          while (size > MIN_FONT_SIZE && !fits()) {
            size -= 0.5
            term.options.fontSize = size
          }
          term.resize(cols, rows)

          // Still too wide at the smallest size: grow past the box, which then scrolls.
          const screen = term.element.querySelector(".xterm-screen")
          if (screen && screen.clientWidth > container.clientWidth) {
            term.element.style.width = `${screen.clientWidth + 16}px`
          }
        }
        placeCursorLayer()
      }

      const reportSize = () => {
        if (!inControl || term.options.disableStdin || !socket.connected) return
        socket.emit("resize", { sessionId: sessionCode, cols: term.cols, rows: term.rows })
      }

      const setControl = (id: string | null) => {
        inControl = Boolean(id) && id === socket.id && !term.options.disableStdin
        applySize()
        reportSize()
      }

      const showHost = (online: boolean) => {
        setHostOnline(online)
        setHostAway(!online)
      }

      requestAnimationFrame(() => {
        if (cancelled) return
        applySize()
        term.focus()
      })

      // True once the first join succeeds, so a later one is known to be a re-join.
      let hasJoined = false
      let rejoinAttempts = 0
      let rejoinTimer: ReturnType<typeof setTimeout> | undefined

      const join = () => {
        socket.emit("join-session", {
          sessionId: sessionCode,
          token: accessKey,
          identity: identityRef.current,
        })
      }

      // Named so cleanup can remove exactly these listeners. socket.off(event) with no
      // handler would also unhook the presence provider, which listens to some of the
      // same events on this shared socket.
      const handlers = {
        // Fires for every new connection, not only the first. The relay knows nothing about
        // a reconnected socket, so without joining again its input is silently dropped.
        connect: join,
        disconnect: () => {
          if (hasJoined) setReconnecting(true)
        },
        "session-joined": ({
          status,
          reason,
          message,
          readOnly: locked,
          size,
          hostOnline = true,
        }: SessionJoinedPayload) => {
          if (status === "success") {
            const rejoined = hasJoined
            hasJoined = true
            rejoinAttempts = 0
            setReconnecting(false)
            setStatus("connected")
            // xterm swallows keystrokes itself when stdin is disabled, so a read-only
            // viewer cannot even locally echo into a terminal they may not write to.
            term.options.disableStdin = Boolean(locked)
            showHost(hostOnline)
            // Taken before the scrollback arrives, so that it wraps the way it was written.
            // Who is in control follows in presence-state.
            inControl = false
            sharedSize = size ?? null
            applySize()
            toast.success(
              rejoined
                ? "Reconnected"
                : locked
                  ? "Connected — this session is read-only"
                  : "Connected to terminal session"
            )
          } else if (hasJoined && reason === "not_found" && rejoinAttempts < REJOIN_ATTEMPTS) {
            rejoinAttempts++
            rejoinTimer = setTimeout(join, REJOIN_DELAY_MS)
          } else if (reason === "key_required") {
            setStatus("key-required")
          } else {
            setReconnecting(false)
            setStatus("invalid")
            toast.error(message || "Invalid or expired session")
          }
        },
        // Scrollback the relay buffered before this viewer arrived. Reset first so a
        // re-join (a reconnect, or React's double-mount in dev) repaints the buffer
        // instead of appending a second copy of it.
        "terminal-history": (data: string) => {
          term.reset()
          term.write(data)
        },
        "presence-state": ({ controller }: { controller: string | null }) => setControl(controller),
        "controller-changed": ({ id }: { id: string | null }) => setControl(id),
        "terminal-size": (size: TerminalSize) => {
          sharedSize = size
          if (!inControl) applySize()
        },
        "host-status": ({ online }: { online: boolean }) => showHost(online),
        "terminal-output": (data: string) => term.write(data),
        "viewer-count": (count: number) => setViewerCount(count),
        "user-connected": ({ viewers }: { viewers: number }) => toast.info(`New viewer joined (${viewers} viewers)`),
        "viewer-disconnected": ({ viewers }: { viewers: number }) =>
          toast.info(`Viewer disconnected (${viewers} viewers left)`),
        "session-ended": () => {
          toast.error("Host disconnected")
          hasJoined = false
          setReconnecting(false)
          showHost(true)
          // Drop back out of "connected" so the AI sidebar unmounts — there is no
          // longer an agent on the other end to receive its commands.
          setStatus("ended")
          setTimeout(() => router.push("/"), 1500)
        },
        // One toast, updated in place, rather than a new one for every retry.
        connect_error: () => {
          if (!hasJoined) toast.error("Unable to connect to relay server", { id: "relay-error" })
        },
      }

      Object.entries(handlers).forEach(([event, handler]) => socket.on(event, handler))

      // Connected only after the listeners exist, so the reply and the replayed
      // scrollback that follows it cannot arrive before anything is listening.
      socket.connect()

      // The relay drops writes from a read-only session anyway; this just avoids
      // sending events that will be thrown away.
      term.onData((data) => {
        if (term.options.disableStdin) return
        sendTerminalInput(sessionCode, data)
      })
      term.onResize(reportSize)

      // Watches the box rather than the window, which does not change when the sidebar opens.
      let resizeTimer: ReturnType<typeof setTimeout> | undefined
      const resizeObserver = new ResizeObserver(() => {
        clearTimeout(resizeTimer)
        resizeTimer = setTimeout(applySize, RESIZE_SETTLE_MS)
      })
      resizeObserver.observe(container)
      container.addEventListener("scroll", placeCursorLayer)

      cleanup = () => {
        resizeObserver.disconnect()
        clearTimeout(resizeTimer)
        container.removeEventListener("scroll", placeCursorLayer)
        setHostOnline(true)
        clearTimeout(rejoinTimer)
        Object.entries(handlers).forEach(([event, handler]) => socket.off(event, handler))
        socket.disconnect()
        term.dispose()
      }
    })

    return () => {
      cancelled = true
      cleanup?.()
    }
    // Re-runs on a new access key, which re-joins with the key the viewer just entered.
  }, [router, sessionCode, accessKey])

  const submitKey = (e: React.FormEvent) => {
    e.preventDefault()
    const next = keyInput.trim()
    if (!next || next === accessKey) return

    // Keep the fragment in step so a refresh (or a copied URL) carries the key too.
    window.location.hash = encodeURIComponent(next)
    setStatus("connecting")
    setAccessKey(next)
  }

  return (
    <div className="relative flex h-screen flex-col bg-background">
      {/* ACCESS KEY OVERLAY */}
      {status === "key-required" && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-background">
          <form onSubmit={submitKey} className="w-full max-w-md space-y-4 border p-8 text-center">
            <h1 className="text-3xl font-medium">Access Key Required</h1>
            <p className="text-sm text-muted-foreground">
              Session {sessionCode} is protected. Paste the key shown on the host&apos;s terminal, or open the full link
              they shared.
            </p>
            <Input
              autoFocus
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              placeholder="access key"
              className="text-center font-mono"
            />
            <Button type="submit" className="w-full" disabled={!keyInput.trim()}>
              Join Session
            </Button>
          </form>
        </div>
      )}

      {/* INVALID OR ENDED SESSION OVERLAY */}
      {(status === "invalid" || status === "ended") && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-background">
          <div className="w-full max-w-md space-y-4 border p-8 text-center">
            <h1 className="text-3xl font-medium">{status === "ended" ? "Session Ended" : "Invalid Session"}</h1>
            <p className="text-sm text-muted-foreground">
              {status === "ended"
                ? "The host stopped sharing or lost connection."
                : "This session does not exist or has expired."}
            </p>
            <Button className="w-full" onClick={() => router.push("/")}>
              Back Home
            </Button>
          </div>
        </div>
      )}

      {/* LOADING OVERLAY */}
      {status === "connecting" && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-background">
          <div className="space-y-4 text-center">
            <div className="mx-auto h-10 w-10 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            <p className="text-sm text-muted-foreground">Connecting to session...</p>
          </div>
        </div>
      )}

      {/* TERMINAL UI (Always in DOM so terminalRef is never null) */}
      <div className="flex items-center justify-between gap-3 border-b bg-background px-3 py-3 sm:px-4">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-xs whitespace-nowrap">
          <span className="tracking-[0.15em] sm:tracking-[0.25em]">
            <span className="hidden uppercase sm:inline">Session </span>
            {sessionCode}
          </span>
          <span className="text-green-500">
            {viewerCount} {viewerCount === 1 ? "viewer" : "viewers"}
          </span>
          {reconnecting && (
            <span role="status" className="text-xs text-yellow-500">
              Reconnecting…
            </span>
          )}
          {hostAway && !reconnecting && (
            <span role="status" className="text-xs text-yellow-500">
              Host lost connection, waiting…
            </span>
          )}
          {readOnly && (
            <span
              className="flex items-center gap-1.5 rounded-full border border-yellow-500/40 px-2 py-0.5 text-[10px] tracking-[0.18em] text-yellow-500 uppercase"
              title="The host shared this session in read-only mode"
            >
              <Eye className="h-3 w-3" />
              Read-only
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <div className="flex items-center gap-2">
            {/* Button 1: Leave Session */}
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                router.push("/")
              }}
            >
              Leave<span className="hidden sm:inline"> Session</span>
            </Button>

            {/* Button 2: Stop Session — only the viewer holding control may end the
                session, and the relay refuses it in read-only mode, so anyone else
                would be looking at a button that silently does nothing. */}
            {!readOnly && isController && (
              <Button
                variant="destructive"
                size="sm"
                onClick={() => {
                  socket.emit("stop-session", sessionCode)
                }}
              >
                Stop<span className="hidden sm:inline"> Session</span>
              </Button>
            )}
            {status === "connected" && <SidebarTrigger className="sm:ml-2" />}
          </div>
        </div>
      </div>

      {/* Relative so the cursor layer overlays the terminal box, and only the terminal box */}
      <div className="relative min-h-0 w-full flex-1 overflow-hidden">
        <div ref={terminalRef} className="h-full w-full overflow-x-auto overflow-y-hidden" />
        {status === "connected" && <CursorLayer />}
      </div>
    </div>
  )
}
