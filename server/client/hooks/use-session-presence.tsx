// server/client/hooks/use-session-presence.tsx
"use client"

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"

import { socket } from "@/lib/socket"
import { loadIdentity, saveIdentity, type Identity } from "@/lib/identity"

export type Participant = {
  id: string
  nickname: string
  color: string
}

export type ChatMessage = {
  id: string
  from: string
  nickname: string
  color: string
  text: string
  at: number
}

export type RemoteCursor = {
  id: string
  x: number
  y: number
}

/** What the host's agent runs on. Null when an older agent did not say. */
export type HostSystem = { os: string; shell: string }

type PresenceValue = {
  identity: Identity
  /** Socket id the relay assigned us; null until the join succeeds. */
  selfId: string | null
  /** Host started the agent with --read-only: viewers may watch but not write. */
  readOnly: boolean
  system: HostSystem | null
  /** Longest-present viewer, who alone may stop the session. */
  controllerId: string | null
  isController: boolean
  participants: Participant[]
  cursors: RemoteCursor[]
  messages: ChatMessage[]
  sendMessage: (text: string) => void
  sendCursor: (x: number, y: number) => void
  setNickname: (nickname: string) => void
}

const PresenceContext = createContext<PresenceValue | null>(null)

// One cursor frame every ~40ms is smooth to the eye and keeps a fast mouse from
// flooding the relay with hundreds of events per second.
const CURSOR_INTERVAL_MS = 40

export function SessionPresenceProvider({ sessionCode, children }: { sessionCode: string; children: React.ReactNode }) {
  const [identity, setIdentity] = useState<Identity>(loadIdentity)
  const [selfId, setSelfId] = useState<string | null>(null)
  const [participants, setParticipants] = useState<Participant[]>([])
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [cursors, setCursors] = useState<Record<string, RemoteCursor>>({})
  const [readOnly, setReadOnly] = useState(false)
  const [system, setSystem] = useState<HostSystem | null>(null)
  const [controllerId, setControllerId] = useState<string | null>(null)
  const lastCursorSent = useRef(0)

  useEffect(() => {
    const onSessionJoined = ({
      status,
      readOnly: locked,
      system: host,
    }: {
      status: string
      readOnly?: boolean
      system?: HostSystem | null
    }) => {
      if (status !== "success") return
      setReadOnly(Boolean(locked))
      setSystem(host ?? null)
    }

    const onPresenceState = ({
      participants: list,
      you,
      controller,
    }: {
      participants: Participant[]
      you: string
      controller: string | null
    }) => {
      setParticipants(list)
      // After a reconnect this is a fresh list, and ids in the old cursors are stale.
      setCursors({})
      setSelfId(you)
      setControllerId(controller ?? null)
    }

    const onControllerChanged = ({ id }: { id: string | null }) => setControllerId(id)

    const onPresenceJoin = ({ participant }: { participant: Participant }) => {
      setParticipants((prev) => [...prev.filter((p) => p.id !== participant.id), participant])
    }

    const onPresenceLeave = ({ id }: { id: string }) => {
      setParticipants((prev) => prev.filter((p) => p.id !== id))
      setCursors((prev) => {
        if (!prev[id]) return prev
        const next = { ...prev }
        delete next[id]
        return next
      })
    }

    const onPresenceUpdate = ({ id, nickname }: { id: string; nickname: string }) => {
      setParticipants((prev) => prev.map((p) => (p.id === id ? { ...p, nickname } : p)))
      setMessages((prev) => prev.map((m) => (m.from === id ? { ...m, nickname } : m)))
    }

    const onChatHistory = ({ messages: list }: { messages: ChatMessage[] }) => setMessages(list)
    const onChatMessage = (message: ChatMessage) => setMessages((prev) => [...prev, message])
    const onCursorMove = (cursor: RemoteCursor) => setCursors((prev) => ({ ...prev, [cursor.id]: cursor }))

    const onSessionEnded = () => {
      setParticipants([])
      setCursors({})
      setControllerId(null)
    }

    socket.on("session-joined", onSessionJoined)
    socket.on("presence-state", onPresenceState)
    socket.on("controller-changed", onControllerChanged)
    socket.on("presence-join", onPresenceJoin)
    socket.on("presence-leave", onPresenceLeave)
    socket.on("presence-update", onPresenceUpdate)
    socket.on("chat-history", onChatHistory)
    socket.on("chat-message", onChatMessage)
    socket.on("cursor-move", onCursorMove)
    socket.on("session-ended", onSessionEnded)

    return () => {
      socket.off("session-joined", onSessionJoined)
      socket.off("presence-state", onPresenceState)
      socket.off("controller-changed", onControllerChanged)
      socket.off("presence-join", onPresenceJoin)
      socket.off("presence-leave", onPresenceLeave)
      socket.off("presence-update", onPresenceUpdate)
      socket.off("chat-history", onChatHistory)
      socket.off("chat-message", onChatMessage)
      socket.off("cursor-move", onCursorMove)
      socket.off("session-ended", onSessionEnded)
    }
  }, [])

  const sendMessage = useCallback(
    (text: string) => {
      const body = text.trim()
      if (!body) return
      socket.emit("chat-message", { sessionId: sessionCode, text: body })
    },
    [sessionCode]
  )

  const sendCursor = useCallback(
    (x: number, y: number) => {
      const now = Date.now()
      if (!socket.connected || now - lastCursorSent.current < CURSOR_INTERVAL_MS) return
      lastCursorSent.current = now
      socket.emit("cursor", { sessionId: sessionCode, x, y })
    },
    [sessionCode]
  )

  const setNickname = useCallback(
    (nickname: string) => {
      const clean = nickname.trim().slice(0, 24)
      if (!clean) return

      const next = { ...identity, nickname: clean }
      setIdentity(next)
      saveIdentity(next)
      socket.emit("nickname-change", { sessionId: sessionCode, nickname: clean })
    },
    [identity, sessionCode]
  )

  // Our own cursor is drawn by the browser, so it is filtered out of the remote list.
  const remoteCursors = useMemo(
    () => Object.values(cursors).filter((cursor) => cursor.id !== selfId),
    [cursors, selfId]
  )

  const value = useMemo<PresenceValue>(
    () => ({
      identity,
      selfId,
      readOnly,
      system,
      controllerId,
      isController: Boolean(selfId) && selfId === controllerId,
      participants,
      cursors: remoteCursors,
      messages,
      sendMessage,
      sendCursor,
      setNickname,
    }),
    [
      identity,
      selfId,
      readOnly,
      system,
      controllerId,
      participants,
      remoteCursors,
      messages,
      sendMessage,
      sendCursor,
      setNickname,
    ]
  )

  return <PresenceContext.Provider value={value}>{children}</PresenceContext.Provider>
}

export function useSessionPresence(): PresenceValue {
  const context = useContext(PresenceContext)
  if (!context) throw new Error("useSessionPresence must be used inside a SessionPresenceProvider")
  return context
}
