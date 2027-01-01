# termirror

Share your terminal in the browser. Run one command, send someone the link, and they watch your shell live — and can type into it if you let them.

```bash
npm i -g @rudresh-11/termirror
termirror
```

The agent prints a session code, an access key, and the viewer URL:

```
termirror v1.1.2  [interactive]
access key: kcbguaatytwj  share the full link below — the code alone will not get anyone in
● LIVE  901162  0 viewer(s)  00:00
powershell.exe  my-machine
────────────────────────────────────────────────────────────
Live at: https://terminal-share-2.onrender.com/session/901162#kcbguaatytwj
────────────────────────────────────────────────────────────
```

Share that whole link. Press `Ctrl+C` to end the session.

## Watch-only sharing

```bash
termirror --read-only
```

Viewers can watch and chat, but the relay rejects any attempt to type, resize, or stop the session — enforced on the server, not just hidden in the UI.

## Options

| Flag | What it does |
| --- | --- |
| `-r, --read-only` | Viewers may watch but not write |
| `-t, --tail` | Also mirror the terminal output locally |
| `--relay <url>` | Point at a different relay server |
| `--frontend <url>` | Override the viewer URL that gets printed |
| `--debug` | Verbose socket logging |
| `-V, --version` | Print the version |

Environment variables: `SITE_URL` (same as `--relay`), `FRONTEND_URL` (same as `--frontend`), and `SHELL` (which shell to spawn; Windows always uses `powershell.exe`).

## How access works

The 6-digit code is only a room name — small enough to guess — so each session also gets a 12-character access key, and a viewer needs both. The key travels in the URL fragment (`#…`), which browsers never send to the server. Anyone who opens the link with only the code is asked for the key.

If your shell exits, viewers can press Enter to start a new one. If your connection drops, the session waits 30 seconds for you to come back.

A session lives entirely in memory. It ends when you press `Ctrl+C`, when the controlling viewer stops it, or on its own once everyone has left and nobody comes back.

## Self-hosting

`termirror` talks to a relay server, which just routes traffic between your shell and the viewers — it never stores your session. To run your own:

```bash
termirror --relay https://your-relay.example.com
```

The printed viewer URL follows the relay automatically (a relay on `localhost` resolves to `http://localhost:3000`); use `--frontend` when your frontend lives on a different domain than the relay.

Your relay must be running a matching server build — versions from 1.1.0 onward send the access key and read-only flag at registration, which older relays ignore.

Source: https://github.com/Rudresh-11/terminal-share

## License

MIT
