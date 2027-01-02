# termirror

Share your terminal in the browser. Run one command, send someone the link, and they watch your shell live, and type into it if you let them.

```bash
npm i -g @rudresh-11/termirror
termirror
```

It prints two links:

```
termirror v1.2.0  [you choose who types]
● LIVE  901162  0 viewer(s)  00:00
powershell.exe  my-machine
────────────────────────────────────────────────────────────
Your host link  open it yourself and don't share it
https://terminal-share-2.onrender.com/session/901162#kcbguaatytwj.w7m2xkq9hd4p
Invite link  send this one to other people
https://terminal-share-2.onrender.com/session/901162#kcbguaatytwj
────────────────────────────────────────────────────────────
```

Open the host link in your own browser, and send the invite link to everyone else. Press `Ctrl+C` to end the session.

## Who can type

People who open the invite link enter a name and wait until you let them in. Then they can watch, chat and ask to type. With your host link open, you can:

- let people in, or turn on **Anyone with the link can enter** in the **People** tab
- let someone type, or take it back, from the **People** tab
- remove someone from the session
- let everyone type, turn off chat or cursors, or lock the session, from the **Settings** tab

The relay enforces all of this, so it holds even if someone tampers with the page. Anyone you let type is running commands as you.

```bash
termirror --allow-typing   # everyone you invite can come in and type straight away
termirror --read-only      # nobody can type, for demos and interviews
```

## Options

| Flag | What it does |
| --- | --- |
| `-r, --read-only` | Nobody can type |
| `--allow-typing` | Everyone with the invite link can type without asking |
| `--relay <url>` | Point at a different relay server |
| `--frontend <url>` | Override the viewer URL that gets printed |
| `--debug` | Verbose socket logging |
| `-V, --version` | Print the version |

Environment variables: `SITE_URL` (same as `--relay`), `FRONTEND_URL` (same as `--frontend`), and `SHELL` (which shell to spawn; Windows always uses `powershell.exe`).

## How access works

The 6-digit code is only a room name — small enough to guess — so each session also gets a 12-character access key, and a viewer needs both. The key travels in the URL fragment (`#…`), which browsers never send to the server. Anyone who opens the link with only the code is asked for the key. Your host link carries a second key, which is what gives you the controls. The page takes it out of the address bar, so copying the address gives you the invite link.

If your shell exits, anyone who can type can press Enter to start a new one. If your connection drops, the session waits 30 seconds for you to come back.

A session lives entirely in memory. It ends when you press `Ctrl+C`, when you press Stop Session in the browser, or on its own once everyone has left and nobody comes back.

## Self-hosting

`termirror` talks to a relay server, which just routes traffic between your shell and the viewers — it never stores your session. To run your own:

```bash
termirror --relay https://your-relay.example.com
```

The printed viewer URL follows the relay automatically (a relay on `localhost` resolves to `http://localhost:3000`); use `--frontend` when your frontend lives on a different domain than the relay.

Your relay must be running a matching server build — older relays ignore the host link and let everyone type.

Source: https://github.com/Rudresh-11/terminal-share

## License

MIT
