// server/client/hooks/use-session-presence.tsx
"use client"

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"

import { toast } from "sonner"

import { socket } from "@/lib/socket"
import { loadPreferences, savePreferences, type Preferences } from "@/lib/preferences"
import { loadIdentity, saveIdentity, type Identity } from "@/lib/identity"

export type Participant = {
  id: string
  nickname: string
  color: string
  host?: boolean
  /** Allowed to type by the host, one by one. Use mayType to know whether they can. */
  write?: boolean
  asking?: boolean
}

/** Somebody in the waiting room. Only the host is told about them. */
export type Visitor = { id: string; nickname: string; color: string }

/** What the host allows everybody. */
export type Policy = { open: boolean; write: boolean; chat: boolean; cursors: boolean; locked: boolean }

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
  /** The viewer whose window sets the terminal's size. */
  controllerId: string | null
  /** The session has a host in charge. False for agents from before 1.2.0, where everyone may type. */
  managed: boolean
  isHost: boolean
  canStop: boolean
  canType: boolean
  mayType: (participant: Participant) => boolean
  policy: Policy
  self: Participant | null
  typingIds: string[]
  waiting: Visitor[]
  hostAction: (action: string, details?: { id?: string; name?: string; value?: boolean }) => void
  askToType: (asking: boolean) => void
  preferences: Preferences
  setPreference: (name: keyof Preferences, value: boolean) => void
  participants: Participant[]
  cursors: RemoteCursor[]
  messages: ChatMessage[]
  sendMessage: (text: string) => void
  sendCursor: (x: number, y: number) => void
  hideCursor: () => void
  setNickname: (nickname: string) => void
}

const PresenceContext = createContext<PresenceValue | null>(null)

// One cursor frame every ~40ms is smooth to the eye and keeps a fast mouse from
// flooding the relay with hundreds of events per second.
const CURSOR_INTERVAL_MS = 40

// The relay repeats itself every 700 ms while somebody types, so this rides over a gap.
const TYPING_LINGER_MS = 1800

// Before the relay has said otherwise, and for relays that never do.
const OPEN_POLICY: Policy = { open: true, write: true, chat: true, cursors: true, locked: false }

const EMPTY_TYPING: string[] = []
const NOBODY: Visitor[] = []

export function SessionPresenceProvider({ sessionCode, children }: { sessionCode: string; children: React.ReactNode }) {
  const [identity, setIdentity] = useState<Identity>(loadIdentity)
  const [selfId, setSelfId] = useState<string | null>(null)
  const [participants, setParticipants] = useState<Participant[]>([])
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [cursors, setCursors] = useState<Record<string, RemoteCursor>>({})
  const [readOnly, setReadOnly] = useState(false)
  const [system, setSystem] = useState<HostSystem | null>(null)
  const [controllerId, setControllerId] = useState<string | null>(null)
  const [managed, setManaged] = useState(false)
  const [policy, setPolicy] = useState<Policy>(OPEN_POLICY)
  const [typingIds, setTypingIds] = useState<string[]>(EMPTY_TYPING)
  const [waiting, setWaiting] = useState<Visitor[]>(NOBODY)
  const [preferences, setPreferences] = useState<Preferences>(loadPreferences)
  const lastCursorSent = useRef(0)
  const preferencesRef = useRef(preferences)
  useEffect(() => {
    preferencesRef.current = preferences
  }, [preferences])

  const hostAction = useCallback<PresenceValue["hostAction"]>(
    (action, details) => {
      if (!socket.connected) {
        toast.error("Not connected right now. Try again once the session reconnects")
        return
      }
      socket.emit("host-action", { sessionId: sessionCode, action, ...details })
    },
    [sessionCode]
  )

  useEffect(() => {
    // Kept beside the state because a toast needs the name of somebody who just changed.
    const known = new Map<string, Participant>()
    const typingTimers = new Map<string, ReturnType<typeof setTimeout>>()

    const stopTyping = (id: string) => {
      clearTimeout(typingTimers.get(id))
      typingTimers.delete(id)
      setTypingIds((prev) => (prev.includes(id) ? prev.filter((other) => other !== id) : prev))
    }

    const onTyping = ({ id }: { id: string }) => {
      if (!known.has(id)) return
      clearTimeout(typingTimers.get(id))
      typingTimers.set(
        id,
        setTimeout(() => stopTyping(id), TYPING_LINGER_MS)
      )
      setTypingIds((prev) => (prev.includes(id) ? prev : [...prev, id]))
    }

    const announceRequest = (person: Participant) => {
      const id = `asking-${person.id}`
      if (!person.asking || !known.get(socket.id ?? "")?.host) {
        toast.dismiss(id)
        return
      }
      toast(`${person.nickname} wants to type`, {
        id,
        duration: Infinity,
        action: { label: "Let them type", onClick: () => hostAction("write", { id: person.id, value: true }) },
        cancel: { label: "Not now", onClick: () => hostAction("write", { id: person.id, value: false }) },
      })
    }

    let waitingIds: string[] = []
    const onWaitingList = ({ waiting: list }: { waiting: Visitor[] }) => {
      const ids = list.map((visitor) => visitor.id)
      waitingIds.filter((id) => !ids.includes(id)).forEach((id) => toast.dismiss(`waiting-${id}`))
      list
        .filter((visitor) => !waitingIds.includes(visitor.id))
        .forEach((visitor) =>
          toast(`${visitor.nickname} wants to join`, {
            id: `waiting-${visitor.id}`,
            duration: Infinity,
            action: { label: "Let in", onClick: () => hostAction("admit", { id: visitor.id, value: true }) },
            cancel: { label: "Decline", onClick: () => hostAction("admit", { id: visitor.id, value: false }) },
          })
        )
      waitingIds = ids
      setWaiting(list)
    }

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
      managed: hasHost,
      policy: rules,
    }: {
      participants: Participant[]
      you: string
      controller: string | null
      managed?: boolean
      policy?: Policy
    }) => {
      known.clear()
      list.forEach((person) => known.set(person.id, person))
      list.forEach(announceRequest)
      setManaged(Boolean(hasHost))
      setPolicy(rules ?? OPEN_POLICY)
      setTypingIds(EMPTY_TYPING)
      // The relay sends the host a fresh list straight after this.
      onWaitingList({ waiting: NOBODY })
      setParticipants(list)
      // After a reconnect this is a fresh list, and ids in the old cursors are stale.
      setCursors({})
      setSelfId(you)
      setControllerId(controller ?? null)
    }

    const onControllerChanged = ({ id }: { id: string | null }) => setControllerId(id)

    const onPresenceJoin = ({ participant }: { participant: Participant }) => {
      known.set(participant.id, participant)
      if (preferencesRef.current.announcePeople) toast.info(`${participant.nickname} joined`)
      setParticipants((prev) => [...prev.filter((p) => p.id !== participant.id), participant])
    }

    const onCursorHide = ({ id }: { id: string }) => {
      setCursors((prev) => {
        if (!prev[id]) return prev
        const next = { ...prev }
        delete next[id]
        return next
      })
    }

    const onPresenceLeave = ({ id }: { id: string }) => {
      const name = known.get(id)?.nickname
      known.delete(id)
      toast.dismiss(`asking-${id}`)
      if (name && preferencesRef.current.announcePeople) toast.info(`${name} left`)
      stopTyping(id)
      onCursorHide({ id })
      setParticipants((prev) => prev.filter((p) => p.id !== id))
    }

    const onPresenceUpdate = (changes: Participant) => {
      const { id, nickname } = changes
      const person = { ...known.get(id), ...changes }
      const wasAsking = known.get(id)?.asking
      known.set(id, person)
      if (person.asking || wasAsking) announceRequest(person)
      setParticipants((prev) => prev.map((p) => (p.id === id ? person : p)))
      setMessages((prev) => prev.map((m) => (m.from === id ? { ...m, nickname } : m)))
    }

    const onPolicy = (rules: Policy) => {
      setPolicy(rules)
      if (!rules.cursors) setCursors({})
    }

    const onChatHistory = ({ messages: list }: { messages: ChatMessage[] }) => setMessages(list)
    const onChatMessage = (message: ChatMessage) => setMessages((prev) => [...prev, message])
    const onCursorMove = (cursor: RemoteCursor) => setCursors((prev) => ({ ...prev, [cursor.id]: cursor }))

    const onSessionEnded = () => {
      known.forEach((_, id) => toast.dismiss(`asking-${id}`))
      known.clear()
      setTypingIds(EMPTY_TYPING)
      onWaitingList({ waiting: NOBODY })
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
    socket.on("cursor-hide", onCursorHide)
    socket.on("typing", onTyping)
    socket.on("policy", onPolicy)
    socket.on("waiting-list", onWaitingList)
    socket.on("removed", onSessionEnded)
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
      socket.off("cursor-hide", onCursorHide)
      socket.off("typing", onTyping)
      socket.off("policy", onPolicy)
      socket.off("waiting-list", onWaitingList)
      socket.off("removed", onSessionEnded)
      socket.off("session-ended", onSessionEnded)
      typingTimers.forEach((timer) => clearTimeout(timer))
      known.forEach((_, id) => toast.dismiss(`asking-${id}`))
      waitingIds.forEach((id) => toast.dismiss(`waiting-${id}`))
    }
  }, [hostAction])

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
      if (!preferencesRef.current.shareCursor) return
      if (!socket.connected || now - lastCursorSent.current < CURSOR_INTERVAL_MS) return
      lastCursorSent.current = now
      socket.emit("cursor", { sessionId: sessionCode, x, y })
    },
    [sessionCode]
  )

  const hideCursor = useCallback(() => {
    if (socket.connected) socket.emit("cursor", { sessionId: sessionCode, hidden: true })
  }, [sessionCode])

  const setPreference = useCallback<PresenceValue["setPreference"]>(
    (name, value) => {
      const next = { ...preferencesRef.current, [name]: value }
      preferencesRef.current = next
      setPreferences(next)
      savePreferences(next)
      if (name === "shareCursor" && !value) hideCursor()
    },
    [hideCursor]
  )

  const askToType = useCallback(
    (asking: boolean) => {
      if (socket.connected) socket.emit("request-write", { sessionId: sessionCode, asking })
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
    () => (preferences.showCursors ? Object.values(cursors).filter((cursor) => cursor.id !== selfId) : []),
    [cursors, selfId, preferences.showCursors]
  )

  const self = useMemo(() => participants.find((p) => p.id === selfId) ?? null, [participants, selfId])
  const mayType = useCallback(
    (person: Participant) => !readOnly && (!managed || policy.write || Boolean(person.host || person.write)),
    [readOnly, managed, policy.write]
  )
  const isHost = Boolean(self?.host)
  const isController = Boolean(selfId) && selfId === controllerId

  const value = useMemo<PresenceValue>(
    () => ({
      identity,
      selfId,
      readOnly,
      system,
      controllerId,
      managed,
      isHost,
      canStop: managed ? isHost : isController && !readOnly,
      canType: self !== null && mayType(self),
      mayType,
      policy,
      self,
      typingIds,
      waiting,
      hostAction,
      askToType,
      preferences,
      setPreference,
      participants,
      cursors: remoteCursors,
      messages,
      sendMessage,
      sendCursor,
      hideCursor,
      setNickname,
    }),
    [
      identity,
      selfId,
      readOnly,
      system,
      controllerId,
      managed,
      isHost,
      isController,
      mayType,
      policy,
      self,
      typingIds,
      waiting,
      hostAction,
      askToType,
      preferences,
      setPreference,
      participants,
      remoteCursors,
      messages,
      sendMessage,
      sendCursor,
      hideCursor,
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
