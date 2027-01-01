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
    "terminal-input", "resize", "agent-disconnected", "stop-session", "unknown-event",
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
