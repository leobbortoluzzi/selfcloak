import type { Config, VisitLog } from "../../worker/types"

export type AdminConfig = Pick<Config, "revision" | "campaign_url">
export type { VisitLog }

export type Platform = {
  key: string
  label: string
  urlTemplate: string
  note: string
}

export const SESSION_EXPIRED = "selfcloak:session-expired"

export class AdminApiError extends Error {
  readonly status: number
  readonly sql?: string

  constructor(message: string, status: number, sql?: string) {
    super(message)
    this.status = status
    this.sql = sql
  }
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

export async function adminApi<Result>(
  path: string,
  {
    method = "GET",
    body,
    signal,
  }: { method?: string; body?: unknown; signal?: AbortSignal } = {}
): Promise<Result> {
  const response = await fetch(`/admin/api/${path}`, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    signal,
    ...(body !== undefined && {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  })
  const data = response.headers
    .get("Content-Type")
    ?.includes("application/json")
    ? await response.json()
    : null
  if (
    !signal?.aborted &&
    response.status === 401 &&
    data?.code === "SESSION_REQUIRED"
  ) {
    window.dispatchEvent(new Event(SESSION_EXPIRED))
  }
  if (!response.ok || data === null) {
    throw new AdminApiError(
      typeof data?.error === "string"
        ? data.error
        : `Request failed (${response.status})`,
      response.status,
      typeof data?.sql === "string" ? data.sql : undefined
    )
  }
  return data as Result
}
