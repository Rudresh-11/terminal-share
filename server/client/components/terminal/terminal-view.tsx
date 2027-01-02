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
import SessionBar from "./session-bar"
import { hideHostKey, keysFromLocation, parseKeys } from "@/lib/session-link"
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

export type SessionStatus = "ask" | "waiting" | "connecting" | "connected" | "invalid" | "ended" | "key-required"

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

// Answers xterm gives by itself when a program queries the terminal. Every viewer's copy
// answers, so all but one are dropped or the shell would receive several.
const AUTOMATIC_REPLY = /^(?:\x1b\[[?>=]?[\d;]*[cnR]|\x1b\[\?[\d;]*\$y|\x1b[\]P][^]*)$/

const REFUSALS: Record<string, string> = {
  removed: "You were removed",
  locked: "Session locked",
  session_full: "Session full",
  declined: "You weren't let in",
}

export default function TerminalView({ sessionCode, onStatusChange }: Props) {
  const router = useRouter()
  const terminalRef = useRef<HTMLDivElement | null>(null)
  const [viewerCount, setViewerCount] = useState(0)
  const [status, setStatus] = useState<SessionStatus>("connecting")
  const [reconnecting, setReconnecting] = useState(false)
  const [hostAway, setHostAway] = useState(false)
  const [keys, setKeys] = useState(() => keysFromLocation(sessionCode))
  const [refusal, setRefusal] = useState({ title: "Invalid Session", body: "" })
  const [keyInput, setKeyInput] = useState("")
  const { identity, setNickname, readOnly, canStop, canType, managed, isHost, self, controllerId, selfId } =
    useSessionPresence()
  const sawAnotherController = useRef(false)
  const [nameInput, setNameInput] = useState(identity.nickname)

  // Control moves down the join queue as viewers leave, so tell whoever inherits it —
  // but only on a real handover, not to the first viewer who had it from the start.
  useEffect(() => {
    if (managed || !controllerId || !selfId) return

    if (controllerId !== selfId) {
      sawAnotherController.current = true
    } else if (sawAnotherController.current) {
      sawAnotherController.current = false
      toast.info("You now control this session")
    }
  }, [managed, controllerId, selfId])

  // The terminal is created once, so it reads these from refs and is told when they change.
  const canTypeRef = useRef(canType)
  const applyCanType = useRef<(() => void) | null>(null)
  const couldType = useRef<boolean | null>(null)
  const joined = self !== null
  useEffect(() => {
    canTypeRef.current = canType
    applyCanType.current?.()

    if (!joined) return
    if (managed && !isHost && couldType.current !== null && couldType.current !== canType) {
      toast.info(canType ? "You can type now" : "You can no longer type")
    }
    couldType.current = canType
  }, [joined, canType, managed, isHost])

  // A tick later, once the router follows history changes. Any sooner and it would still hold
  // the original address, and could put it back.
  useEffect(() => {
    const timer = setTimeout(() => hideHostKey(sessionCode, keys))
    return () => clearTimeout(timer)
  }, [sessionCode, keys])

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

  // Asks the host to be let in, under whatever name was typed.
  const knock = useRef<(() => void) | null>(null)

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
      let readOnlySession = false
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
        if (!inControl || readOnlySession || !socket.connected) return
        socket.emit("resize", { sessionId: sessionCode, cols: term.cols, rows: term.rows })
      }

      const setControl = (id: string | null) => {
        inControl = Boolean(id) && id === socket.id && !readOnlySession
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
      let hasKnocked = false
      let rejoinAttempts = 0
      let rejoinTimer: ReturnType<typeof setTimeout> | undefined

      const join = () => {
        socket.emit("join-session", {
          sessionId: sessionCode,
          token: keys.accessKey,
          hostKey: keys.hostKey || undefined,
          knock: hasKnocked,
          identity: identityRef.current,
        })
      }

      knock.current = () => {
        hasKnocked = true
        join()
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
            readOnlySession = Boolean(locked)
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
          } else if (status === "waiting") {
            setReconnecting(false)
            setStatus("waiting")
          } else if (reason === "approval_required") {
            // Somebody who was inside is known to want back in: a relay restart forgot them.
            if (hasJoined) knock.current?.()
            else setStatus("ask")
          } else if ((hasJoined || hasKnocked) && reason === "not_found" && rejoinAttempts < REJOIN_ATTEMPTS) {
            rejoinAttempts++
            rejoinTimer = setTimeout(join, REJOIN_DELAY_MS)
          } else if (reason === "key_required") {
            setStatus("key-required")
          } else {
            setReconnecting(false)
            setRefusal({ title: REFUSALS[reason ?? ""] ?? "Invalid Session", body: message ?? "" })
            setStatus("invalid")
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
        removed: () => {
          hasJoined = false
          socket.disconnect()
          setRefusal({ title: REFUSALS.removed, body: "The host removed you from this session" })
          setStatus("invalid")
        },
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

      // The relay drops what somebody may not type anyway. With stdin disabled xterm also
      // stops answering programs' queries on their behalf.
      applyCanType.current = () => {
        term.options.disableStdin = !canTypeRef.current
      }
      applyCanType.current()

      term.onData((data) => {
        if (term.options.disableStdin || (!inControl && AUTOMATIC_REPLY.test(data))) return
        sendTerminalInput(sessionCode, data)
      })
      term.onKey(({ domEvent }) => {
        if (!term.options.disableStdin || domEvent.ctrlKey || domEvent.metaKey) return
        toast.info("You're watching only", { id: "view-only" })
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
        applyCanType.current = null
        knock.current = null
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
  }, [router, sessionCode, keys])

  const submitKey = (e: React.FormEvent) => {
    e.preventDefault()
    const next = parseKeys(keyInput)
    if (!next.accessKey || next.accessKey === keys.accessKey) return

    // Keep the fragment in step so a refresh (or a copied URL) carries the key too.
    window.location.hash = encodeURIComponent(next.accessKey)
    setStatus("connecting")
    setKeys(next)
  }

  const askToJoin = (e: React.FormEvent) => {
    e.preventDefault()
    const nickname = nameInput.trim()
    if (!nickname) return

    // Set here as well, because the state behind it only arrives with the next render.
    identityRef.current = { ...identityRef.current, nickname }
    setNickname(nickname)
    knock.current?.()
  }

  return (
    <div className="relative flex h-screen flex-col bg-background">
      {/* WAITING ROOM */}
      {(status === "ask" || status === "waiting") && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-background p-4">
          {status === "ask" ? (
            <form onSubmit={askToJoin} className="w-full max-w-md space-y-4 border p-8 text-center">
              <h1 className="text-3xl font-medium">Ask to join</h1>
              <p className="text-sm text-muted-foreground">
                The host lets people in to session {sessionCode}. Use a name they will recognize.
              </p>
              <Input
                autoFocus
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                onFocus={(e) => e.target.select()}
                maxLength={24}
                aria-label="Your name"
                className="text-center"
              />
              <Button type="submit" className="w-full" disabled={!nameInput.trim()}>
                Ask to join
              </Button>
            </form>
          ) : (
            <div role="status" className="w-full max-w-md space-y-4 border p-8 text-center">
              <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
              <h1 className="text-3xl font-medium">Waiting for the host</h1>
              <p className="text-sm text-muted-foreground">
                You&apos;ll join as {identity.nickname} as soon as the host lets you in.
              </p>
              <Button variant="outline" className="w-full" onClick={() => router.push("/")}>
                Cancel
              </Button>
            </div>
          )}
        </div>
      )}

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
            <h1 className="text-3xl font-medium">{status === "ended" ? "Session Ended" : refusal.title}</h1>
            <p className="text-sm text-muted-foreground">
              {status === "ended"
                ? "The host stopped sharing or lost connection."
                : refusal.body || "This session does not exist or has expired."}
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

            {/* Button 2: Stop Session, hidden from everyone the relay would refuse. */}
            {canStop && (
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
      {status === "connected" && <SessionBar />}
    </div>
  )
}
