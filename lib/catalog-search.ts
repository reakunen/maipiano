import type { Piece } from './catalog'

function words(value: string) {
  return (
    value
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  )
}

// Optimal string alignment distance counts a swap of adjacent letters as one edit.
function editDistance(a: string, b: string) {
  const rows = [Array.from({ length: b.length + 1 }, (_, j) => j)]
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    const prev = rows[i - 1]
    for (let j = 1; j <= b.length; j++) {
      const replace = prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, replace)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        row[j] = Math.min(row[j], rows[i - 2][j - 2] + 1)
    }
    rows.push(row)
  }
  return rows[a.length][b.length]
}

function matchCost(term: string, candidates: string[]) {
  if (candidates.some((word) => word.includes(term))) return 0
  // Keep short terms, musical keys and numbers literal.
  if (term.length < 4 || /\p{N}/u.test(term)) return Infinity
  const limit = term.length >= 8 ? 2 : 1
  let best = Infinity
  for (const word of candidates) {
    if (Math.abs(term.length - word.length) > limit) continue
    const distance = editDistance(term, word)
    if (distance === 1) return 1
    if (distance <= limit) best = distance
  }
  return best
}

export function searchCatalog(catalog: Piece[], query: string) {
  const terms = words(query)
  if (!terms.length) return []
  const matches: { piece: Piece; cost: number }[] = []
  for (const piece of catalog) {
    const candidates = words(piece.title + ' ' + piece.composer)
    let cost = 0
    for (const term of terms) {
      cost += matchCost(term, candidates)
      if (!Number.isFinite(cost)) break
    }
    if (Number.isFinite(cost)) matches.push({ piece, cost })
  }
  return matches.sort((a, b) => a.cost - b.cost).map(({ piece }) => piece)
}
