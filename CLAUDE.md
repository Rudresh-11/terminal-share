# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview
Termirror (terminal-share) is a minimal collaborative terminal sharing application: a CLI agent mirrors a local shell to a relay server, and browser viewers watch and type into it live. An optional AI panel turns natural language into shell commands that are injected into the same session.

### Three tiers
- **Agent (`/agent`)** — Node.js CLI published as `@rudresh-11/termirror` (bin: `termirror`). CommonJS, no build step. `agent.js` just calls `src/index.js#main`. Modules: `cli.js` (commander flags), `config.js` (relay URL, shell, 6-digit `sessionId` from nanoid), `state.js` (single mutable singleton shared by all modules), `terminal.js` (ANSI dashboard drawn at fixed cursor rows), `pty.js` (node-pty spawn + data pump), `socket.js` (all relay event wiring).
- **Backend (`/server/backend`)** — Express 5 + Socket.io relay (`server.js`, ~150 lines). Holds no terminal state; only an in-memory `activeSessions` Map of `sessionId → { agentSocketId, createdAt, viewers }`. HTTP surface is just `/`, `/health`, `/sessions`. CORS and Socket.io origin are both wide open (`*`).
- **Frontend (`/server/client`)** — Next.js 16 App Router (React 19, Tailwind v4, shadcn/ui). Two routes: `/` (landing + 6-digit join form) and `/session/[code]` (xterm terminal + AI sidebar).

### Relay protocol
All state lives in the agent process; the backend only routes by Socket.io room (the room name *is* the 6-digit code).

| Event | Direction | Notes |
| --- | --- | --- |
| `register-session` | agent → server | Payload is the bare code; rejected unless it matches `/^\d{6}$/`. Marks the socket `role: "agent"`. |
| `join-session` | viewer → server | Server replies `session-joined` with `{ status: "success" \| "error" }`; an unknown code triggers the Invalid Session overlay on the client. |
| `user-connected` / `viewer-disconnected` / `viewer-count` | server → room | `user-connected` is emitted *before* the viewer counter is incremented, so the agent renders `count + 1`. |
| `terminal-data` | agent → server | Re-emitted to the room as `terminal-output` (raw PTY bytes). |
| `terminal-input` | viewer → server → agent | `{ sessionId, data }` in; the agent receives just `data`. |
| `resize` | either direction | `{ sessionId, cols, rows }`. |
| `stop-session` | viewer → server | Server emits `force-stop` to the agent socket only. |
| `agent-disconnected` / socket `disconnect` | agent → server | Deletes the session and emits `session-ended` to viewers. |

Behaviors that are easy to miss and that shape most debugging:
- **The PTY is not spawned until the first viewer joins** — `socket.js` calls `pty.spawnShell()` from its `user-connected` handler. An agent with no viewers has no shell and produces no output.
- **Remote stop is polled, not direct.** `force-stop` only sets `state.remoteStopRequested`; `index.js` polls that flag every 500 ms and then runs `shutdown()`. This indirection exists because `socket.js` cannot require `index.js` without a cycle.
- Sessions are purely in-memory and un-persisted: if the agent's socket drops, the session is deleted and viewers are routed home.

### AI assistant (frontend only)
- `lib/ai-service.ts` builds one shared system prompt and dispatches per provider. Supported providers are `openai`, `claude`, `gemini`, and `local` (Ollama). **Only `claude` is proxied server-side** (`app/api/claude/route.ts`, needed for CORS and the `x-api-key` header); OpenAI, Gemini, and Ollama are called directly from the browser with the user's key.
- The model must return JSON `{ "response": ..., "command": ... }` as plain text; `ai-prompt.tsx` `JSON.parse`s it and falls back to displaying the raw text with an empty command. Ollama requests set `format: "json"` to make that reliable.
- **Mock mode:** any key starting with `test-` short-circuits the network call, so the UI can be exercised without credentials.
- `lib/ai-models.ts` returns hardcoded model lists for the hosted providers (their list endpoints are commented out); `local` models are fetched live from `<tunnel>/api/tags`.
- `hooks/use-ai-config.ts` persists `{ provider, models, keys }` to `localStorage["ai-config"]` and syncs across components via a custom `ai-config-updated` window event rather than React context. Model choice is keyed per provider so switching providers never sends a foreign model id. For `local`, `keys.local` holds a Cloudflare Tunnel base URL, not an API key.
- Generated commands go back over the ordinary `terminal-input` channel — "Execute" appends `\n`, "Paste in Terminal" does not. There is no separate AI transport, and nothing validates a command before it runs.

## Development Commands

Agent (`/agent`):
- `npm start` — run against the default relay
- `npm run dev` — `--debug --tail` (verbose socket logging plus a local mirror of PTY output)
- Flags: `--relay <url>` overrides the relay, `--tail` mirrors output locally, `--debug` logs every socket event.

Backend (`/server/backend`): `npm start` (port 3001, or `PORT`).

Frontend (`/server/client`): `npm run dev` (Turbopack), `npm run build`, `npm start`, `npm run lint`, `npm run typecheck`, `npm run format`.

None of the three packages has a test framework — do not invent test commands; verify changes by running the stack.

### Running the whole stack locally
1. `cd server/backend && npm start`
2. `cd server/client && npm run dev`, with `NEXT_PUBLIC_SOCKET_URL=http://localhost:3001` in `.env.local`
3. `cd agent && node agent.js --relay http://localhost:3001` (or set `SITE_URL`)
4. The agent prints a **hardcoded production** viewer URL (`config.frontendUrl`), so for local work open `http://localhost:3000/session/<code>` yourself using the printed 6-digit code.

### Environment
- Agent: `SITE_URL` (relay URL, overridden by `--relay`; defaults to the hosted Render backend) and `SHELL` (ignored on Windows, which always spawns `powershell.exe`). `.env` is loaded from the process CWD.
- Client: `NEXT_PUBLIC_SOCKET_URL` (defaults to `http://localhost:3001`). AI keys are supplied by the user at runtime and never read from env.
- The client socket is a module-level singleton in `lib/socket.ts` with `autoConnect: false` and `transports: ["websocket"]` only — there is no polling fallback, so a host that cannot upgrade to WebSocket fails outright.

### Deployment
Two overlapping configurations exist; check which one the target Vercel project actually uses before editing.
- `server/vercel.json` declares a **Vercel Services** setup (`client/` and `backend/` as services in one project, with `/api/*` rewritten to the backend).
- `server/backend/vercel.json` and `server/client/vercel.json` are the **separate-project** setup (each directory set as its own project Root Directory). The backend exports its `http.Server` from `api/index.js`; `server.js` skips `.listen()` when `process.env.VERCEL` is set, and the catch-all rewrite to `/api/index` plus Fluid Compute is what makes the WebSocket upgrade and long-lived connections work.
- Either way `activeSessions` is per function instance, and Vercel does not guarantee instance affinity across reconnects or scaling, so session/viewer state can fragment under concurrent load or a redeploy. Accepted tradeoff; an external store (e.g. Redis) is the fix if it becomes a problem.
- `docker-compose up` from `/server` runs both services. Note that the client `Dockerfile` copies `.next/standalone` while `next.config.mjs` does not set `output: "standalone"` — that image needs the config change before it will build.

## Code Style
- Frontend: no semicolons, double quotes, 120-column Prettier with `prettier-plugin-tailwindcss`; run `npm run format` after touching `.tsx`. shadcn components live in `components/ui` (style `radix-maia`, base color `taupe`, Tabler icon library) — add them through the shadcn CLI rather than by hand.
- `xterm` and `@xterm/addon-fit` must be imported dynamically inside `useEffect` (see `terminal-view.tsx`); they touch `window` and break SSR otherwise.
- Agent code is CommonJS and mutates the shared `state.js` singleton instead of threading state through arguments — keep that pattern when adding modules.
