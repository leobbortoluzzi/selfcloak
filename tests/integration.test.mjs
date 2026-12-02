import { test } from "node:test"
import assert from "node:assert/strict"
import { resolve } from "node:path"
import { readFile } from "node:fs/promises"
import { createTestWorker, TEST_SETUP_TOKEN } from "./worker-fixture.ts"

test("integrated Worker serves the React panel and keeps its API operational", async () => {
  const worker = await createTestWorker()
  try {
    const origin = String(await worker.ready).replace(/\/$/, "")
    const panel = await fetch(`${origin}/admin`)
    const html = await panel.text()
    assert.equal(panel.status, 200)
    assert.match(html, /<title>SelfCloak<\/title>/)
    assert.match(html, /<div id="root"><\/div>/)
    assert.match(html, /<script type="module">/)
    const entry = await readFile("dist/index.html", "utf8")
    const scriptPath = entry.match(
      /<script\s+type="module"[^>]*src="([^"]+)"/
    )[1]
    const script = await readFile(
      resolve("dist", scriptPath.replace(/^\//, "")),
      "utf8"
    )
    const start =
      html.indexOf('<script type="module">') + '<script type="module">'.length
    assert.ok(
      html.startsWith(script.replace(/<\/script/gi, "<\\/script"), start),
      "Worker preserves the Vite bundle"
    )
    const markup = html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    assert.doesNotMatch(markup, /(?:src|href)="\/assets\//)
    assert.equal(panel.headers.get("x-frame-options"), "DENY")
    assert.equal(panel.headers.get("cache-control"), "no-store")

    const post = (path, body, cookie) =>
      fetch(`${origin}/admin/api/${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(cookie ? { cookie } : {}),
        },
        body: JSON.stringify(body),
      })
    const setup = await post("setup", {
      setupToken: TEST_SETUP_TOKEN,
      email: "admin@example.com",
      password: "password123",
    })
    assert.equal(setup.status, 200)
    const login = await post("login", {
      email: "admin@example.com",
      password: "password123",
    })
    assert.equal(login.status, 200)
    const cookie = login.headers.get("set-cookie").split(";")[0]
    const configResponse = await fetch(`${origin}/admin/api/config`, {
      headers: { cookie },
    })
    const config = await configResponse.json()
    assert.equal(configResponse.status, 200)
    const saved = await post(
      "config",
      {
        revision: config.revision,
        campaign_url: "https://example.com/campaign",
      },
      cookie
    )
    assert.equal(saved.status, 200)
    const savedConfig = await saved.json()
    assert.equal(savedConfig.config.revision, savedConfig.revision)
    assert.equal(
      savedConfig.config.campaign_url,
      "https://example.com/campaign"
    )
    assert.equal("password_hash" in savedConfig.config, false)
    assert.equal("session_version" in savedConfig.config, false)
    const stale = await post(
      "config",
      { revision: config.revision, campaign_url: "https://example.com/other" },
      cookie
    )
    assert.equal(stale.status, 409)
    const check = await fetch(`${origin}/admin/api/check`, {
      headers: { cookie },
    })
    assert.equal((await check.json()).authed, true)
    const passwordChange = await post(
      "password",
      {
        revision: savedConfig.revision,
        current: "password123",
        newPassword: "updated-password123",
      },
      cookie
    )
    assert.equal(passwordChange.status, 200)
    const newCookie = passwordChange.headers.get("set-cookie").split(";")[0]
    const { revision } = await passwordChange.json()
    const nextSave = await post(
      "config",
      { revision, campaign_url: "https://example.com/new-campaign" },
      newCookie
    )
    assert.equal(nextSave.status, 200)
    assert.equal(
      (await nextSave.json()).config.campaign_url,
      "https://example.com/new-campaign"
    )
  } finally {
    await worker.dispose()
  }
})

test("fresh setup requires a separate token in panel-only mode", async (t) => {
  const SECRET = "example-session-secret-test-only"
  const base = "https://test.invalid"
  const bindings = { SECRET, PROJECT_NAME: "review" }
  const locked = await createTestWorker({ bindings })
  const open = await createTestWorker({
    bindings: { ...bindings, SETUP_TOKEN: TEST_SETUP_TOKEN },
  })
  t.after(async () => {
    await Promise.all([locked.dispose(), open.dispose()])
  })

  const account = {
    email: "admin@example.test",
    password: "example-test-password",
  }
  const setup = (worker, setupToken) =>
    worker.dispatchFetch(`${base}/admin/api/setup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...account, setupToken }),
    })
  const check = async (worker) => {
    const response = await worker.dispatchFetch(`${base}/admin/api/check`)
    assert.equal(response.status, 200)
    return response.json()
  }

  assert.deepEqual(await check(locked), {
    authed: false,
    setup: "disabled",
    panelOnly: true,
  })
  assert.equal((await setup(locked, TEST_SETUP_TOKEN)).status, 503)
  assert.deepEqual(await check(open), {
    authed: false,
    setup: "available",
    panelOnly: true,
  })
  const root = await open.dispatchFetch(`${base}/`, { redirect: "manual" })
  assert.equal(root.status, 302)
  assert.equal(root.headers.get("location"), "/admin")
  assert.equal((await open.dispatchFetch(`${base}/unexpected`)).status, 404)
  assert.equal(
    (await open.dispatchFetch(`${base}/`, { method: "POST" })).status,
    404
  )
  assert.equal((await setup(open)).status, 403)
  assert.equal(
    (await setup(open, "wrong_isolated_test_token_for_setup")).status,
    403
  )
  assert.equal((await setup(open, TEST_SETUP_TOKEN)).status, 200)
  assert.equal((await setup(open, TEST_SETUP_TOKEN)).status, 403)
  assert.equal((await check(open)).setup, "configured")

  const unauthorized = await open.dispatchFetch(`${base}/admin/api/config`)
  assert.equal(unauthorized.status, 401)
  assert.equal((await unauthorized.json()).code, "SESSION_REQUIRED")
})

test("the panel can report a missing D1 binding", async (t) => {
  const worker = await createTestWorker({ d1Databases: [] })
  t.after(() => worker.dispose())
  const response = await worker.dispatchFetch("https://test.invalid/admin")
  assert.equal(response.status, 200)
  assert.match(await response.text(), /<title>SelfCloak<\/title>/)
  const check = await worker.dispatchFetch(
    "https://test.invalid/admin/api/check"
  )
  assert.equal(check.status, 503)
  assert.match((await check.json()).error, /D1 database is not bound/)
})
