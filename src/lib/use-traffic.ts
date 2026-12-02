import { useEffect, useState } from "react"
import { adminApi, errorMessage, type VisitLog } from "./admin-api"

export const LOG_PAGE_SIZE = 100

type Stats = {
  total: number
  offers: number
  safe: number
  topCountries: { country: string; count: number }[]
  topReasons: { reason: string; count: number }[]
}

export type DatabaseStatus = {
  configured: boolean
  connected?: boolean
  error?: string
  tables?: { visits: boolean; openpages: boolean }
}

type LogPage = { logs: VisitLog[]; count: number }
type Result = {
  key: string
  data: LogPage | null
  stats?: Stats
  error?: string
}

export function useTraffic(
  page: "overview" | "logs" | null,
  offset: number,
  refresh: number
) {
  const key = `${page}:${offset}:${refresh}`
  const [result, setResult] = useState<Result>()

  useEffect(() => {
    if (!page) return
    const controller = new AbortController()
    const options = { signal: controller.signal }
    const limit = page === "overview" ? 15 : LOG_PAGE_SIZE
    Promise.all([
      adminApi<LogPage>(`logs?limit=${limit}&offset=${offset}`, options),
      page === "overview"
        ? adminApi<{ stats: Stats }>("stats", options)
        : undefined,
    ])
      .then(([data, summary]) => {
        if (!controller.signal.aborted)
          setResult({ key, data, stats: summary?.stats })
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setResult({ key, data: null, error: errorMessage(error) })
      })
    return () => controller.abort()
  }, [key, offset, page])

  return result?.key === key ? result : undefined
}
