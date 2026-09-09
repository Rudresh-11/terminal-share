"use client"

import { useEffect, useRef } from "react"

import { useSessionPresence } from "@/hooks/use-session-presence"

/**
 * Draws every other viewer's pointer over the terminal, and broadcasts this
 * viewer's own pointer while it is inside the same box.
 *
 * Positions travel as fractions of the box (0..1) rather than pixels, so a cursor
 * sitting on a particular line of output lands in roughly the same place for
 * someone whose window is a different size.
 */
export default function CursorLayer() {
  const { cursors, participants, sendCursor } = useSessionPresence()
  const layerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const layer = layerRef.current
    const host = layer?.parentElement
    if (!layer || !host) return

    // The layer itself is pointer-events:none, so the listener goes on the box it
    // covers — otherwise it would swallow clicks meant for the terminal.
    const handleMove = (event: MouseEvent) => {
      const rect = host.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) return

      sendCursor((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height)
    }

    host.addEventListener("mousemove", handleMove)
    return () => host.removeEventListener("mousemove", handleMove)
  }, [sendCursor])

  return (
    <div ref={layerRef} className="pointer-events-none absolute inset-0 z-40 overflow-hidden">
      {cursors.map((cursor) => {
        const participant = participants.find((p) => p.id === cursor.id)
        if (!participant) return null

        return (
          <div
            key={cursor.id}
            className="absolute"
            style={{
              // Percentages of the layer, so a resize moves cursors with the content.
              left: `${cursor.x * 100}%`,
              top: `${cursor.y * 100}%`,
              // Short interpolation between the ~25 frames a second we receive,
              // which is what makes a remote cursor glide instead of teleport.
              transition: "left 80ms linear, top 80ms linear",
            }}
          >
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none" className="drop-shadow-sm">
              <path
                d="M3 2.5 L14 8.2 L8.9 9.6 L6.7 14.4 Z"
                fill={participant.color}
                stroke="#0a0a0a"
                strokeWidth="1"
                strokeLinejoin="round"
              />
            </svg>
            <span
              className="absolute top-3.5 left-3 rounded-full px-2 py-0.5 text-[10px] font-medium whitespace-nowrap text-black"
              style={{ backgroundColor: participant.color }}
            >
              {participant.nickname}
            </span>
          </div>
        )
      })}
    </div>
  )
}
