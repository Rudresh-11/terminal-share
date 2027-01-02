import assert from "node:assert/strict"
import path from "node:path"
import { after, before, test } from "node:test"
import { chromium } from "playwright-core"

import { ROOT, printTwo, printWidth, run, startAgent, startProxy, startRelay, until } from "./helpers.js"

// The relay's address is baked in when the website is built, so it is fixed here. Build with
// NEXT_PUBLIC_SOCKET_URL=http://localhost:3901 first.
const RELAY_PORT = 3901
const SITE_PORT = 3900
const SITE = `http://localhost:${SITE_PORT}`
const CLIENT = process.env.CLIENT_DIR || path.join(ROOT, "server/client")

const cleanup = []
const suite = { after: (fn) => cleanup.unshift(fn) }
let browser
let proxy

before(async () => {
  const relay = await startRelay(suite)
  proxy = await startProxy(suite, relay.port, RELAY_PORT)
  const next = path.join(CLIENT, "node_modules/next/dist/bin/next")
  const site = run(suite, [next, "start", "-p", String(SITE_PORT)], { cwd: CLIENT })
  await until(() => fetch(SITE).catch(() => null), "the website to start", 30000).catch((error) => {
    throw new Error(`${error.message}\n${site.output}`)
  })
  browser = await chromium.launch({ channel: "chrome" })
  suite.after(() => browser.close())
})

after(async () => {
  for (const fn of cleanup) await fn()
})

async function openPage(t, url, viewport = { width: 1280, height: 760 }, prepare = undefined) {
  const context = await browser.newContext({ viewport })
  t.after(() => context.close())
  const page = await context.newPage()
  page.errors = []
  page.on("pageerror", (error) => page.errors.push(error.message))
  page.on("console", (message) => {
    if (/Content Security Policy|Hydration/i.test(message.text())) page.errors.push(message.text())
  })
  await prepare?.(page)
  await page.goto(url)
  return page
}

const share = (t, args = []) => startAgent(t, proxy.url, ["--frontend", SITE, ...args])
const screen = (page) => page.locator(".xterm-rows").innerText()
const typed = (page) => page.getByText(/^(You can type|Ask to type|View only)$/).waitFor()

async function command(page, text) {
  await page.locator(".xterm-helper-textarea").focus()
  await page.keyboard.type(text)
  await page.keyboard.press("Enter")
}

/** Goes through the waiting room as a guest would. */
async function askIn(page, name) {
  await page.getByLabel("Your name").fill(name)
  await page.getByRole("button", { name: "Ask to join" }).click()
  await page.getByText("Waiting for the host").waitFor()
}

const shows = (page, pattern) =>
  until(async () => (await screen(page)).match(pattern), `${pattern} on screen`, 20000)

test("the homepage, share preview and not-found page work", async (t) => {
  const page = await openPage(t, SITE)
  assert.match(await page.title(), /^Terminal Share/)
  assert.ok(await page.locator('meta[property="og:image"]').getAttribute("content"))
  assert.equal((await fetch(`${SITE}/opengraph-image`)).headers.get("content-type"), "image/png")

  const missing = await fetch(`${SITE}/session/12`)
  assert.equal(missing.status, 404)
  assert.equal(missing.headers.get("x-frame-options"), "DENY")
  assert.deepEqual(page.errors, [])
})

test("a link without its key asks for the key, then opens the terminal", async (t) => {
  const { invite, key } = await share(t, ["--allow-typing"])
  const page = await openPage(t, invite.split("#")[0])
  await page.getByPlaceholder("access key").fill(key)
  await page.getByRole("button", { name: "Join Session" }).click()
  await typed(page)
  await command(page, printTwo("typed"))
  await shows(page, /typed2/)
  assert.deepEqual(page.errors, [])
})

test("the terminal follows its window, and a phone sees the same grid", async (t) => {
  const { link, invite } = await share(t)
  const desktop = await openPage(t, link)
  await typed(desktop)
  await command(desktop, printWidth("A"))
  const narrow = Number((await shows(desktop, /A(\d+)/))[1])

  await desktop.getByRole("button", { name: "Toggle Sidebar" }).first().click()
  await until(async () => {
    const grid = await desktop.locator(".xterm-screen").boundingBox()
    return grid.width > 1200
  }, "the terminal to fill the space")
  await command(desktop, printWidth("B"))
  const wide = Number((await shows(desktop, /B(\d+)/))[1])
  assert.ok(wide > narrow + 20, `${narrow} then ${wide} columns`)

  const phone = await openPage(t, invite, { width: 375, height: 700 })
  await askIn(phone, "phone")
  await desktop.getByRole("button", { name: "Let in" }).click()
  await shows(phone, /B\d+/)
  await command(desktop, printWidth("C"))
  assert.equal(Number((await shows(phone, /C(\d+)/))[1]), wide)
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0)
  assert.deepEqual([...desktop.errors, ...phone.errors], [])
})

test("a viewer reconnects, and nothing typed while offline runs later", async (t) => {
  const { link } = await share(t)
  const page = await openPage(t, link)
  await typed(page)
  await command(page, printTwo("before"))
  await shows(page, /before2/)

  proxy.cut()
  await page.getByText("Reconnecting…").waitFor()
  await command(page, printTwo("ghost"))
  proxy.restore()
  await page.getByText("Reconnecting…").waitFor({ state: "detached", timeout: 30000 })
  await page.getByText("Host lost connection").waitFor({ state: "detached", timeout: 30000 })

  await command(page, printTwo("after"))
  await shows(page, /after2/)
  assert.doesNotMatch(await screen(page), /ghost/)
  assert.match(await screen(page), /before2/)
})

test("a guest asks to type, and the host sees them, allows them and removes them", async (t) => {
  const { link, invite } = await share(t)
  const host = await openPage(t, link)
  await typed(host)
  // The address bar must be safe to copy, and a refresh must still be the host.
  await host.waitForURL(invite)
  await host.getByRole("button", { name: "People", exact: true }).click()
  await host.reload()
  await host.getByText("You can type", { exact: true }).waitFor()

  assert.equal(host.url(), invite)

  const guest = await openPage(t, invite)
  await askIn(guest, "Priya")
  await host.getByRole("button", { name: /^People 1$/ }).click()
  const lobby = host.getByRole("list", { name: "Waiting to join" })
  await lobby.getByText("Priya").waitFor()
  await lobby.getByRole("button", { name: "Let in" }).click()
  await typed(guest)
  assert.equal(await guest.getByRole("button", { name: /^Stop/ }).count(), 0)
  await command(guest, printTwo("sneaky"))
  await guest.getByText("You're watching only").waitFor()

  await guest.getByRole("button", { name: "Ask to type" }).click()
  const people = host.getByRole("list", { name: "People in this session" })
  await people.getByText("Wants to type").waitFor()
  await people.getByRole("button", { name: "Let them type" }).click()
  await guest.getByText("You can type", { exact: true }).waitFor()

  await command(guest, printTwo("hello"))
  await host.getByText(/is typing$/).waitFor()
  await shows(host, /hello2/)
  assert.doesNotMatch(await screen(host), /sneaky/)

  await host.getByRole("button", { name: "Settings", exact: true }).click()
  await host.getByRole("switch", { name: "Everyone can chat" }).click()
  await guest.getByRole("button", { name: "Chat", exact: true }).click()
  await guest.getByPlaceholder("The host turned off chat").waitFor()

  await guest.mouse.move(300, 300)
  await guest.mouse.move(320, 320)
  const cursor = host.locator("svg path[d^='M3 2.5']")
  await cursor.waitFor()
  await host.getByRole("button", { name: "Show other people's cursors" }).click()
  await cursor.waitFor({ state: "detached" })

  await host.getByRole("button", { name: "People", exact: true }).click()
  await people.getByRole("button", { name: /^Remove / }).click()
  await people.getByRole("button", { name: "Remove", exact: true }).click()
  await guest.getByText("You were removed").waitFor()
  await guest.reload()
  await guest.getByText("You were removed").waitFor()

  await host.getByRole("switch", { name: "Anyone with the link can enter" }).click()
  const walkIn = await openPage(t, invite)
  await typed(walkIn)
  assert.deepEqual([...host.errors, ...guest.errors], [])
})

test("a chat message starting with ! can be executed and copied", async (t) => {
  const { link, invite } = await share(t)
  const host = await openPage(t, link)
  await typed(host)
  const guest = await openPage(t, invite)
  await askIn(guest, "Priya")
  await host.getByRole("button", { name: "Let in" }).click()
  await typed(guest)

  await guest.getByRole("button", { name: "Chat", exact: true }).click()
  const say = async (text) => {
    await guest.getByLabel("Message everyone").fill(text)
    await guest.keyboard.press("Enter")
  }
  await say("it works!")
  await say("!! nice")
  // The invisible character would otherwise reach the shell without anybody seeing it.
  await say(`!${printTwo("sha\u202ered")}`)

  await host.getByRole("button", { name: /^Chat/ }).click()
  await host.getByText("it works!").waitFor()
  await host.getByText("!! nice").waitFor()
  assert.equal(await host.getByRole("button", { name: "Execute" }).count(), 1)
  assert.equal(await host.locator("code", { hasText: "shared" }).innerText(), printTwo("shared"))

  // Somebody who may not type can still copy.
  assert.equal(await guest.getByRole("button", { name: "Execute" }).isDisabled(), true)
  await guest.context().grantPermissions(["clipboard-read", "clipboard-write"])
  await guest.getByRole("button", { name: "Copy", exact: true }).click()
  await guest.getByText("Command copied").waitFor()
  assert.equal(await guest.evaluate(() => navigator.clipboard.readText()), printTwo("shared"))

  await host.getByRole("button", { name: "Execute" }).click()
  await shows(host, /shared2/)
  assert.deepEqual([...host.errors, ...guest.errors], [])
})

const answer = JSON.stringify({ response: "Prints a word.", command: printTwo("executed") })
const PROVIDERS = {
  OpenAI: {
    host: "api.openai.com",
    models: { data: [{ id: "gpt-test", created: 1 }] },
    reply: { output: [{ type: "message", content: [{ type: "output_text", text: answer }] }] },
  },
  Claude: {
    host: "api.anthropic.com",
    models: { data: [{ id: "claude-test", display_name: "Claude Test" }] },
    reply: { stop_reason: "end_turn", content: [{ type: "thinking" }, { type: "text", text: answer }] },
  },
  Gemini: {
    host: "generativelanguage.googleapis.com",
    models: { models: [{ name: "models/gemini-test", supportedGenerationMethods: ["generateContent"] }] },
    reply: { candidates: [{ content: { parts: [{ text: "```json\n" + answer + "\n```" }] } }] },
  },
}

for (const [name, provider] of Object.entries(PROVIDERS)) {
  test(`${name} answers are shown, and Execute runs them`, async (t) => {
    const { link } = await share(t)
    const requests = []
    // Answered at the network layer, so the site's own security policy still applies.
    const page = await openPage(t, link, undefined, (page) =>
      page.route(`https://${provider.host}/**`, (route) => {
        requests.push(route.request())
        const json = route.request().method() === "GET" ? provider.models : provider.reply
        return route.fulfill({ json, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*, authorization" } })
      })
    )
    await typed(page)
    await shows(page, /\S/)

    await page.getByRole("button", { name: "AI settings" }).click()
    const dialog = page.getByRole("dialog", { name: "AI settings" })
    await dialog.getByRole("button", { name }).click()
    await dialog.getByLabel(`${name} API key`).fill("a-key")
    await dialog.getByRole("button", { name: "Test connection" }).click()
    await dialog.getByText("Connected. 1 model available.").waitFor()
    await dialog.getByRole("button", { name: "Save" }).click()
    await page.keyboard.press("Escape")
    await dialog.waitFor({ state: "detached" })

    await page.getByLabel("Describe a command").fill("print a word")
    await page.getByRole("button", { name: "Ask" }).click()
    await page.getByRole("button", { name: "Execute" }).click()
    await shows(page, /executed2/)

    assert.ok(requests.some((request) => request.method() === "POST" && /The terminal runs \w+/.test(request.postData())))
    assert.deepEqual(page.errors, [])
  })
}
