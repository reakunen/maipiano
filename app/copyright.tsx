import { useEffect, useState } from 'react'

export function Copyright() {
  // Static builds can outlive the year they were generated in.
  const [year, setYear] = useState<number>()
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    function update() {
      const now = new Date()
      setYear(now.getFullYear())
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
      timer = setTimeout(update, midnight.getTime() - now.getTime())
    }
    update()
    return () => clearTimeout(timer)
  }, [])
  return <span>© {year} MaiPiano.com</span>
}
