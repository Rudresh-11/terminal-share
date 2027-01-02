# Terminal Share

Share your terminal in the browser. Run one command, send someone the link, and they see your shell live. You choose who else can type.

```bash
npx @rudresh-11/termirror
```

It prints two links. Open the **host link** yourself and keep it private. Send the **invite link** to everyone else. Try the hosted site at [terminal-share-2.onrender.com](https://terminal-share-2.onrender.com). It sleeps when nobody is using it, so the first connection can take a few seconds.

**Anyone you allow to type can run commands on your machine.** People with the invite link wait until you let them in, and can only watch until you let them type, but your host link gives full control, so never share it.

## What you get

- Live output for everyone in the session, with the last 64 KB replayed to late joiners
- A waiting room: you let people in, or switch on "Anyone with the link can enter"
- Host controls, enforced by the relay: choose who can type, answer requests, remove people, turn off chat or cursors, and lock the session
- See who is typing, and where everyone is pointing. Cursors can be hidden
- Chat and nicknames. Start a message with `!` to share a command with Execute and Copy buttons
- `--read-only` sharing, where nobody can type, and `--allow-typing`, where everyone can
- An AI sidebar that writes commands for the host's shell, using your own OpenAI, Anthropic or Google key, or Ollama. Nothing runs until someone presses Execute
- Sessions that survive a dropped connection: viewers rejoin on their own, and the host has 30 seconds to come back

See the [agent's README](agent/README.md) for every command-line option.

## How it works

| Part | Folder | What it does |
| --- | --- | --- |
| Agent | `agent` | Runs your shell and connects it to the relay. Published on npm |
| Relay | `server/backend` | Passes messages between the agent and the viewers. Keeps sessions in memory only |
| Website | `server/client` | The landing page, the terminal viewer and the sidebar (Next.js) |

Traffic is encrypted to and from the relay when it is served over HTTPS, but not end to end: whoever runs the relay could read it. Run your own for sensitive work.

## Run it locally

You need Node.js 20.9 or newer.

```bash
# 1. Relay, on port 3001
cd server/backend && npm install && npm start

# 2. Website, on port 3000
cd server/client && npm install && npm run dev

# 3. Agent
cd agent && npm install && node agent.js --relay http://localhost:3001
```

Or run the relay and website with Docker: `cd server && docker compose up --build`.

## Tests

The tests start the real relay, agent and website, and need Node.js 22. The browser tests also need Google Chrome.

```bash
# Install once in server/backend, server/client, agent and tests
cd tests && npm install

npm test               # relay and agent

# Browser tests need the website built against the test relay's address
cd ../server/client && NEXT_PUBLIC_SOCKET_URL=http://localhost:3901 npm run build
cd ../../tests && npm run test:browser
```

They run on GitHub for every push to `main` and every pull request.

## Host it yourself

Deploy `server/backend` and `server/client` as two Node.js services, then point the agent at them:

```bash
termirror --relay https://relay.example.com --frontend https://share.example.com
```

The relay keeps sessions in memory, so run a single instance of it. With Docker, set `RELAY_URL` and `SITE_URL` to your public addresses before building.

| Variable | Where | Default | What it does |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SOCKET_URL` | Website, at build time | `http://localhost:3001` | The relay's address |
| `NEXT_PUBLIC_SITE_URL` | Website, at build time | The hosted site | The website's own address, for share previews |
| `PORT` | Relay | `3001` | Port to listen on |
| `EMPTY_SESSION_TIMEOUT_MS` | Relay | `60000` | How long a session lasts after the last viewer leaves |
| `HOST_GRACE_MS` | Relay | `30000` | How long a session waits for a host that lost connection |
| `MAX_SESSIONS` | Relay | `2000` | Most sessions at once |
| `MAX_VIEWERS_PER_SESSION` | Relay | `50` | Most viewers in one session |
| `ADMIN_TOKEN` | Relay | Unset | Turns on `GET /sessions`, sent as `x-admin-token`. It lists live session codes |

## License

[MIT](LICENSE)
