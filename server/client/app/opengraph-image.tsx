import { ImageResponse } from "next/og"

import { SITE_TITLE } from "@/lib/site"

export const alt = SITE_TITLE
export const size = { width: 1200, height: 630 }
export const contentType = "image/png"

export default function Image() {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        background: "#0c0a09",
        color: "#fafaf9",
        padding: 72,
      }}
    >
      <div style={{ display: "flex", fontSize: 30, letterSpacing: 4 }}>
        TERMINAL<span style={{ color: "#22c55e" }}>.</span>SHARE
      </div>
      <div style={{ display: "flex", flexDirection: "column", fontSize: 92, lineHeight: 1.05, letterSpacing: -4 }}>
        <span>Your terminal,</span>
        <span>live in their browser.</span>
      </div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          border: "1px solid #44403c",
          background: "#1c1917",
          padding: "24px 32px",
          fontSize: 32,
        }}
      >
        <span style={{ color: "#22c55e", marginRight: 20 }}>$</span>
        npx @rudresh-11/termirror
      </div>
    </div>,
    size
  )
}
