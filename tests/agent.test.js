import assert from "node:assert/strict"
import { test } from "node:test"
import { Server } from "socket.io"

import {
  connect, freePort, join, pause, printTwo, run, shellWidth, startAgent, startProxy, startRelay, until, ROOT,
} from "./helpers.js"

async function sessionWithShell(t, url, args) {
  const agent = await startAgent(t, url, args)
  const viewer = await connect(t, url)
  const joined = await join(viewer, agent.code, agent.key, agent)
  await until(() => viewer.output(), "the shell to start")
  viewer.emit("host-action", { sessionId: agent.code, action: "policy", name: "open", value: true })
  await until(() => viewer.last("policy")?.open, "the door to open")
  const type = (data) => viewer.emit("terminal-input", { sessionId: agent.code, data })
  return { agent, viewer, joined, type }
}

async function settleInput(viewer, agent) {
  viewer.emit("terminal-input", { sessionId: agent.code, data: `${printTwo("settled")}\r` })
  await until(() => /settled2/.test(viewer.output()), "the shell to catch up")
}

test("runs commands at the size the viewer in control sets", async (t) => {
  const { url } = await startRelay(t)
  const { agent, viewer, joined } = await sessionWithShell(t, url)
  viewer.emit("resize", { sessionId: agent.code, cols: 110, rows: 30 })
  assert.equal(await shellWidth(viewer, agent.code, "A"), 110)

  const phone = await connect(t, url)
  await join(phone, agent.code, agent.key)
  viewer.emit("host-action", { sessionId: agent.code, action: "write", id: phone.id, value: true })
  await until(() => phone.last("presence-update")?.write, "the phone to be allowed to type")
  phone.emit("resize", { sessionId: agent.code, cols: 40, rows: 20 })
  assert.equal(await shellWidth(phone, agent.code, "B"), 110)

  assert.ok(joined.system.os && joined.system.shell)
})

test("only people the host allows can type, and the invite link has no host key", async (t) => {
  const { url } = await startRelay(t)
  const { agent, viewer } = await sessionWithShell(t, url)
  assert.ok(!agent.invite.includes(agent.hostKey))

  const guest = await connect(t, url)
  await join(guest, agent.code, agent.key)
  const type = (data) => guest.emit("terminal-input", { sessionId: agent.code, data })
  type(`${printTwo("early")}\r`)
  await settleInput(viewer, agent)
  assert.doesNotMatch(guest.output(), /early/)

  viewer.emit("host-action", { sessionId: agent.code, action: "write", id: guest.id, value: true })
  await until(() => guest.last("presence-update")?.write, "the guest to be allowed")
  type(`${printTwo("later")}\r`)
  await until(() => /later2/.test(viewer.output()), "the guest's command to run")
})

test("says so when the shell exits, and Enter starts another", async (t) => {
  const { url } = await startRelay(t)
  const { agent, viewer, type } = await sessionWithShell(t, url)
  viewer.emit("resize", { sessionId: agent.code, cols: 97, rows: 30 })
  await shellWidth(viewer, agent.code, "A")

  type("exit\r")
  await until(() => /Shell exited with code 0\. Press Enter/.test(viewer.output()), "the exit message")
  const length = viewer.output().length
  type("x")
  await pause(500)
  assert.equal(viewer.output().length, length, "only Enter may start a shell")

  type("\r")
  await until(() => viewer.output().length > length, "the new shell")
  assert.equal(await shellWidth(viewer, agent.code, "B"), 97)
})

test("keeps the same shell, and its output, through a lost connection", async (t) => {
  const relay = await startRelay(t)
  const proxy = await startProxy(t, relay.port)
  const agent = await startAgent(t, proxy.url)
  const viewer = await connect(t, relay.url)
  await join(viewer, agent.code, agent.key, agent)
  const type = (data) => viewer.emit("terminal-input", { sessionId: agent.code, data })
  await shellWidth(viewer, agent.code, "ready")

  type(`sleep 2; ${printTwo("away")}\r`)
  await until(() => viewer.output().includes("sleep"), "the command to be typed")
  await pause(300)
  proxy.cut()
  await until(() => viewer.last("host-status")?.online === false, "the host to drop")
  await pause(2200)
  assert.doesNotMatch(viewer.output(), /away2/)

  proxy.restore()
  await until(() => /away2/.test(viewer.output()), "output made while away", 20000)
  type(`${printTwo("back")}\r`)
  await until(() => /back2/.test(viewer.output()), "the shell to answer")
})

test("stops when the viewer in control stops the session", async (t) => {
  const { url } = await startRelay(t)
  const { agent, viewer } = await sessionWithShell(t, url)
  viewer.emit("stop-session", agent.code)
  await until(() => agent.child.exitCode !== null, "the agent to exit")
  assert.equal(agent.child.exitCode, 0)
  await until(() => viewer.all("session-ended").length === 1, "viewers to be told")
})

test("survives bad input even from a relay that does not filter it", async (t) => {
  const port = await freePort()
  const relay = new Server(port)
  t.after(() => relay.close())
  let agent
  let output = ""
  relay.on("connection", (socket) => {
    agent = socket
    socket.on("register-session", () => {
      socket.emit("session-registered", {})
      socket.emit("user-connected", { viewers: 1 })
    })
    socket.on("terminal-data", ({ data }) => (output += data))
  })
  const child = run(t, ["agent.js", "--relay", `http://localhost:${port}`], { cwd: `${ROOT}/agent` })
  await until(() => output, "the shell to start")

  for (const size of [null, {}, { cols: 0, rows: 0 }, { cols: "x", rows: 5 }, { cols: 1.5, rows: 3 }, { cols: 1e9, rows: 1e9 }]) {
    agent.emit("resize", size)
  }
  for (const data of [null, undefined, 7, {}, []]) agent.emit("terminal-input", data)

  agent.emit("terminal-input", `${printTwo("fine")}\r`)
  await until(() => /fine2/.test(output), "the shell to answer")
  assert.equal(child.exitCode, null)
})
