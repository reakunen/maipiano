'use client'

import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { Suspense, useState, type RefObject } from 'react'
import { Clock3, Command, Search, X } from 'lucide-react'

type Props = {
  input: RefObject<HTMLInputElement | null>
  expanded: boolean
  owner: string | null | undefined
  onNavigate: () => void
}

function readRecent(key: string): string[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    if (Array.isArray(data))
      return data.filter((item) => typeof item === 'string' && item.trim() && item.length <= 120).slice(0, 5)
  } catch {}
  return []
}

function SearchForm({ input, expanded, owner, onNavigate, initial = '' }: Props & { initial?: string }) {
  const router = useRouter()
  const [draft, setDraft] = useState(initial)
  const [focused, setFocused] = useState(false)
  const [recent, setRecent] = useState<string[]>([])
  const storageKey = 'maipiano-searches-' + (owner ?? 'guest')
  const showRecent = focused && recent.length > 0

  function remember(items: string[]) {
    setRecent(items)
    if (owner === undefined) return
    try {
      if (items.length) localStorage.setItem(storageKey, JSON.stringify(items))
      else localStorage.removeItem(storageKey)
    } catch {
      // Storage can be disabled. Search still works.
    }
  }
  function submit(value: string) {
    const term = value.trim().replace(/\s+/g, ' ')
    if (term) {
      const previous = readRecent(storageKey).filter((item) => item.toLowerCase() !== term.toLowerCase())
      remember([term, ...previous].slice(0, 5))
    }
    setFocused(false)
    setDraft(term)
    input.current?.blur()
    onNavigate()
    router.push(term ? '/browse?text=' + encodeURIComponent(term) : '/browse')
  }

  return (
    <form
      className={'search ' + (expanded ? 'expanded' : '')}
      role="search"
      action="/browse"
      onSubmit={(event) => {
        event.preventDefault()
        submit(draft)
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          setDraft(initial)
          setFocused(false)
          input.current?.blur()
        }
        if (!showRecent || !['ArrowUp', 'ArrowDown'].includes(event.key)) return
        event.preventDefault()
        const choices = [
          input.current!,
          ...event.currentTarget.querySelectorAll<HTMLButtonElement>('.recent-term'),
        ]
        const current = choices.indexOf(event.target as HTMLInputElement)
        const next = current + (event.key === 'ArrowDown' ? 1 : -1)
        choices[(next + choices.length) % choices.length].focus()
      }}
    >
      <button className="search-submit" type="submit" aria-label="Submit search">
        <Search size={18} />
      </button>
      <input
        ref={input}
        name="text"
        enterKeyHint="search"
        autoComplete="off"
        maxLength={120}
        placeholder="Search sheet music"
        aria-label="Search sheet music"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onFocus={() => {
          if (owner !== undefined) setRecent(readRecent(storageKey))
          setFocused(true)
        }}
      />
      {draft ? (
        <button
          type="button"
          className="icon"
          onClick={() => {
            if (initial) submit('')
            else {
              setDraft('')
              input.current?.focus()
            }
          }}
          aria-label="Clear search"
        >
          <X size={16} />
        </button>
      ) : (
        <kbd aria-hidden="true">
          <Command size={12} />K
        </kbd>
      )}
      {showRecent && (
        <section
          className="recent-searches"
          aria-label="Recent searches"
          onMouseDown={(e) => e.preventDefault()}
        >
          <div>
            <strong>Recent searches</strong>
            <button
              type="button"
              className="clear-recent"
              onClick={() => {
                remember([])
                input.current?.focus()
              }}
            >
              Clear all
            </button>
          </div>
          {recent.map((term) => (
            <div key={term}>
              <button type="button" className="recent-term" onClick={() => submit(term)}>
                <Clock3 size={16} /> <span>{term}</span>
              </button>
              <button
                type="button"
                className="icon"
                aria-label={'Remove recent search ' + term}
                onClick={() => {
                  remember(recent.filter((item) => item !== term))
                  input.current?.focus()
                }}
              >
                <X size={16} />
              </button>
            </div>
          ))}
        </section>
      )}
    </form>
  )
}

function RoutedSearch(props: Props) {
  const pathname = usePathname()
  const params = useSearchParams()
  const initial = pathname === '/browse' ? (params.get('text') ?? '').trim().slice(0, 120) : ''
  return <SearchForm key={JSON.stringify([pathname, initial, props.owner])} {...props} initial={initial} />
}

export function CatalogSearch(props: Props) {
  return (
    <Suspense fallback={<SearchForm {...props} />}>
      <RoutedSearch {...props} />
    </Suspense>
  )
}
