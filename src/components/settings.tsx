import { useState, type FormEvent } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { adminApi, errorMessage, type AdminConfig } from "@/lib/admin-api"

export function Settings({
  config,
  configError,
  onSaved,
}: {
  config?: AdminConfig
  configError: string
  onSaved: (config: AdminConfig) => void
}) {
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState("")

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!config || busy) return
    const form = new FormData(event.currentTarget)
    setError("")
    setSaved(false)
    setBusy(true)
    try {
      const next = await adminApi<{ config: AdminConfig }>("config", {
        method: "POST",
        body: {
          campaign_url: String(form.get("campaign_url") ?? ""),
          revision: config.revision,
        },
      })
      onSaved(next.config)
      setSaved(true)
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setBusy(false)
    }
  }

  if (!config)
    return (
      <p role={configError ? "alert" : "status"}>
        {configError || "Loading settings…"}
      </p>
    )
  return (
    <form
      className="settings-form"
      onSubmit={save}
      onChange={() => {
        setSaved(false)
        setError("")
      }}
    >
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      {saved && (
        <div className="success" role="status">
          Settings saved.
        </div>
      )}
      <div className="settings-card">
        <h2>Tracking link settings</h2>
        <p>
          Save an existing destination to use as the base for your UTM links.
        </p>
        <label className="field-label">
          Public campaign URL
          <Input
            name="campaign_url"
            type="url"
            defaultValue={config.campaign_url}
            placeholder="https://example.com/campaign"
            maxLength={8192}
          />
        </label>
      </div>
      <Button type="submit" disabled={busy}>
        {busy ? "Saving…" : "Save changes"}
      </Button>
    </form>
  )
}
