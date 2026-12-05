import { test } from "node:test"
import assert from "node:assert/strict"
import { resolve } from "node:path"
import { readFile } from "node:fs/promises"
import { createTestWorker, TEST_SETUP_TOKEN } from "./worker-fixture.ts"
import { RETENTION_BATCH_SIZE, RETENTION_CRON } from "../worker/maintenance-contract.ts"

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
  const issue = await check.json()
  assert.equal(issue.code, "D1_NOT_BOUND")
  assert.match(issue.error, /D1 database is not bound/)
})

const maintenanceAccount = { email: "admin@example.test", password: "local test password" }

function maintenanceApi(worker) {
  let cookie = ""
  return async (path, body) => {
    const response = await worker.dispatchFetch(`https://test.invalid/admin/api/${path}`, {
      method: body ? "POST" : "GET",
      headers: { cookie, "Content-Type": "application/json", "CF-Connecting-IP": "192.0.2.1" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    cookie = response.headers.get("Set-Cookie")?.split(";")[0] ?? cookie
    return { status: response.status, headers: response.headers, data: await response.json() }
  }
}

test("installation checks identify missing tables, empty storage and existing records", async (t) => {
  const worker = await createTestWorker()
  t.after(() => worker.dispose())
  const api = maintenanceApi(worker)
  assert.equal((await api("installation")).status, 401)
  assert.equal((await api("setup", { ...maintenanceAccount, setupToken: TEST_SETUP_TOKEN })).status, 200)
  assert.equal((await api("login", maintenanceAccount)).status, 200)
  const db = await worker.getD1Database("DB")
  const complete = { visits: true, openpages: true, loginLimits: true }
  const inspect = async () => {
    const { status, data } = await api("installation")
    assert.equal(status, 200)
    assert.ok(data.checkedAt > 0)
    return data.database
  }
  assert.deepEqual(await inspect(), { state: "connected", tables: complete, visits: "empty" })
  await db.prepare("DROP TABLE review_logs").run()
  assert.deepEqual(await inspect(), { state: "connected", tables: { ...complete, visits: false }, visits: "missing" })
  assert.equal((await api("db/setup", {})).status, 200)
  await db.prepare("INSERT INTO review_logs (ts) VALUES (?)").bind(Date.now()).run()
  assert.deepEqual(await inspect(), { state: "connected", tables: complete, visits: "present" })
})

test("the compiled panel Worker applies login limits to an existing D1 installation", async (t) => {
  const worker = await createTestWorker()
  t.after(() => worker.dispose())
  const api = maintenanceApi(worker)
  assert.equal((await api("setup", { ...maintenanceAccount, setupToken: TEST_SETUP_TOKEN })).status, 200)
  const db = await worker.getD1Database("DB")
  await db.prepare("DROP TABLE review_login_limits").run()
  const wrong = { ...maintenanceAccount, password: "wrong test password" }
  const attempts = await Promise.all(Array.from({ length: 8 }, () => api("login", wrong)))
  assert.equal(attempts.filter(({ status }) => status === 401).length, 5)
  const blocked = attempts.filter(({ status }) => status === 429)
  assert.equal(blocked.length, 3)
  for (const { headers, data } of blocked) {
    assert.equal(data.code, "LOGIN_RATE_LIMITED")
    assert.equal(Number(headers.get("Retry-After")), data.retryAfter)
    assert.ok(data.retryAfter > 0 && data.retryAfter <= 900)
  }
  await db.prepare("UPDATE review_login_limits SET expires_at = 0").run()
  assert.equal((await api("login", wrong)).status, 401)
  assert.equal((await api("login", maintenanceAccount)).status, 200)
  assert.equal(await db.prepare("SELECT COUNT(*) AS total FROM review_login_limits").first("total"), 0)
})

test("the scheduled Worker applies retention in bounded, idempotent batches", async (t) => {
  const worker = await createTestWorker({ unsafeTriggerHandlers: true })
  t.after(() => worker.dispose())
  const api = maintenanceApi(worker)
  assert.equal((await api("retention", { days: 30, revision: 0 })).status, 401)
  assert.equal((await api("setup", { ...maintenanceAccount, setupToken: TEST_SETUP_TOKEN })).status, 200)
  assert.equal((await api("login", maintenanceAccount)).status, 200)
  const db = await worker.getD1Database("DB")
  await db.prepare("INSERT INTO review_openpage (type, html) VALUES ('safe', '<h1>Draft</h1>')").run()
  const hour = 3_600_000
  const at = Date.UTC(2026, 11, 1)
  const cutoff = at - 30 * 24 * hour
  const total = () => db.prepare("SELECT COUNT(*) AS total FROM review_logs").first("total")
  const run = async (time, cron = RETENTION_CRON) => {
    const params = new URLSearchParams({ cron, time: String(time), format: "json" })
    const response = await worker.dispatchFetch(`http://localhost/cdn-cgi/local/scheduled?${params}`)
    return { status: response.status, outcome: (await response.json()).outcome }
  }
  const completed = { status: 200, outcome: "ok" }
  await db.prepare(`WITH RECURSIVE rows(n) AS (
    SELECT 1 UNION ALL SELECT n + 1 FROM rows WHERE n <= ?
  ) INSERT INTO review_logs (ts) SELECT ? - n FROM rows`)
    .bind(RETENTION_BATCH_SIZE, cutoff).run()
  await db.prepare("INSERT INTO review_logs (ts) VALUES (?), (?), (NULL)").bind(cutoff, at).run()
  assert.deepEqual((await api("retention")).data, { days: null, revision: 0, lastRun: null })
  assert.deepEqual(await run(at), completed)
  assert.equal(await total(), RETENTION_BATCH_SIZE + 4)

  assert.equal((await api("retention", { days: 366, revision: 0 })).status, 400)
  assert.equal((await api("retention", { days: 30, revision: 0 })).status, 200)
  assert.equal((await api("retention", { days: 7, revision: 0 })).status, 409)
  assert.deepEqual(await run(at, "*/5 * * * *"), completed)
  assert.equal(await total(), RETENTION_BATCH_SIZE + 4)
  assert.deepEqual(await run(at), completed)
  assert.deepEqual(await run(at), completed)
  assert.deepEqual((await api("retention")).data, {
    days: 30, revision: 1, lastRun: { at, status: "success", deleted: RETENTION_BATCH_SIZE },
  })
  assert.deepEqual((await db.prepare("SELECT ts FROM review_logs ORDER BY ts ASC").all()).results.map(row => row.ts),
    [null, cutoff - 1, cutoff, at])

  await db.prepare("ALTER TABLE review_logs RENAME TO backup_logs").run()
  const failure = await run(at + hour)
  assert.equal(failure.status, 500)
  assert.deepEqual((await api("retention")).data.lastRun, { at: at + hour, status: "failed" })
  await db.prepare("ALTER TABLE backup_logs RENAME TO review_logs").run()
  assert.deepEqual(await run(at + hour), completed)
  assert.deepEqual((await api("retention")).data.lastRun, { at: at + hour, status: "success", deleted: 2 })

  assert.equal((await api("retention", { days: null, revision: 1 })).status, 200)
  await db.prepare("INSERT INTO review_logs (ts) VALUES (?)").bind(cutoff - 1).run()
  assert.deepEqual(await run(at + 3 * hour), completed)
  assert.equal(await total(), 3)
  assert.equal((await api("retention")).data.days, null)
  assert.equal(await db.prepare("SELECT html FROM review_openpage").first("html"), "<h1>Draft</h1>")
  assert.equal((await api("check")).data.authed, true)
})
