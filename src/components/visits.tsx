import { Fragment, useId, useState } from "react"
import { ArrowDownRight, ArrowUpRight, ChevronDown, List } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { VisitLog } from "@/lib/admin-api"

const details = [
  ["ip", "IP address"],
  ["country", "Country"],
  ["region", "Region"],
  ["city", "City"],
  ["device", "Device"],
  ["action", "Result"],
  ["blockReason", "Reason"],
  ["path", "Path"],
  ["query", "Query"],
  ["referer", "Referer"],
  ["ua", "User agent"],
  ["asn", "ASN"],
  ["asOrg", "Organization"],
] as const satisfies ReadonlyArray<readonly [keyof VisitLog, string]>

export function Visits({
  visits,
  state,
}: {
  visits: VisitLog[]
  state: "loading" | "error" | "ready"
}) {
  const id = useId()
  const [expanded, setExpanded] = useState<number>()
  if (!visits.length) {
    return (
      <div className="visit-empty" role="status">
        <span className="metric-icon">
          <List aria-hidden="true" />
        </span>
        <strong>
          {state === "loading"
            ? "Loading visits…"
            : state === "error"
              ? "Could not load visits."
              : "No visits to show yet."}
        </strong>
        <p>
          {state === "error"
            ? "Try refreshing the workspace."
            : state === "ready"
              ? "Recorded requests will appear here."
              : ""}
        </p>
      </div>
    )
  }

  return (
    <div className="table-scroll">
      <table className="visits-table" aria-label="Recorded visits">
        <thead>
          <tr>
            <th scope="col">Time</th>
            <th scope="col">Result</th>
            <th scope="col">Country</th>
            <th scope="col">Path</th>
            <th scope="col">
              <span className="sr-only">Details</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {visits.map((visit, index) => {
            const open = expanded === index
            const date = visit.ts ? new Date(visit.ts) : undefined
            const row = `${id}-visit-${index}`
            return (
              <Fragment key={row}>
                <tr>
                  <td>
                    {date ? (
                      <time dateTime={date.toISOString()}>
                        {date.toLocaleString()}
                      </time>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>
                    <span className="pill">
                      {visit.action === "offer" ? (
                        <ArrowUpRight aria-hidden="true" />
                      ) : visit.action === "safe" ? (
                        <ArrowDownRight aria-hidden="true" />
                      ) : null}
                      {visit.action || "—"}
                    </span>
                  </td>
                  <td>{visit.country || "—"}</td>
                  <td>
                    <span
                      className="visit-path mono"
                      title={visit.path || undefined}
                    >
                      {visit.path || "—"}
                    </span>
                  </td>
                  <td>
                    <Button
                      className="visit-toggle"
                      size="icon"
                      variant="ghost"
                      type="button"
                      aria-label={`${open ? "Hide" : "Show"} details for visit ${index + 1}`}
                      aria-expanded={open}
                      aria-controls={row}
                      onClick={() => setExpanded(open ? undefined : index)}
                    >
                      <ChevronDown aria-hidden="true" />
                    </Button>
                  </td>
                </tr>
                <tr id={row} hidden={!open} className="visit-detail">
                  <td colSpan={5}>
                    {open && (
                      <dl>
                        {details.map(([key, label]) => (
                          <div key={key}>
                            <dt>{label}</dt>
                            <dd>{visit[key] || "—"}</dd>
                          </div>
                        ))}
                      </dl>
                    )}
                  </td>
                </tr>
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
