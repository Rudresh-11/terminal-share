const isDev = process.env.NODE_ENV === "development"

// The relay is often on another origin, and over plain ws:// when self-hosted on a LAN.
const relay = (process.env.NEXT_PUBLIC_SOCKET_URL || "http://localhost:3001").replace(/\/+$/, "")
const relayOrigins = `${relay} ${relay.replace(/^http/, "ws")}`

const contentSecurityPolicy = [
  "default-src 'self'",
  // Pages are prerendered, so Next's inline scripts cannot carry a per-request nonce.
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  // https: because an Ollama tunnel can be at any address the viewer enters.
  `connect-src 'self' https: ${relayOrigins}${isDev ? " ws: http://localhost:*" : ""}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ")

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Only the Docker image needs this, and `next start` does not support it.
  output: process.env.BUILD_STANDALONE ? "standalone" : undefined,
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: contentSecurityPolicy },
          // Framed inside another page, a live terminal could be clicked or typed into unknowingly.
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "Strict-Transport-Security", value: "max-age=31536000" },
        ],
      },
    ]
  },
}

export default nextConfig
