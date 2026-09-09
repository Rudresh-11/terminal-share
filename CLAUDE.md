# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview
Termirror (terminal-share) is a minimal collaborative terminal sharing application: a CLI agent mirrors a local shell to a relay server, and browser viewers watch and type into it live. An optional AI panel turns natural language into shell commands that are injected into the same session.

### Three tiers
- **Agent (`/agent`)** — Node.js CLI published as `@rudresh-11/termirror` (bin: `termirror`). CommonJS, no build step. `agent.js` just calls `src/index.js#main`. Modules: `cli.js` (commander flags), `config.js` (relay URL, shell, 6-digit `sessionId` from nanoid), `state.js` (single mutable singleton shared by all modules), `terminal.js` (ANSI dashboard drawn at fixed cursor rows), `pty.js` (node-pty spawn + data pump), `socket.js` (all relay event wiring).
- **Backend (`/server/backend`)** — Express 5 + Socket.io relay (`server.js`, ~150 lines). Holds no terminal state; only an in-memory `activeSessions` Map of `sessionId → { agentSocketId, createdAt, viewers }`. HTTP surface is just `/`, `/health`, `/sessions`. CORS and Socket.io origin are both wide open (`*`).
- **Frontend (`/server/client`)** — Next.js 16 App Router (React 19, Tailwind v4, shadcn/ui). Two routes: `/` (landing + 6-digit join form) and `/session/[code]` (xterm terminal + AI sidebar).

### Relay protocol
Terminal state lives in the agent; the relay routes by Socket.io room (the room name *is* the 6-digit code) and holds only bounded scrollback, chat, and presence per session.

**Authorization model:** the 6-digit code is just a room name — small enough to enumerate — so the agent also generates a 12-character **access key** (`config.sessionKey`) and registers it with the relay. A viewer must present that key to join, and afterwards *room membership is the authorization check*: `terminal-input`, `resize`, `cursor`, `chat-message`, `nickname-change`, and `stop-session` are all dropped unless `socket.sessionId` matches, so knowing a code is not enough to type into a session. Sessions registered without a key (agents older than this change) stay open to anyone with the code, exactly as before.

**Session control:** the viewer who has been watching longest holds control, and only that viewer may `stop-session`. `session.participants` is a Map, so its insertion order *is* join order — the first key is the earliest viewer still present, deleting anyone leaves the queue intact, and a later joiner goes to the back and inherits control only if everyone ahead of them leaves. The relay announces the holder via `presence-state.controller` on join and `controller-changed` on every handover; the client hides the Stop Session button for everyone else and toasts the viewer who inherits it.

**Idle teardown:** when the last viewer leaves, the relay starts a timer (`EMPTY_SESSION_TIMEOUT_MS`, default 60 s) and then `force-stop`s the agent, emits `session-ended`, and deletes the session. It is a grace period rather than an instant reap because **a viewer refreshing the page drops the count to zero for about a second**, and that must not kill the host's session — joining cancels the timer. The timer only starts when a session that *had* viewers loses its last one, so a session waiting for its first viewer is never reaped, and it is cancelled whenever the session is deleted for another reason.

**Read-only sessions:** `termirror --read-only` registers the session with `readOnly: true`, and the relay then drops `terminal-input`, `resize`, and `stop-session` from every non-agent socket (`isWriteBlocked`). Chat, cursors, and scrollback still flow, because none of those write to the host's shell. The flag is enforced server-side on purpose — the client also disables the AI Execute/Paste buttons, hides Stop Session, and sets xterm's `disableStdin`, but hiding UI alone would leave the events reachable from a devtools console.

| Event | Direction | Notes |
| --- | --- | --- |
| `register-session` | agent → server | `{ sessionId, token, readOnly }` (a bare string is still accepted). Rejected unless the code matches `/^\d{6}$/`. Re-registering a live code requires the matching key, and the reconnecting agent keeps its viewers and scrollback; a mismatch gets `register-rejected`. Replies `session-registered`. |
| `join-session` | viewer → server | `{ sessionId, token, identity }`. Replies `session-joined` with `{ status, reason, readOnly }` — `not_found` shows the Invalid Session overlay, `key_required` shows the access-key prompt. |
| `terminal-history` | server → joining viewer | Up to 64 KB of buffered output, replayed once on join. The client calls `term.reset()` first so a re-join repaints rather than appends. |
| `user-connected` / `viewer-disconnected` / `viewer-count` | server → room | `user-connected` now carries the count *after* the increment (the agent's old `count + 1` compensation is gone). |
| `terminal-data` | agent → server | Buffered into the session's scrollback, then re-emitted to the room as `terminal-output`. Only the registered agent socket may send it. |
| `terminal-input` | viewer → server → agent | `{ sessionId, data }` in; the agent receives just `data`. |
| `resize` | either direction | `{ sessionId, cols, rows }`. |
| `stop-session` | viewer → server | Server emits `force-stop` to the agent socket only, and only when the sender is the session's controller (and the session is not read-only). |
| `controller-changed` | server → room | `{ id }` — the viewer who now controls the session, or `null` when nobody is left. |
| `agent-disconnected` / socket `disconnect` | agent → server | Deletes the session and emits `session-ended` to viewers. |

### Presence, cursors, and chat
Collaboration state is per session and dies with it — nothing is persisted server-side.

- **Identity** (`lib/identity.ts`) is per browser: a random `adjective-noun` nickname plus a color from a fixed legible palette, persisted in `localStorage["termirror-identity"]` so a returning viewer keeps the name others know them by. Every storage access is try/catch-guarded (private windows throw).
- **The relay assigns participant ids from `socket.id`**, never from the client payload, so nobody can claim another viewer's identity. Nicknames and chat text are sanitized server-side (control characters stripped, length capped) because they render in every other viewer's browser.
- `presence-state` (to the joiner, with `you`), `presence-join`, `presence-leave`, `presence-update` (rename) keep the participant list in sync.
- `cursor` → `cursor-move` streams pointer positions as **fractions of the terminal box (0..1)**, not pixels, so a cursor lands in the same place on a differently-sized window. Emitted at most every 40 ms client-side and sent `volatile` server-side, so a dropped frame is simply replaced by the next one.
- `chat-message` is echoed back to the sender too, so everyone renders the same server-stamped copy; `chat-history` replays the last 100 messages on join.
- `hooks/use-session-presence.tsx` is the single provider for all of this, mounted in `session-shell.tsx` above both the terminal (`cursor-layer.tsx`) and the sidebar (`session-chat.tsx`).

The AI sidebar (which now also hosts chat) is mounted only while the session status is `"connected"` — `session-shell.tsx` owns that status because the overlays inside `TerminalView` cover only the terminal column, and a sidebar offering to run commands against a session that does not exist is worse than no sidebar.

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
- Flags: `--relay <url>` overrides the relay, `--frontend <url>` overrides the printed viewer URL, `-r, --read-only` shares a watch-only session, `--tail` mirrors output locally, `--debug` logs every socket event.

Backend (`/server/backend`): `npm start` (port 3001, or `PORT`).

Frontend (`/server/client`): `npm run dev` (Turbopack), `npm run build`, `npm start`, `npm run lint`, `npm run typecheck`, `npm run format`.

None of the three packages has a test framework — do not invent test commands; verify changes by running the stack.

### Running the whole stack locally
1. `cd server/backend && npm start`
2. `cd server/client && npm run dev`, with `NEXT_PUBLIC_SOCKET_URL=http://localhost:3001` in `.env.local`
3. `cd agent && node agent.js --relay http://localhost:3001` (or set `SITE_URL`)
4. Open the "Live at" URL the agent prints — it now follows the relay (`config.resolveFrontendUrl`): a relay on this machine resolves to `http://localhost:3000`, any other custom relay to that relay's own origin, and only an unchanged relay keeps the hosted default. `--frontend <url>` / `FRONTEND_URL` overrides it outright, which is what a split deployment (frontend and backend on different domains) needs. The landing-page join box also accepts `123456#key` or a pasted full link.

### Environment
- Agent: `SITE_URL` (relay URL, overridden by `--relay`; defaults to the hosted Render backend), `FRONTEND_URL` (viewer URL, overridden by `--frontend`; otherwise derived from the relay), and `SHELL` (ignored on Windows, which always spawns `powershell.exe`). `.env` is loaded from the process CWD.
- Backend: `ADMIN_TOKEN` gates `GET /sessions`, which lists live session codes. Without it that route 404s — leave it unset unless you need the listing, and send it as `x-admin-token`. `EMPTY_SESSION_TIMEOUT_MS` (default 60000) is how long a session survives with no viewers; set it low (e.g. 2000) when testing the idle teardown.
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
