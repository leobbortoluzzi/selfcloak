import { useEffect, useRef, useState } from "react"
import {
  Activity,
  ArrowRight,
  Menu,
  X,
  ArrowDownRight,
  ArrowUpRight,
  Database,
  LayoutDashboard,
  List,
  LogOut,
  RefreshCw,
  Settings2,
  FileCode2,
  KeyRound,
  Link2,
  ServerCog,
  ShieldCheck,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { ThemeToggle } from "@/components/theme-toggle"
import { Visits } from "@/components/visits"
import { Settings } from "@/components/settings"
import { Openpage, Security, Utms } from "@/components/tools"
import { Installation, Retention } from "@/components/installation"
import type { InstallationStatus } from "../../worker/maintenance-contract"

import { adminApi, AdminApiError, errorMessage } from "@/lib/admin-api"
import { LOG_PAGE_SIZE, useTraffic } from "@/lib/use-traffic"
import { useAdminConfig } from "@/lib/use-admin-config"

const pages = {
  overview: {
    label: "Overview",
    icon: LayoutDashboard,
    description: "Review request records stored in your D1 database.",
  },
  logs: {
    label: "Visit logs",
    icon: List,
    description: "Inspect individual requests and their outcomes.",
  },
  configuration: {
    label: "Configuration",
    icon: Settings2,
    description: "Save the base URL used to build campaign links.",
  },
  utm: {
    label: "UTMs",
    icon: Link2,
    description: "Build links with campaign tracking parameters.",
  },
  openpage: {
    label: "Openpage",
    icon: FileCode2,
    description: "Upload and preview HTML files.",
  },
  installation: {
    label: "Installation",
    icon: ServerCog,
    description: "Check your Cloudflare setup and choose how long to keep visit records.",
  },
  security: {
    label: "Security",
    icon: KeyRound,
    description: "Manage access to the administrator account.",
  },
}
const groups = [
  { label: "Monitor", pages: ["overview", "logs"] },
  {
    label: "Configure",
    pages: ["configuration", "utm", "openpage"],
  },
  { label: "Administration", pages: ["installation", "security"] },
] as const

type Page = keyof typeof pages

export function Workspace({
  panelOnly,
  onSignedOut,
}: {
  panelOnly: boolean
  onSignedOut: () => void
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const menuButton = useRef<HTMLButtonElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const [page, setPage] = useState<Page>("overview")
  const [offset, setOffset] = useState(0)
  const [refresh, setRefresh] = useState(0)
  const [installation, setInstallation] = useState<{ refresh: number; data?: InstallationStatus; error?: string }>()
  const [databaseRefresh, setDatabaseRefresh] = useState(0)
  const [action, setAction] = useState<"setup" | "clear" | "logout">()
  const [error, setError] = useState("")
  const [setupSql, setSetupSql] = useState("")
  const [openpageVisited, setOpenpageVisited] = useState(false)
  const { config, setConfig, platforms, configError, platformError } =
    useAdminConfig()

  const trafficPage = page === "overview" || page === "logs" ? page : null
  const traffic = useTraffic(trafficPage, page === "logs" ? offset : 0, refresh)
  const stats = traffic?.stats
  const logs = traffic?.data?.logs ?? []
  const count = traffic?.data?.count ?? 0
  const adminBusy = action !== undefined

  useEffect(() => {
    const controller = new AbortController()
    adminApi<InstallationStatus>("installation", { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return
        setInstallation({ refresh: databaseRefresh, data })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setInstallation({ refresh: databaseRefresh, error: errorMessage(error) })
      })
    return () => controller.abort()
  }, [databaseRefresh])

  function navigate(next: Page) {
    setMenuOpen(false)
    if (next === page) return
    if (next === "logs") setOffset(0)
    if (next === "openpage") setOpenpageVisited(true)
    setError("")
    setPage(next)
    requestAnimationFrame(() => heading.current?.focus())
  }

  function refreshTraffic() {
    setRefresh((value) => value + 1)
  }

  function refreshStatus() {
    setDatabaseRefresh((value) => value + 1)
  }

  async function runAction(next: NonNullable<typeof action>) {
    if (adminBusy) return
    if (
      next === "clear" &&
      !window.confirm(
        "Permanently delete all visit logs? This cannot be undone."
      )
    )
      return
    setAction(next)
    setError("")
    try {
      if (next === "logout") {
        await adminApi("logout", { method: "POST" })
        onSignedOut()
      } else if (next === "setup") {
        setSetupSql("")
        await adminApi("db/setup", { method: "POST" })
        refreshStatus()
        refreshTraffic()
      } else {
        await adminApi("logs", { method: "DELETE" })
        setOffset(0)
        refreshTraffic()
        refreshStatus()
      }
    } catch (error) {
      if (next === "setup" && error instanceof AdminApiError)
        setSetupSql(error.sql ?? "")
      setError(errorMessage(error))
    } finally {
      setAction(undefined)
    }
  }

  function updateRevision(revision: number) {
    setConfig((current) =>
      current && revision > current.revision
        ? { ...current, revision }
        : current
    )
  }

  const checking = installation?.refresh !== databaseRefresh
  const database = installation?.data?.database
  const databaseError = installation?.error ?? ""
  const alert = error || (page !== "installation" && (databaseError || traffic?.error))
  const connection = checking ? "loading" : database?.state ?? "unavailable"
  const needsSetup = database?.state === "connected" && Object.values(database.tables).some((exists) => !exists)

  return (
    <div className="shell">
      <a className="skip-link" href="#workspace-main">
        Skip to content
      </a>
      <aside
        className="sidebar"
        onKeyDown={(event) => {
          if (menuOpen && event.key === "Escape") {
            setMenuOpen(false)
            menuButton.current?.focus()
          }
        }}
      >
        <div className="sidebar-head">
          <div className="logo">
            <span className="brand-mark">
              <ShieldCheck aria-hidden="true" />
            </span>
            <div>
              <strong>SelfCloak</strong>
              <small>Private workspace</small>
            </div>
          </div>
          <Button
            variant="outline"
            ref={menuButton}
            className="mobile-menu"
            type="button"
            aria-expanded={menuOpen}
            aria-controls="workspace-nav"
            onClick={() => setMenuOpen(!menuOpen)}
          >
            {menuOpen ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}{" "}
            Menu
          </Button>
        </div>
        <div id="workspace-nav" className="sidebar-body" data-open={menuOpen}>
          <nav aria-label="Workspace">
            {groups.map((group) => (
              <div key={group.label} className="nav-group">
                <p className="nav-label">{group.label}</p>
                {group.pages.map((item) => {
                  const { label, icon: Icon } = pages[item]
                  return (
                    <button
                      key={item}
                      type="button"
                      className={page === item ? "nav-active" : undefined}
                      aria-current={page === item ? "page" : undefined}
                      onClick={() => navigate(item)}
                    >
                      <Icon aria-hidden="true" /> {label}
                    </button>
                  )
                })}
              </div>
            ))}
          </nav>
          <div className="sidebar-bottom">
            <button
              type="button"
              className="logout"
              disabled={adminBusy}
              onClick={() => void runAction("logout")}
            >
              <LogOut aria-hidden="true" />{" "}
              {action === "logout" ? "Signing out…" : "Sign out"}
            </button>
          </div>
        </div>
      </aside>
      <main className="main" id="workspace-main">
        <header className="topbar">
          <div className="breadcrumb">
            <span>Workspace</span>
            <span aria-hidden="true" className="slash">
              /
            </span>
            <b>{pages[page].label}</b>
          </div>
          <div className="topbar-actions">
            <div className="status" data-connection={connection} role="status">
              <span aria-hidden="true" />
              {connection === "loading"
                ? "Checking D1…"
                : connection === "connected"
                  ? "D1 connected"
                  : connection === "missing"
                    ? "D1 not bound"
                    : "D1 unavailable"}
            </div>
            <ThemeToggle />
          </div>
        </header>
        <div className="content">
          <div className="page-header" data-page={page}>
            <div>
              <p className="eyebrow">
                {
                  groups.find((group) =>
                    group.pages.some((item) => item === page)
                  )?.label
                }
              </p>
              <h1 ref={heading} tabIndex={-1}>
                {pages[page].label}
              </h1>
              <p>{pages[page].description}</p>
            </div>
            {page === "installation" && (
              <Button disabled={adminBusy || checking} onClick={refreshStatus}>
                <RefreshCw aria-hidden="true" /> {checking ? "Checking…" : "Check again"}
              </Button>
            )}
            {(page === "overview" || page === "logs") && (
              <Button
                variant="outline"
                disabled={adminBusy}
                onClick={() => {
                  setError("")
                  refreshTraffic()
                  refreshStatus()
                }}
              >
                <RefreshCw /> Refresh
              </Button>
            )}
          </div>
          {panelOnly && page === "overview" && (
            <div className="panel-notice">
              <Database aria-hidden="true" />
              <span>
                <strong>Panel-only instance.</strong> Public traffic is disabled
                in this environment.
              </span>
            </div>
          )}
          {alert && (
            <div className="error" role="alert">
              {alert}
            </div>
          )}
          {page !== "installation" && !checking && database && (database.state !== "connected" || needsSetup) && (
            <div className="notice">
              <Database aria-hidden="true" />
              <span>{needsSetup ? "Database tables need setup." : "The database is unavailable."}</span>
              <Button variant="outline" onClick={() => navigate("installation")}>Open installation checks</Button>
            </div>
          )}
          {page === "installation" && (
            <div className="maintenance-stack">
              <Installation status={checking ? undefined : installation?.data} error={checking ? "" : databaseError} busy={adminBusy} onSetup={() => void runAction("setup")} />
              <Retention key={databaseRefresh} />
            </div>
          )}
          {setupSql && (
            <div className="settings-card">
              <h2>Manual database setup</h2>
              <p>Run this SQL in Cloudflare D1, then refresh.</p>
              <pre className="tracking-output">{setupSql}</pre>
              <Button
                variant="outline"
                onClick={() =>
                  void navigator.clipboard
                    .writeText(setupSql)
                    .catch(() =>
                      setError(
                        "Clipboard unavailable; select and copy the SQL manually."
                      )
                    )
                }
              >
                Copy SQL
              </Button>
            </div>
          )}
          {page === "overview" && (
            <>
              <div className="section-heading">
                <div>
                  <h2>Traffic summary</h2>
                  <p>Across all recorded requests</p>
                </div>
                <span className="live-badge">All time</span>
              </div>
              <div className="stats-grid">
                <Metric
                  label="Total visits"
                  value={stats?.total}
                  icon={<Activity />}
                />
                <Metric
                  label="Offer visits"
                  value={stats?.offers}
                  icon={<ArrowUpRight />}
                />
                <Metric
                  label="Safe visits"
                  value={stats?.safe}
                  icon={<ArrowDownRight />}
                />
              </div>
              <div className="charts">
                <Breakdown
                  title="Top countries"
                  subtitle="Where your visitors are coming from"
                  loading={!traffic}
                  unavailable={!!traffic?.error}
                  items={stats?.topCountries.map((item) => ({
                    label: item.country,
                    count: item.count,
                  }))}
                />
                <Breakdown
                  title="Block reasons"
                  subtitle="Reasons recorded in your visit logs"
                  loading={!traffic}
                  unavailable={!!traffic?.error}
                  items={stats?.topReasons.map((item) => ({
                    label: item.reason,
                    count: item.count,
                  }))}
                />
              </div>
            </>
          )}
          <div hidden={page !== "configuration"}>
            <Settings
              config={config}
              configError={configError}
              onSaved={(saved) =>
                setConfig((current) =>
                  !current || saved.revision >= current.revision
                    ? saved
                    : current
                )
              }
            />
          </div>
          {page === "utm" && (
            <Utms
              config={config}
              configError={configError}
              platforms={platforms}
              platformError={platformError}
            />
          )}
          {openpageVisited && (
            <div hidden={page !== "openpage"}>
              <Openpage />
            </div>
          )}
          {page === "security" && (
            <Security
              onSaved={updateRevision}
              revision={config?.revision}
              configError={configError}
            />
          )}
          {(page === "overview" || page === "logs") && (
            <section className="table-card">
              <div className="table-heading">
                <div>
                  <h2>
                    {page === "overview" ? "Recent activity" : "All visits"}
                  </h2>
                  <p>
                    {page === "overview"
                      ? "The latest requests recorded in D1"
                      : traffic?.data
                        ? `${count.toLocaleString()} recorded ${count === 1 ? "visit" : "visits"}`
                        : "Recorded traffic"}
                  </p>
                </div>
                {page === "overview" && (
                  <Button variant="ghost" onClick={() => navigate("logs")}>
                    View all <ArrowRight aria-hidden="true" />
                  </Button>
                )}
                {page === "logs" && (
                  <Button
                    variant="destructive"
                    disabled={adminBusy || count === 0}
                    onClick={() => void runAction("clear")}
                  >
                    Clear all logs
                  </Button>
                )}
              </div>
              <Visits
                key={`${page}:${offset}:${refresh}`}
                visits={logs}
                state={!traffic ? "loading" : traffic.error ? "error" : "ready"}
              />
              {page === "logs" && (
                <div className="pagination">
                  <Button
                    variant="outline"
                    disabled={offset === 0 || adminBusy}
                    onClick={() =>
                      setOffset(Math.max(0, offset - LOG_PAGE_SIZE))
                    }
                  >
                    Previous
                  </Button>
                  <span>Page {Math.floor(offset / LOG_PAGE_SIZE) + 1}</span>
                  <Button
                    variant="outline"
                    disabled={offset + LOG_PAGE_SIZE >= count || adminBusy}
                    onClick={() => setOffset(offset + LOG_PAGE_SIZE)}
                  >
                    Next
                  </Button>
                </div>
              )}
            </section>
          )}
          <footer className="workspace-footer">
            <span>SelfCloak</span>
            <span>Cloudflare Workers &amp; D1</span>
          </footer>
        </div>
      </main>
    </div>
  )
}

function Metric({
  label,
  value,
  icon,
}: {
  label: string
  value?: number
  icon: React.ReactNode
}) {
  return (
    <div className="metric">
      <div className="metric-top">
        <span>{label}</span>
        <span className="metric-icon" aria-hidden="true">
          {icon}
        </span>
      </div>
      <strong>{value === undefined ? "—" : value.toLocaleString()}</strong>
    </div>
  )
}

function Breakdown({
  title,
  subtitle,
  items,
  loading,
  unavailable,
}: {
  title: string
  subtitle: string
  items?: { label: string; count: number }[]
  loading: boolean
  unavailable: boolean
}) {
  const max = Math.max(1, ...(items || []).map((item) => item.count))
  return (
    <section className="breakdown">
      <h2>{title}</h2>
      <p>{subtitle}</p>
      {items?.length ? (
        <table className="ranking" aria-label={title}>
          <thead className="sr-only">
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Visits</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.label}>
                <th scope="row">{item.label}</th>
                <td>
                  <div className="rank-value">
                    <div className="track" aria-hidden="true">
                      <div style={{ width: `${(item.count / max) * 100}%` }} />
                    </div>
                    <strong>{item.count.toLocaleString()}</strong>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="empty-chart">
          {loading
            ? "Loading data…"
            : unavailable
              ? "Data unavailable."
              : "No data to display yet."}
        </p>
      )}
    </section>
  )
}
