import counts from './rhythm-counts.json'

// Restore clipped releases in a steady mix. Keep at most a sixteenth of
// uncertainty and never bridge a long rest or run into the next onset.
export function writtenLength(start: number, gap: number, measured: number) {
  const rounded = Math.max(1, Math.round(measured * 4))
  const next = gap * 4
  if (next < 2 || next > 4 || !Number.isInteger(next) || !Number.isInteger(start * 4) || rounded >= next)
    return rounded / 4
  const prior = counts[(start * 4) % 4][next - 1]
  if (prior[rounded] < 12 || prior[rounded] < 3 * prior[rounded - 1]) return rounded / 4
  return measured * 4 >= rounded - 0.15 ? (rounded + 1) / 4 : rounded / 4
}
