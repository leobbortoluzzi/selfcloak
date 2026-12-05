import { useEffect, useState, type FormEvent } from "react"
import { AlertCircle, CheckCircle2, Clock3, Info, TriangleAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { adminApi, errorMessage } from "@/lib/admin-api"
import {
  RETENTION_BATCH_SIZE,
  RETENTION_MAX_DAYS,
  RETENTION_MIN_DAYS,
  type InstallationStatus,
  type RetentionStatus,
} from "../../worker/maintenance-contract"

type Check = {
  label: string
  detail: string
  status: string
  tone: "success" | "warning" | "error" | "info"
}

const icons = { success: CheckCircle2, warning: TriangleAlert, error: AlertCircle, info: Info }

function checksFor({ database }: InstallationStatus): Check[] {
  if (database.state === "missing") return [{
    label: "D1 binding", status: "Missing", tone: "error",
    detail: "In the Worker's Bindings settings, attach your D1 database as DB.",
  }]
  if (database.state === "unavailable") return [{
    label: "D1 connection", status: "Unavailable", tone: "error",
    detail: "Verify that the bound database still exists and that the Worker can use it. Then check again.",
  }]
  const { tables, visits } = database
  const missingTables = [
    !tables.visits && "visits",
    !tables.openpages && "HTML drafts",
    !tables.loginLimits && "login limits",
  ].filter(Boolean)
  const tablesReady = missingTables.length === 0
  return [
    { label: "D1 connection", status: "Connected", tone: "success", detail: "The Worker can read from the database bound as DB." },
    {
      label: "Database tables", status: tablesReady ? "Ready" : "Setup needed",
      tone: tablesReady ? "success" : "warning",
      detail: tablesReady
        ? "Storage for visits, HTML drafts and login limits is in place."
        : `Missing storage for ${missingTables.join(", ")}. Use Set up tables below.`,
    },
    {
      label: "Visit records",
      status: visits === "present" ? "Found" : visits === "empty" ? "No records yet" : "Table missing",
      tone: visits === "present" ? "success" : visits === "empty" ? "info" : "warning",
      detail: visits === "present" ? "Visit records are available in the panel."
        : visits === "empty" ? "The database is working. This panel does not collect new visits on its own."
          : "The visit table must exist before this panel can read any records.",
    },
  ]
}

function Timestamp({ value }: { value: number }) {
  const date = new Date(value)
  return <time dateTime={date.toISOString()}>{date.toLocaleString()}</time>
}

export function Installation({ status, error, busy, onSetup }: {
  status?: InstallationStatus
  error: string
  busy: boolean
  onSetup: () => void
}) {
  const database = status?.database
  const needsSetup = database?.state === "connected" && Object.values(database.tables).some((exists) => !exists)

  return (
    <section className="settings-card maintenance-card" aria-labelledby="installation-checks">
      <div className="section-heading">
        <div>
          <h2 id="installation-checks">Installation checks</h2>
          <p>Verify the database connection, storage tables and visit records.</p>
        </div>
        {status && <p className="maintenance-timestamp">Checked <Timestamp value={status.checkedAt} /></p>}
      </div>
      {error ? <div className="error" role="alert">{error}</div> : status ? (
        <ul className="diagnostic-list" aria-label="Installation checks">
          {checksFor(status).map(({ label, detail, status: verdict, tone }) => {
            const Icon = icons[tone]
            return (
              <li className="diagnostic-row" data-tone={tone} key={label}>
                <Icon aria-hidden="true" />
                <div><strong>{label}</strong><p>{detail}</p></div>
                <span>{verdict}</span>
              </li>
            )
          })}
        </ul>
      ) : <p role="status">Checking the database binding and tables…</p>}
      {needsSetup && (
        <Button type="button" variant="outline" disabled={busy} onClick={onSetup}>
          {busy ? "Setting up…" : "Set up tables"}
        </Button>
      )}
    </section>
  )
}

export function Retention() {
  const [record, setRecord] = useState<{ policy?: RetentionStatus; error?: string }>()
  const [enabled, setEnabled] = useState(false)
  const [days, setDays] = useState("30")
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string }>()
  const loading = !record
  const policy = record?.policy

  useEffect(() => {
    const controller = new AbortController()
    adminApi<RetentionStatus>("retention", { signal: controller.signal }).then((policy) => {
      if (controller.signal.aborted) return
      setRecord({ policy })
      setEnabled(policy.days !== null)
      setDays(String(policy.days ?? 30))
      setFeedback(undefined)
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setRecord({ error: errorMessage(error) })
    })
    return () => controller.abort()
  }, [])

  const nextDays = enabled ? Number(days) : null
  const changed = policy && nextDays !== policy.days

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || loading || !policy || !changed) return
    setBusy(true)
    setFeedback(undefined)
    try {
      const updated = await adminApi<RetentionStatus>("retention", {
        method: "POST", body: { days: nextDays, revision: policy.revision },
      })
      setRecord({ policy: updated })
      setFeedback({ kind: "success", text: updated.days === null ? "Automatic retention is off." : "Retention policy saved. It takes effect on the next scheduled run." })
    } catch (error) {
      setFeedback({ kind: "error", text: errorMessage(error) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="settings-card maintenance-card" aria-labelledby="retention-heading">
      <h2 id="retention-heading">Visit retention</h2>
      <p>Remove older visit records from D1 automatically. This never removes settings or HTML drafts.</p>
      {!policy && (loading
        ? <p role="status">Loading the retention policy…</p>
        : <div className="error" role="alert">{record?.error}</div>)}
      {policy && (
        <form className="retention-form" onSubmit={save}>
          <fieldset disabled={busy || loading || !!record?.error}>
            <label className="retention-option">
              <input type="checkbox" checked={enabled} onChange={(event) => { setEnabled(event.target.checked); setFeedback(undefined) }} />
              <span>Automatically delete older visits</span>
            </label>
            {enabled && <label className="field-label retention-days">
              Keep visits for (days)
              <Input type="number" min={RETENTION_MIN_DAYS} max={RETENTION_MAX_DAYS} step={1} required value={days} onChange={(event) => { setDays(event.target.value); setFeedback(undefined) }} />
            </label>}
            {enabled && <div className="notice"><AlertCircle aria-hidden="true" /> <span>Deleted records cannot be recovered from this panel.</span></div>}
          </fieldset>
          <div className="retention-run">
            <Clock3 aria-hidden="true" />
            <div>
              <strong>Hourly schedule</strong>
              <p>Runs at the start of the hour (UTC), up to {RETENTION_BATCH_SIZE.toLocaleString()} records per run.</p>
              {policy.lastRun ? (
                <p>
                  Last run <Timestamp value={policy.lastRun.at} /> · {policy.lastRun.status === "success"
                    ? `${policy.lastRun.deleted.toLocaleString()} deleted`
                    : <strong className="field-error">Failed. Check Workers logs.</strong>}
                </p>
              ) : <p>{policy.days === null ? "Automatic retention is off." : "Waiting for the first run."}</p>}
            </div>
          </div>
          {feedback && <div role={feedback.kind === "error" ? "alert" : "status"} className={feedback.kind}>{feedback.text}</div>}
          <Button type="submit" disabled={busy || loading || !changed}>{busy ? "Saving…" : "Save retention policy"}</Button>
        </form>
      )}
    </section>
  )
}
