import { useEffect, useState } from 'react'
import { ChevronDown, Monitor, Moon, Sun } from 'lucide-react'

const key = 'maipiano-theme'
type Preference = 'system' | 'dark' | 'light'

export function useTheme() {
  const [preference, setPreference] = useState<Preference>('system')

  useEffect(() => {
    function apply() {
      const value = document.documentElement.dataset.theme
      const mode = value === 'dark' || value === 'light' ? value : 'system'
      setPreference(mode)
    }
    function sync(event: StorageEvent) {
      if (event.key !== key && event.key !== null) return
      if (event.newValue === 'light' || event.newValue === 'dark')
        document.documentElement.dataset.theme = event.newValue
      else delete document.documentElement.dataset.theme
      apply()
    }
    apply()
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener('storage', sync)
    }
  }, [])

  function choose(mode: Preference) {
    if (mode === 'system') delete document.documentElement.dataset.theme
    else document.documentElement.dataset.theme = mode
    setPreference(mode)
    try {
      if (mode === 'system') localStorage.removeItem(key)
      else localStorage.setItem(key, mode)
    } catch {
      // Still usable in browsers that block persistent storage.
    }
  }
  const Icon = preference === 'system' ? Monitor : preference === 'dark' ? Moon : Sun
  return {
    selector: (
      <label className="theme-select">
        <Icon size={16} />
        <select
          aria-label="Theme"
          value={preference}
          onChange={(event) => choose(event.target.value as Preference)}
        >
          <option value="system">System</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
        <ChevronDown size={14} />
      </label>
    ),
  }
}
