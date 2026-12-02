import { Moon, Sun } from "lucide-react"
import { useTheme } from "@/components/theme-provider"

export function ThemeToggle() {
  const { theme, setTheme } = useTheme()
  const Icon = theme === "dark" ? Moon : Sun
  return (
    <label className="theme-control">
      <Icon aria-hidden="true" />
      <select
        aria-label="Appearance"
        value={theme}
        onChange={(event) => {
          const value = event.target.value
          setTheme(value === "dark" || value === "light" ? value : "system")
        }}
      >
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </label>
  )
}
