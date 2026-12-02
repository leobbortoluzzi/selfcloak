import { useEffect, useState, type FormEvent } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

import {
  adminApi,
  errorMessage,
  type AdminConfig,
  type Platform,
} from "@/lib/admin-api"
import { buildTrackingUrl } from "../../worker/tracking"
import { MAX_OPENPAGE_BYTES } from "../../worker/validation"

export function Security({
  revision,
  configError,
  onSaved,
}: {
  revision?: number
  configError: string
  onSaved: (revision: number) => void
}) {
  const [error, setError] = useState("")
  const [success, setSuccess] = useState(false)
  const [busy, setBusy] = useState(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || revision === undefined) return
    const form = event.currentTarget
    const fields = new FormData(form)
    const current = String(fields.get("current"))
    const newPassword = String(fields.get("newPassword"))
    if (newPassword !== fields.get("confirm")) {
      setError("Passwords do not match.")
      return
    }
    setError("")
    setSuccess(false)
    setBusy(true)
    try {
      const result = await adminApi<{ revision: number }>("password", {
        method: "POST",
        body: { current, newPassword, revision },
      })
      onSaved(result.revision)
      form.reset()
      setSuccess(true)
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="settings-form" onSubmit={submit}>
      <div className="settings-card">
        <h2>Change password</h2>
        <p>Update the password for your administrator account.</p>
        {(error || configError) && (
          <div className="error" role="alert">
            {error || configError}
          </div>
        )}
        {success && (
          <div className="success" role="status">
            Password updated.
          </div>
        )}
        <label className="field-label">
          Current password
          <Input
            name="current"
            type="password"
            autoComplete="current-password"
            required
          />
        </label>
        <label className="field-label">
          New password
          <Input
            name="newPassword"
            type="password"
            autoComplete="new-password"
            minLength={8}
            required
          />
        </label>
        <label className="field-label">
          Confirm new password
          <Input
            name="confirm"
            type="password"
            autoComplete="new-password"
            minLength={8}
            required
          />
        </label>
      </div>
      <Button type="submit" disabled={busy || revision === undefined}>
        {busy ? "Updating…" : "Update password"}
      </Button>
    </form>
  )
}

export function Openpage() {
  const [type, setType] = useState<"safe" | "offer">("safe")
  const [html, setHtml] = useState("")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  const [success, setSuccess] = useState("")
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    const controller = new AbortController()
    adminApi<{ html: string }>(`openpage?type=${type}`, {
      signal: controller.signal,
    })
      .then((result) => {
        if (!controller.signal.aborted) {
          setHtml(result.html)
          setPending(false)
          setError("")
          setLoading(false)
        }
      })
      .catch((reason) => {
        if (!controller.signal.aborted) {
          setHtml("")
          setPending(false)
          setError(errorMessage(reason))
          setLoading(false)
        }
      })
    return () => controller.abort()
  }, [type, revision])
  async function upload(file: File | undefined) {
    if (!file || busy || loading) return
    if (file.size > MAX_OPENPAGE_BYTES) {
      setError("File too large (max 1.9 MB UTF-8).")
      return
    }
    setBusy(true)
    try {
      const content = await file.text()
      if (new TextEncoder().encode(content).byteLength > MAX_OPENPAGE_BYTES)
        throw new Error("File too large (max 1.9 MB UTF-8).")
      setHtml(content)
      setPending(true)
      setError("")
      setSuccess("")
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setBusy(false)
    }
  }
  async function save() {
    if (!pending || busy) return
    setBusy(true)
    setError("")
    try {
      await adminApi(`openpage?type=${type}`, {
        method: "POST",
        body: { html },
      })
      setPending(false)
      setSuccess("Openpage saved.")
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setBusy(false)
    }
  }
  function switchType(next: "safe" | "offer") {
    if (next === type || busy || loading) return
    if (
      pending &&
      !window.confirm("Discard the selected file and switch drafts?")
    )
      return
    setHtml("")
    setPending(false)
    setSuccess("")
    setLoading(true)
    setType(next)
  }
  return (
    <div className="settings-form">
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      {success && (
        <div className="success" role="status">
          {success}
        </div>
      )}
      <div
        className="settings-card"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault()
          if (!busy && !loading) void upload(event.dataTransfer.files[0])
        }}
      >
        <h2>Draft</h2>
        <p>Save two independent HTML drafts for private preview.</p>
        <div className="tool-buttons">
          <Button
            type="button"
            disabled={busy || loading}
            variant={type === "safe" ? "default" : "outline"}
            onClick={() => switchType("safe")}
          >
            First draft
          </Button>
          <Button
            type="button"
            disabled={busy || loading}
            variant={type === "offer" ? "default" : "outline"}
            onClick={() => switchType("offer")}
          >
            Second draft
          </Button>
        </div>
        <label className="field-label">
          Choose HTML file
          <Input
            disabled={busy || loading}
            type="file"
            accept=".html,.htm"
            onChange={(event) => {
              void upload(event.target.files?.[0])
              event.target.value = ""
            }}
          />
        </label>
        {loading && <p>Loading current page…</p>}
      </div>
      {html && (
        <div className="settings-card">
          <h2>Preview</h2>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              const escaped = html
                .replaceAll("&", "&amp;")
                .replaceAll('"', "&quot;")
                .replaceAll("<", "&lt;")
              const url = URL.createObjectURL(
                new Blob(
                  [
                    `<!doctype html><iframe sandbox="allow-scripts allow-forms allow-popups" style="position:fixed;inset:0;width:100%;height:100%;border:0" srcdoc="${escaped}"></iframe>`,
                  ],
                  { type: "text/html" }
                )
              )
              window.open(url, "_blank", "noopener,noreferrer")
              setTimeout(() => URL.revokeObjectURL(url), 60000)
            }}
          >
            Open preview
          </Button>
          <p>
            {pending
              ? "Preview of the selected file; changes are not saved yet."
              : "Currently saved page."}
          </p>
          <iframe
            className="openpage-preview"
            title="Openpage preview"
            sandbox="allow-scripts allow-forms allow-popups"
            srcDoc={html}
          />
        </div>
      )}
      <div className="tool-buttons">
        <Button
          disabled={!pending || busy || loading}
          onClick={() => void save()}
        >
          {busy ? "Saving…" : "Save to D1"}
        </Button>
        <Button
          variant="outline"
          disabled={busy || loading}
          onClick={() => {
            if (
              !pending ||
              window.confirm("Discard the selected file and reload?")
            ) {
              setPending(false)
              setSuccess("")
              setLoading(true)
              setRevision((value) => value + 1)
            }
          }}
        >
          Load current
        </Button>
      </div>
    </div>
  )
}

type UtmsProps = {
  config?: AdminConfig
  configError: string
  platforms: Platform[]
  platformError: string
}

export function Utms({
  config,
  configError,
  platforms,
  platformError,
}: UtmsProps) {
  const [selected, setSelected] = useState("")
  const [format, setFormat] = useState("url")
  const [error, setError] = useState("")
  const [copied, setCopied] = useState(false)
  const alert = error || configError || platformError
  const platform = platforms.find((item) => item.key === selected)
  let url = ""
  let urlError = ""
  try {
    if (platform && config)
      url = buildTrackingUrl(config.campaign_url, platform.urlTemplate, format)
  } catch (reason) {
    urlError = errorMessage(reason)
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
    } catch (reason) {
      setError(errorMessage(reason))
    }
  }
  return (
    <div className="settings-form">
      {alert && (
        <div className="error" role="alert">
          {alert}
        </div>
      )}
      <div className="settings-card">
        <h2>Choose a platform</h2>
        <p>
          Generate a tracking link from your saved campaign URL and the selected
          template.
        </p>
        <div className="tool-buttons">
          {platforms.map((item) => (
            <Button
              type="button"
              key={item.key}
              variant={selected === item.key ? "default" : "outline"}
              onClick={() => {
                setSelected(item.key)
                setCopied(false)
              }}
            >
              {item.label}
            </Button>
          ))}
        </div>
        <label className="field-label">
          Copy format
          <select
            value={format}
            onChange={(event) => {
              setFormat(event.target.value)
              setCopied(false)
            }}
          >
            <option value="url">Full URL</option>
            <option value="suffix">Tracking suffix</option>
          </select>
        </label>
      </div>
      {platform && config && (
        <div className="settings-card">
          <h2>Tracking link</h2>
          <p>{platform.note}</p>
          {urlError && (
            <div className="error" role="alert">
              {urlError}
            </div>
          )}
          {!url && !urlError && (
            <p>Save the public campaign URL in Configuration first.</p>
          )}
          {url && (
            <>
              <pre className="tracking-output">{url}</pre>
              <Button
                type="button"
                variant="outline"
                onClick={() => void copy()}
              >
                {copied ? "Copied" : "Copy"}
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
