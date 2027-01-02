import { spawn } from "node:child_process"
import net from "node:net"
import path from "node:path"
import { io } from "socket.io-client"

export const ROOT = path.resolve(import.meta.dirname, "..")
const isWindows = process.platform === "win32"

/** Polls until check() is truthy and returns its value. Tests wait on events, never on fixed sleeps. */
export async function until(check, what, ms = 15000) {
  const deadline = Date.now() + ms
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`)
    await pause(25)
  }
}

/** Only for showing that something does NOT happen, which cannot be waited for. */
export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export function freePort() {
  return new Promise((resolve) => {
    const server = net.createServer().listen(0, () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

export function run(t, args, options) {
  const child = spawn(process.execPath, args, options)
  child.output = ""
  child.stdout.on("data", (data) => (child.output += data))
  child.stderr.on("data", (data) => (child.output += data))
  t.after(async () => {
    if (child.exitCode !== null || child.signalCode !== null) return
    const closed = new Promise((resolve) => child.once("close", resolve))
    child.kill("SIGKILL")
    await closed
  })
  return child
}

export async function startRelay(t, env = {}, port = undefined) {
  port ??= await freePort()
  const child = run(t, ["server.js"], {
    cwd: path.join(ROOT, "server/backend"),
    env: { ...process.env, ADMIN_TOKEN: "", ...env, PORT: String(port) },
  })
  const url = `http://localhost:${port}`
  await until(() => fetch(`${url}/health`).catch(() => null), "the relay to start")
  return { child, port, url }
}

/** Starts the real agent, which opens a real shell, and waits for its link. */
export async function startAgent(t, relayUrl, args = []) {
  const child = run(t, ["agent.js", "--relay", relayUrl, ...args], {
    cwd: path.join(ROOT, "agent"),
    env: { ...process.env, FRONTEND_URL: "" },
  })
  const [, link, invite, code, key, hostKey] = await until(
    () => child.output.includes("LIVE") && child.output.match(/((https?:\S+\/session\/(\d{6})#(\w+))\.(\w+))/),
    "the agent to connect"
  )
  return { child, link, invite, code, key, hostKey }
}

/** A raw socket that records everything it is sent. */
export async function connect(t, url, options = {}) {
  const socket = io(url, { transports: ["websocket"], forceNew: true, reconnection: false, ...options })
  socket.log = []
  socket.onAny((event, data) => socket.log.push({ event, data }))
  socket.all = (event) => socket.log.filter((entry) => entry.event === event).map((entry) => entry.data)
  socket.last = (event) => socket.all(event).at(-1)
  socket.output = () => [...socket.all("terminal-history"), ...socket.all("terminal-output")].join("")
  t.after(() => socket.disconnect())
  await until(() => socket.connected, "a socket to connect")
  return socket
}

export async function join(socket, sessionId, token, { nickname = "tester", id, hostKey, knock } = {}) {
  const before = socket.all("session-joined").length
  socket.emit("join-session", { sessionId, token, hostKey, knock, identity: { id, nickname, color: "#22c55e" } })
  return until(() => socket.all("session-joined")[before], "a reply to join-session")
}

/** A bare socket registered as a host, for tests that need no shell. */
export async function startHost(t, url, options = {}) {
  const host = await connect(t, url)
  const session = { sessionId: "123456", token: "the-access-key", hostSecret: "the-host-secret", ...options }
  host.emit("register-session", session)
  await until(() => host.last("session-registered"), "the host to register")
  return host
}

/** Everything a socket sent before this has been handled once the relay answers it. */
export async function settle(socket) {
  const before = socket.all("session-joined").length
  socket.emit("join-session", { sessionId: "000000" })
  await until(() => socket.all("session-joined")[before], "the relay to catch up")
}

/** Forwards to a relay, and can cut every connection the way a lost network does. */
export async function startProxy(t, target, port = undefined) {
  port ??= await freePort()
  const sockets = new Set()
  const proxy = { port, url: `http://localhost:${port}`, down: false }
  const server = net.createServer((client) => {
    if (proxy.down) return client.destroy()
    const upstream = net.connect(target, "localhost")
    for (const socket of [client, upstream]) {
      sockets.add(socket)
      socket.on("error", () => {})
      socket.on("close", () => {
        sockets.delete(socket)
        client.destroy()
        upstream.destroy()
      })
    }
    client.pipe(upstream).pipe(client)
  })
  proxy.cut = () => {
    proxy.down = true
    sockets.forEach((socket) => socket.destroy())
  }
  proxy.restore = () => (proxy.down = false)
  await new Promise((resolve) => server.listen(port, resolve))
  t.after(() => {
    proxy.cut()
    server.close()
  })
  return proxy
}

/** Commands whose output differs from their own text, so an echo is not mistaken for a result. */
export const printTwo = (tag) => (isWindows ? `echo ${tag}$(1+1)` : `echo ${tag}$((1+1))`)
export const printWidth = (tag) =>
  isWindows ? `echo ${tag}$($Host.UI.RawUI.WindowSize.Width)` : `echo ${tag}$(tput cols)`

/** Types a command that prints the shell's width, and returns the number. */
export async function shellWidth(viewer, sessionId, tag) {
  viewer.emit("terminal-input", { sessionId, data: `${printWidth(tag)}\r` })
  const match = await until(() => viewer.output().match(new RegExp(`${tag}(\\d+)`)), `the shell width (${tag})`)
  return Number(match[1])
}
