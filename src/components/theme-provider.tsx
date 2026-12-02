import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react"

type Theme = "dark" | "light" | "system"
const ThemeContext = createContext<{
  theme: Theme
  setTheme: (theme: Theme) => void
} | null>(null)
const storageKey = "selfcloak-theme"

function readTheme(value: string | null): Theme {
  return value === "dark" || value === "light" ? value : "system"
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, updateTheme] = useState<Theme>(() => {
    try {
      return readTheme(localStorage.getItem(storageKey))
    } catch {
      return "system"
    }
  })
  function setTheme(next: Theme) {
    updateTheme(next)
    try {
      localStorage.setItem(storageKey, next)
    } catch {
      /* The setting still works for this page. */
    }
  }

  useEffect(() => {
    const scheme = window.matchMedia("(prefers-color-scheme: dark)")
    const apply = () =>
      document.documentElement.classList.toggle(
        "dark",
        theme === "dark" || (theme === "system" && scheme.matches)
      )
    const sync = (event: StorageEvent) => {
      if (event.key === storageKey) updateTheme(readTheme(event.newValue))
    }
    apply()
    if (theme === "system") scheme.addEventListener("change", apply)
    window.addEventListener("storage", sync)
    return () => {
      scheme.removeEventListener("change", apply)
      window.removeEventListener("storage", sync)
    }
  }, [theme])

  return (
    <ThemeContext.Provider value={{ theme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  )
}

export function useTheme() {
  const value = useContext(ThemeContext)
  if (!value) throw new Error("ThemeProvider is required")
  return value
}
