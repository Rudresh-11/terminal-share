import assert from "node:assert/strict"
import { test } from "node:test"

import { connect, join, pause, settle, startHost, startRelay, until } from "./helpers.js"

const CODE = "123456"
const KEY = "the-access-key"

test("joining needs the right code and key", async (t) => {
  const { url } = await startRelay(t)
  const host = await startHost(t, url)
  const viewer = await connect(t, url)

  assert.equal((await join(viewer, CODE)).reason, "key_required")
  assert.equal((await join(viewer, CODE, "wrong")).reason, "key_required")
  assert.equal((await join(viewer, "999999", KEY)).reason, "not_found")

  viewer.emit("terminal-input", { sessionId: CODE, data: "before" })
  assert.equal((await join(viewer, CODE, KEY)).status, "success")
  viewer.emit("terminal-input", { sessionId: CODE, data: "after" })

  await until(() => host.last("terminal-input"), "input to reach the host")
  assert.deepEqual(host.all("terminal-input"), ["after"])
})

test("malformed messages from strangers do not stop the relay", async (t) => {
  const { url, child } = await startRelay(t)
  const events = [
    "register-session", "join-session", "cursor", "chat-message", "nickname-change", "terminal-data",
    "terminal-input", "resize", "agent-disconnected", "stop-session", "request-write", "host-action", "unknown-event",
  ]
  const payloads = [
    null, undefined, 0, "", true, [], {}, [null], { sessionId: null }, { sessionId: {} },
    { sessionId: ["1"], token: {} }, { sessionId: CODE, token: [], identity: 5, data: null, cols: -1, system: 1 },
  ]

  for (const event of events) {
    const stranger = await connect(t, url)
    for (const payload of payloads) stranger.emit(event, payload)
    stranger.disconnect()
  }

  // A joined viewer gets past the membership checks, and so reaches more of each handler.
  const host = await startHost(t, url)
  const viewer = await connect(t, url)
  await join(viewer, CODE, KEY)
  for (const event of events.filter((name) => name !== "join-session")) {
    for (const payload of payloads) viewer.emit(event, { ...payload, sessionId: CODE })
  }
  await settle(viewer)

  assert.equal(child.exitCode, null)
  assert.doesNotMatch(child.output, /Error handling/)
  assert.deepEqual(host.all("terminal-input"), [])
  assert.deepEqual(host.all("resize"), [])
})

test("floods and oversized input are dropped, a large paste is not", async (t) => {
  const { url } = await startRelay(t)
  const host = await startHost(t, url)
  const viewer = await connect(t, url)
  await join(viewer, CODE, KEY)

  for (let i = 0; i < 1000; i++) viewer.emit("chat-message", { sessionId: CODE, text: `spam ${i}` })
  viewer.emit("terminal-input", { sessionId: CODE, data: "x".repeat(200_000) })
  for (let i = 0; i < 64; i++) viewer.emit("terminal-input", { sessionId: CODE, data: "y".repeat(16_384) })

  await until(() => host.all("terminal-input").join("").length >= 64 * 16_384, "the paste to arrive")
  assert.match(host.all("terminal-input").join(""), /^y+$/)
  assert.ok(host.all("chat-message").length < 50, `${host.all("chat-message").length} messages got through`)
})

test("session and viewer limits are enforced", async (t) => {
  const { url } = await startRelay(t, { MAX_SESSIONS: "1", MAX_VIEWERS_PER_SESSION: "1" })
  await startHost(t, url)

  const other = await connect(t, url)
  other.emit("register-session", { sessionId: "654321", token: "k" })
  assert.equal((await until(() => other.last("register-rejected"), "a rejection")).reason, "relay_full")

  assert.equal((await join(await connect(t, url), CODE, KEY)).status, "success")
  assert.equal((await join(await connect(t, url), CODE, KEY)).reason, "session_full")
})

test("only the host receives keystrokes", async (t) => {
  const { url } = await startRelay(t)
  const host = await startHost(t, url)
  const [first, second] = [await connect(t, url), await connect(t, url)]
  await join(first, CODE, KEY)
  await join(second, CODE, KEY)

  first.emit("terminal-input", { sessionId: CODE, data: "my password" })
  await until(() => host.last("terminal-input"), "input to reach the host")
  await settle(first)
  assert.deepEqual(second.all("terminal-input"), [])
})

test("only the viewer in control can resize or stop, and control is handed on", async (t) => {
  const { url } = await startRelay(t)
  const host = await startHost(t, url)
  const [first, second] = [await connect(t, url), await connect(t, url)]
  await join(first, CODE, KEY)
  first.emit("resize", { sessionId: CODE, cols: 120, rows: 30 })
  await until(() => host.last("resize"), "the first resize")

  assert.deepEqual((await join(second, CODE, KEY)).size, { cols: 120, rows: 30 })
  second.emit("resize", { sessionId: CODE, cols: 40, rows: 20 })
  second.emit("stop-session", CODE)
  second.emit("terminal-input", { sessionId: CODE, data: "marker" })
  await until(() => host.last("terminal-input"), "the relay to catch up")
  assert.deepEqual(host.all("resize"), [{ cols: 120, rows: 30 }])
  assert.equal(host.all("force-stop").length, 0)

  first.disconnect()
  await until(() => second.last("controller-changed")?.id === second.id, "control to be handed on")
  second.emit("resize", { sessionId: CODE, cols: 40, rows: 20 })
  second.emit("stop-session", CODE)
  await until(() => host.all("force-stop").length === 1, "the stop to reach the host")
  assert.deepEqual(host.last("resize"), { cols: 40, rows: 20 })
})

test("joining again or moving sessions leaves no ghost viewer behind", async (t) => {
  const { url } = await startRelay(t)
  const host = await startHost(t, url)
  await startHost(t, url, { sessionId: "654321" })
  const viewer = await connect(t, url)

  await join(viewer, CODE, KEY)
  await join(viewer, CODE, KEY)
  await until(() => host.all("user-connected").length === 2, "both joins")
  assert.equal(host.last("user-connected").viewers, 1)

  await join(viewer, "654321", KEY)
  await until(() => host.last("viewer-count") === 0, "the viewer to leave the first session")
})

test("the access key does not let a viewer pose as the host", async (t) => {
  const { url } = await startRelay(t)
  const host = await startHost(t, url, { readOnly: true })
  const impostor = await connect(t, url)

  impostor.emit("register-session", { sessionId: CODE, token: KEY, readOnly: false })
  assert.equal((await until(() => impostor.last("register-rejected"), "a rejection")).reason, "code_in_use")

  const viewer = await connect(t, url)
  assert.equal((await join(viewer, CODE, KEY)).readOnly, true)
  for (const [event, payload] of [
    ["terminal-input", { sessionId: CODE, data: "rm" }],
    ["resize", { sessionId: CODE, cols: 50, rows: 10 }],
    ["stop-session", CODE],
  ]) {
    viewer.emit(event, payload)
  }
  viewer.emit("chat-message", { sessionId: CODE, text: "hello" })

  await until(() => host.last("chat-message"), "chat, which read-only allows")
  for (const event of ["terminal-input", "resize", "force-stop"]) assert.deepEqual(host.all(event), [], event)
})

test("a late joiner gets the scrollback and chat", async (t) => {
  const { url } = await startRelay(t)
  const host = await startHost(t, url, { system: { os: "Linux", shell: "ba<sh>" } })
  const early = await connect(t, url)
  await join(early, CODE, KEY)
  host.emit("terminal-data", { sessionId: CODE, data: "z".repeat(100_000) + "the end" })
  early.emit("chat-message", { sessionId: CODE, text: "hi" })
  await until(() => early.last("chat-message") && early.last("terminal-output"), "output and chat")

  const late = await connect(t, url)
  const joined = await join(late, CODE, KEY)
  await until(() => late.last("chat-history"), "the history")
  assert.deepEqual(joined.system, { os: "Linux", shell: "bash" })
  assert.equal(late.last("terminal-history").length, 64 * 1024)
  assert.match(late.last("terminal-history"), /the end$/)
  assert.equal(late.last("chat-history").messages[0].text, "hi")
})

test("a session waits for a dropped host, then ends", async (t) => {
  const { url } = await startRelay(t, { HOST_GRACE_MS: "1500" })
  const host = await startHost(t, url)
  const viewer = await connect(t, url)
  await join(viewer, CODE, KEY)

  host.disconnect()
  await until(() => viewer.last("host-status")?.online === false, "viewers to hear the host is away")
  const back = await startHost(t, url)
  await until(() => viewer.last("host-status").online, "viewers to hear the host is back")
  await until(() => back.last("user-connected"), "the host to hear who is watching")
  await pause(1700)
  assert.equal(viewer.all("session-ended").length, 0, "the old timer must not fire")

  back.disconnect()
  await until(() => viewer.all("session-ended").length === 1, "the session to end")
})

test("a host that quits ends the session at once", async (t) => {
  const { url } = await startRelay(t, { HOST_GRACE_MS: "60000" })
  const host = await startHost(t, url)
  const viewer = await connect(t, url)
  await join(viewer, CODE, KEY)
  host.emit("agent-disconnected", CODE)
  await until(() => viewer.all("session-ended").length === 1, "the session to end", 3000)
})

test("a session ends some time after the last viewer leaves, unless one returns", async (t) => {
  const { url } = await startRelay(t, { EMPTY_SESSION_TIMEOUT_MS: "1000" })
  const host = await startHost(t, url)

  // Nobody has joined yet, so waiting must not end it.
  await pause(1300)
  const viewer = await connect(t, url)
  assert.equal((await join(viewer, CODE, KEY)).status, "success")
  viewer.disconnect()

  const returning = await connect(t, url)
  await join(returning, CODE, KEY)
  await pause(1300)
  assert.equal(host.all("force-stop").length, 0)

  returning.disconnect()
  await until(() => host.all("force-stop").length === 1, "the idle session to stop")
})

test("live session codes are not listed without the admin token", async (t) => {
  const open = await startRelay(t)
  assert.equal((await fetch(`${open.url}/sessions`)).status, 404)

  const guarded = await startRelay(t, { ADMIN_TOKEN: "secret" })
  const ask = (token) => fetch(`${guarded.url}/sessions`, { headers: { "x-admin-token": token } })
  assert.equal((await ask("wrong")).status, 404)
  assert.equal((await ask("secret")).status, 200)
})

const HOST_KEY = "the-host-key"

/** A session with a host in the browser and two guests, as agents from 1.2.0 on open it. */
async function managedSession(t, options = {}) {
  const { url } = await startRelay(t)
  const agent = await startHost(t, url, { hostKey: HOST_KEY, ...options })
  const host = await connect(t, url)
  const [guest, other] = [await connect(t, url), await connect(t, url)]
  await join(host, CODE, KEY, { nickname: "host", hostKey: HOST_KEY })
  host.emit("host-action", { sessionId: CODE, action: "policy", name: "open", value: true })
  await until(() => host.last("policy")?.open, "the door to open")
  await join(guest, CODE, KEY, { nickname: "guest", id: "guest-browser" })
  await join(other, CODE, KEY, { nickname: "other", id: "other-browser" })
  const act = (from, action, details) => from.emit("host-action", { sessionId: CODE, action, ...details })
  const type = (from, data) => from.emit("terminal-input", { sessionId: CODE, data })
  const typed = async () => {
    type(host, "|")
    const count = host.sent = (host.sent ?? 0) + 1
    await until(() => agent.all("terminal-input").filter((d) => d === "|").length === count, "input to arrive")
    return agent.all("terminal-input").join("").replaceAll("|", "")
  }
  return { url, agent, host, guest, other, act, type, typed }
}

test("guests type only while the host allows it", async (t) => {
  const { agent, host, guest, other, act, type, typed } = await managedSession(t)
  type(guest, "a")
  await settle(guest)
  assert.equal(await typed(), "")

  guest.emit("request-write", { sessionId: CODE, asking: true })
  await until(() => host.last("presence-update")?.asking, "the request to reach the host")
  assert.equal(host.last("presence-update").id, guest.id)

  act(host, "write", { id: guest.id, value: true })
  await until(() => guest.last("presence-update")?.write, "the guest to be allowed")
  assert.equal(guest.last("presence-update").asking, false)
  type(guest, "b")
  type(other, "c")
  await Promise.all([settle(guest), settle(other)])
  assert.equal(await typed(), "b")

  act(host, "policy", { name: "write", value: true })
  await until(() => other.last("policy")?.write, "everyone to be allowed")
  type(other, "d")
  await settle(other)
  assert.equal(await typed(), "bd")

  act(host, "stop-typing")
  await until(() => guest.last("presence-update")?.write === false && guest.last("policy").write === false, "typing to stop")
  type(guest, "e")
  type(other, "f")
  await Promise.all([settle(guest), settle(other)])
  assert.equal(await typed(), "bd")
  assert.equal(agent.all("force-stop").length, 0)
})

test("guests cannot use the host's controls", async (t) => {
  const { url, agent, host, guest, other, act } = await managedSession(t)
  act(guest, "write", { id: guest.id, value: true })
  act(guest, "policy", { name: "write", value: true })
  act(guest, "remove", { id: other.id })
  act(guest, "stop-typing")
  guest.emit("stop-session", CODE)
  guest.emit("resize", { sessionId: CODE, cols: 20, rows: 10 })
  await settle(guest)
  act(host, "remove", { id: host.id })
  act(host, "policy", { name: "__proto__", value: true })
  act(host, "policy", { name: "chat", value: "no" })
  await settle(host)

  assert.deepEqual(other.all("removed"), [])
  assert.deepEqual(host.all("removed"), [])
  assert.deepEqual(other.all("policy"), [])
  assert.deepEqual(agent.all("resize"), [])
  assert.equal(agent.all("force-stop").length, 0)

  const fake = await connect(t, url)
  await join(fake, CODE, KEY, { hostKey: "a-wrong-key!" })
  await until(() => fake.last("presence-state"), "the people list")
  const { participants, you } = fake.last("presence-state")
  assert.equal(participants.find((p) => p.id === you).host, false)
  assert.doesNotMatch(JSON.stringify(fake.log), /guest-browser|the-host-key/)

  host.emit("stop-session", CODE)
  await until(() => agent.all("force-stop").length === 1, "the host to stop the session")
})

test("what the host decided survives a guest refreshing", async (t) => {
  const { url, host, guest, other, act } = await managedSession(t)
  act(host, "write", { id: guest.id, value: true })
  await until(() => guest.last("presence-update")?.write, "the guest to be allowed")
  act(host, "remove", { id: other.id })
  await until(() => other.all("removed").length, "the other guest to be removed")
  act(host, "policy", { name: "locked", value: true })
  await until(() => guest.last("policy")?.locked, "the session to lock")
  guest.disconnect()

  const back = await connect(t, url)
  assert.equal((await join(back, CODE, KEY, { id: "guest-browser" })).status, "success")
  await until(() => back.last("presence-state"), "the people list")
  assert.equal(back.last("presence-state").participants.find((p) => p.id === back.id).write, true)

  assert.equal((await join(await connect(t, url), CODE, KEY, { id: "other-browser" })).reason, "removed")
  assert.equal((await join(await connect(t, url), CODE, KEY, { id: "a-stranger" })).reason, "locked")
  assert.equal((await join(await connect(t, url), CODE, KEY, { hostKey: HOST_KEY })).status, "success")
})

test("others see who is typing, but not what, and not a terminal's own replies", async (t) => {
  const { host, guest, type } = await managedSession(t)
  type(host, "\x1b[?1;2c")
  type(host, "\x1b[<35;10;5M\x1b[<35;11;5M")
  await settle(host)
  assert.deepEqual(guest.all("typing"), [])

  type(host, "secret")
  await until(() => guest.last("typing"), "the typing notice")
  assert.deepEqual(guest.last("typing"), { id: host.id })
})

test("the host can turn off chat and cursors, and a viewer can hide their own", async (t) => {
  const { host, guest, other, act } = await managedSession(t)
  guest.emit("cursor", { sessionId: CODE, x: 0.5, y: 0.5 })
  await until(() => other.last("cursor-move"), "a cursor")
  guest.emit("cursor", { sessionId: CODE, hidden: true })
  await until(() => other.last("cursor-hide")?.id === guest.id, "the cursor to hide")

  act(host, "policy", { name: "chat", value: false })
  act(host, "policy", { name: "cursors", value: false })
  await until(() => guest.last("policy")?.cursors === false, "both to be off")
  guest.emit("cursor", { sessionId: CODE, x: 0.1, y: 0.1 })
  guest.emit("chat-message", { sessionId: CODE, text: "from a guest" })
  await settle(guest)
  host.emit("chat-message", { sessionId: CODE, text: "from the host" })
  await until(() => other.last("chat-message"), "the host's message")
  assert.deepEqual(other.all("chat-message").map((m) => m.text), ["from the host"])
  assert.equal(other.all("cursor-move").length, 1)
})

test("--read-only and --allow-typing set what the session starts with", async (t) => {
  const locked = await managedSession(t, { readOnly: true })
  locked.act(locked.host, "write", { id: locked.guest.id, value: true })
  locked.act(locked.host, "policy", { name: "write", value: true })
  for (const viewer of [locked.host, locked.guest]) locked.type(viewer, "x")
  await Promise.all([settle(locked.host), settle(locked.guest)])
  assert.deepEqual(locked.agent.all("terminal-input"), [])

  const open = await managedSession(t, { allowTyping: true })
  open.type(open.guest, "y")
  await settle(open.guest)
  assert.equal(await open.typed(), "y")
})

test("guests wait until the host lets them in, and see nothing before that", async (t) => {
  const { url } = await startRelay(t)
  const agent = await startHost(t, url, { hostKey: HOST_KEY })
  const host = await connect(t, url)
  await join(host, CODE, KEY, { id: "shared-browser", hostKey: HOST_KEY })
  agent.emit("terminal-data", { sessionId: CODE, data: "before" })
  const act = (from, action, details) => from.emit("host-action", { sessionId: CODE, action, ...details })
  const names = () => host.last("waiting-list")?.waiting.map((visitor) => visitor.nickname)

  const [ann, bob, cat] = [await connect(t, url), await connect(t, url), await connect(t, url)]
  // The host's own browser gets no free pass for a second, ordinary tab.
  assert.equal((await join(ann, CODE, KEY, { id: "shared-browser" })).reason, "approval_required")
  assert.deepEqual(names(), [])
  assert.equal((await join(ann, CODE, "wrong", { knock: true })).reason, "key_required")
  assert.equal((await join(ann, CODE, KEY, { nickname: "ann", id: "ann", knock: true })).status, "waiting")
  assert.equal((await join(bob, CODE, KEY, { nickname: "bob", id: "bob", knock: true })).status, "waiting")
  await until(() => names()?.length === 2, "the host to hear about both")
  assert.deepEqual(names(), ["ann", "bob"])
  assert.doesNotMatch(JSON.stringify(host.log), /"visitor"/)

  act(ann, "admit", { id: ann.id, value: true })
  ann.emit("terminal-input", { sessionId: CODE, data: "x" })
  ann.emit("chat-message", { sessionId: CODE, text: "x" })
  agent.emit("terminal-data", { sessionId: CODE, data: "secret" })
  await until(() => host.last("terminal-output") === "secret", "output to reach the host")
  await pause(200)
  assert.equal(ann.output(), "")
  assert.deepEqual(ann.log.map((entry) => entry.event), ["session-joined", "session-joined", "session-joined"])
  assert.deepEqual(agent.all("terminal-input"), [])

  act(host, "admit", { id: bob.id, value: false })
  await until(() => bob.last("session-joined").reason === "declined", "the refusal")
  act(host, "admit", { id: ann.id, value: true })
  await until(() => ann.last("session-joined").status === "success" && ann.output(), "ann to be let in")
  assert.match(ann.output(), /beforesecret/)
  await until(() => names().length === 0, "the waiting list to empty")

  ann.disconnect()
  const back = await connect(t, url)
  assert.equal((await join(back, CODE, KEY, { id: "ann" })).status, "success")

  await join(bob, CODE, KEY, { nickname: "bob", id: "bob", knock: true })
  await join(cat, CODE, KEY, { nickname: "cat", id: "cat", knock: true })
  await until(() => names().length === 2, "two more to wait")
  cat.disconnect()
  await until(() => names().length === 1, "one to give up")
  act(host, "policy", { name: "open", value: true })
  await until(() => bob.last("session-joined").status === "success", "the open door to let bob in")
  assert.equal((await join(await connect(t, url), CODE, KEY, { id: "dan" })).status, "success")
})

test("people still waiting are told when the session ends", async (t) => {
  const { url } = await startRelay(t)
  const agent = await startHost(t, url, { hostKey: HOST_KEY })
  const guest = await connect(t, url)
  assert.equal((await join(guest, CODE, KEY, { id: "guest", knock: true })).status, "waiting")
  agent.emit("agent-disconnected", CODE)
  await until(() => guest.all("session-ended").length === 1, "the guest to be told")
})
