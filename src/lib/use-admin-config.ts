import { useEffect, useState } from "react"
import {
  adminApi,
  errorMessage,
  type AdminConfig,
  type Platform,
} from "./admin-api"

export function useAdminConfig() {
  const [config, setConfig] = useState<AdminConfig>()
  const [platforms, setPlatforms] = useState<Platform[]>([])
  const [configError, setConfigError] = useState("")
  const [platformError, setPlatformError] = useState("")

  useEffect(() => {
    const controller = new AbortController()
    const options = { signal: controller.signal }
    adminApi<AdminConfig>("config", options)
      .then((data) => {
        if (!controller.signal.aborted) setConfig(data)
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setConfigError(errorMessage(error))
      })
    adminApi<Platform[]>("platforms", options)
      .then((data) => {
        if (!controller.signal.aborted) setPlatforms(data)
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setPlatformError(errorMessage(error))
      })
    return () => controller.abort()
  }, [])

  return { config, setConfig, platforms, configError, platformError }
}
