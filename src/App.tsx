import { useEffect, useState, type FormEvent } from "react"
import { Activity, AlertCircle, ArrowRight, Database, ShieldCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { adminApi, AdminApiError, errorMessage, SESSION_EXPIRED } from "@/lib/admin-api"
import type { InstallationIssue } from "../worker/maintenance-contract"
import { Workspace } from "@/components/workspace"
import { ThemeToggle } from "@/components/theme-toggle"

type Status = {
  authed: boolean
  setup: "configured" | "available" | "disabled"
  panelOnly: boolean
}

const installationHelp: Record<InstallationIssue, { title: string; next: string }> = {
  D1_NOT_BOUND: { title: "D1 is not bound", next: "Open your Worker’s Bindings settings in Cloudflare and attach your database as DB. Then check again." },
  D1_UNAVAILABLE: { title: "D1 is unavailable", next: "Check that the bound database still exists and is accessible to the Worker. Then try again." },
  SECRET_NOT_CONFIGURED: { title: "Session secret is missing", next: "Add SECRET under Variables and Secrets in your Worker settings. Keep this value private and reuse it on redeploys." },
  CONFIG_UNAVAILABLE: { title: "Configuration unavailable", next: "D1 responded, but the Worker could not load or initialize its settings. Review the Worker logs before changing the database binding." },
}

export default function App() {
  const [result, setResult] = useState<{ status?: Status; error?: string; code?: string }>()
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    adminApi<Status>("check", { signal: controller.signal })
      .then((status) => {
        if (!controller.signal.aborted) setResult({ status })
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setResult({ error: errorMessage(error), code: error instanceof AdminApiError ? error.code : undefined })
      })
    return () => controller.abort()
  }, [attempt])

  useEffect(() => {
    function expire() {
      setResult((current) =>
        current?.status?.authed
          ? {
              status: { ...current.status, authed: false },
              error: "Session expired. Sign in again to continue.",
            }
          : current
      )
    }
    window.addEventListener(SESSION_EXPIRED, expire)
    return () => window.removeEventListener(SESSION_EXPIRED, expire)
  }, [])

  function changeSession(authed: boolean) {
    setResult(
      (current) =>
        current?.status && {
          status: { ...current.status, authed, setup: "configured" },
        }
    )
  }

  if (result?.status?.authed) {
    return (
      <Workspace
        panelOnly={result.status.panelOnly}
        onSignedOut={() => changeSession(false)}
      />
    )
  }

  const status = result?.status
  const help = result?.code && Object.hasOwn(installationHelp, result.code)
    ? installationHelp[result.code as InstallationIssue]
    : undefined
  return (
    <main className="auth-layout">
      <div className="auth-intro">
        <div className="logo">
          <span className="brand-mark">
            <ShieldCheck aria-hidden="true" />
          </span>
          <div>
            <strong>SelfCloak</strong>
            <small>Private workspace</small>
          </div>
        </div>
        <div className="auth-message">
          <p className="eyebrow">SELF-HOSTED ON CLOUDFLARE</p>
          <p className="auth-display">See what reaches your Worker.</p>
          <p className="auth-description">
            Review requests, check your configuration, and keep the records in
            your own D1 database.
          </p>
        </div>
        <div className="auth-infra">
          <Activity aria-hidden="true" /> Cloudflare Workers <span> / </span>{" "}
          <Database aria-hidden="true" /> D1 storage
        </div>
      </div>
      <div className="auth-body">
        <div className="auth-theme">
          <ThemeToggle />
        </div>
        {!status ? (
          <section className="auth-card">
            <p className="eyebrow">INSTALLATION CHECK</p>
            <h1>{result ? (help?.title ?? "Workspace unavailable") : "Connecting…"}</h1>
            {result?.error ? (
              <>
                <div className="error" role="alert">
                  <AlertCircle size={16} aria-hidden="true" />
                  <span>{help?.next ?? result.error}</span>
                </div>
                <Button
                  onClick={() => {
                    setResult(undefined)
                    setAttempt((value) => value + 1)
                  }}
                >
                  Try again
                </Button>
              </>
            ) : (
              <p role="status">Checking your Worker and database.</p>
            )}
          </section>
        ) : status.setup === "disabled" ? (
          <section className="auth-card">
            <p className="eyebrow">FIRST-TIME SETUP</p>
            <h1>Setup is locked</h1>
            <p>
              Add the <code>SETUP_TOKEN</code> secret to your Worker, then check
              again. Use a value generated by <code>openssl rand -hex 32</code>.
            </p>
            <Button
              onClick={() => {
                setResult(undefined)
                setAttempt((value) => value + 1)
              }}
            >
              Check again
            </Button>
          </section>
        ) : (
          <SignIn
            setup={status.setup === "available"}
            initialError={result.error ?? ""}
            onAuthenticated={() => changeSession(true)}
          />
        )}
      </div>
    </main>
  )
}

function SignIn({
  setup,
  initialError,
  onAuthenticated,
}: {
  setup: boolean
  initialError: string
  onAuthenticated: () => void
}) {
  const [created, setCreated] = useState(false)
  const [error, setError] = useState(initialError)
  const [mismatch, setMismatch] = useState(false)
  const [busy, setBusy] = useState(false)
  const [cooldown, setCooldown] = useState<{ until: number; seconds: number }>()
  const creating = setup && !created

  const deadline = cooldown?.until
  useEffect(() => {
    if (deadline === undefined) return
    const timer = window.setInterval(() => {
      const seconds = Math.ceil((deadline - Date.now()) / 1000)
      setCooldown(seconds > 0 ? { until: deadline, seconds } : undefined)
    }, 250)
    return () => window.clearInterval(timer)
  }, [deadline])

  async function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || cooldown) return
    const data = new FormData(event.currentTarget)
    const password = String(data.get("password") ?? "")
    if (creating && password !== data.get("confirm")) {
      setError("")
      setMismatch(true)
      return
    }
    setMismatch(false)
    setError("")
    setBusy(true)
    try {
      const body = { email: String(data.get("email") ?? "").trim(), password }
      if (creating) {
        await adminApi("setup", {
          method: "POST",
          body: {
            ...body,
            setupToken: String(data.get("setupToken") ?? "").trim(),
          },
        })
        setCreated(true)
      }
      await adminApi("login", { method: "POST", body })
      onAuthenticated()
    } catch (reason) {
      if (reason instanceof AdminApiError && reason.status === 429 && reason.code === "LOGIN_RATE_LIMITED") {
        const seconds = reason.retryAfter
        if (seconds && Number.isSafeInteger(seconds) && seconds > 0) {
          setCooldown({ until: Date.now() + seconds * 1000, seconds })
        } else {
          setError(errorMessage(reason))
        }
      } else {
        setError(errorMessage(reason))
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="auth-card" aria-labelledby="auth-title">
      <p className="eyebrow">
        {creating ? "FIRST-TIME SETUP" : "ADMIN ACCESS"}
      </p>
      <h1 id="auth-title">{creating ? "Create your account" : "Sign in"}</h1>
      <p>
        {creating
          ? "Use your Worker’s setup token to create the administrator account."
          : "Open your private SelfCloak workspace."}
      </p>
      {cooldown && (
        <div className="notice login-cooldown">
          <AlertCircle aria-hidden="true" />
          <span><strong role="alert">Too many login attempts.</strong> Try again in <span aria-live="off">{Math.floor(cooldown.seconds / 60)}:{String(cooldown.seconds % 60).padStart(2, "0")}</span>.</span>
        </div>
      )}
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      <form
        onSubmit={authenticate}
        onChange={() => {
          setMismatch(false)
          setError("")
        }}
      >
        <fieldset disabled={busy}>
          {creating && (
            <label>
              Setup token
              <Input
                type="password"
                name="setupToken"
                required
                autoComplete="off"
                spellCheck={false}
              />
            </label>
          )}
          <label>
            Email
            <Input
              type="email"
              name="email"
              required
              autoComplete="username"
              maxLength={254}
              placeholder="you@example.com"
            />
          </label>
          <label>
            Password
            <Input
              type="password"
              name="password"
              aria-label="Password"
              aria-describedby={creating ? "password-hint" : undefined}
              required
              minLength={8}
              maxLength={1024}
              autoComplete={creating ? "new-password" : "current-password"}
            />
            {creating && (
              <small id="password-hint">At least 8 characters.</small>
            )}
          </label>
          {creating && (
            <label>
              Confirm password
              <Input
                type="password"
                name="confirm"
                aria-label="Confirm password"
                required
                autoComplete="new-password"
                aria-invalid={mismatch || undefined}
                aria-describedby={mismatch ? "confirm-error" : undefined}
              />
              {mismatch && (
                <small id="confirm-error" className="field-error" role="alert">
                  Passwords do not match.
                </small>
              )}
            </label>
          )}
        </fieldset>
        <Button type="submit" className="auth-submit" disabled={busy || !!cooldown}>
          {busy ? "Please wait…" : creating ? "Create account" : "Sign in"}
          <ArrowRight aria-hidden="true" />
        </Button>
      </form>
    </section>
  )
}
