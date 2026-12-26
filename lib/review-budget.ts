import { transcriptionLimits } from './hybrid-score'
import { updateJson } from './storage'

// Standard short-context Astra prices, in millionths of a dollar per token.
// https://developers.openai.com/api/docs/pricing#audio-understanding
const promptAllowance = 2048
const inputRate = 8
const outputRate = 40

// Round audio up to a whole second and the reservation up to a whole cent.
export function reviewCents(bytes: number) {
  const { seconds, hints, maxOutput } = transcriptionLimits(bytes)
  return Math.ceil(
    ((promptAllowance + seconds * 20 + hints * 12) * inputRate + maxOutput * outputRate) / 10000,
  )
}

export function reviewBudgetCents() {
  const dollars = Number(process.env.OPENAI_MONTHLY_BUDGET_USD ?? 90)
  return Number.isFinite(dollars) && dollars > 0 ? Math.floor(Math.min(100, dollars) * 100) : 0
}

type Usage = { reservedCents: number }
const empty = (): Usage => ({ reservedCents: 0 })

// Charge the estimate before contacting OpenAI, including concurrent workers.
// Keep the reservation on timeout or interruption when billing is uncertain.
export async function reserveReview(bytes: number, now = new Date()) {
  const key = 'usage/openai/' + now.toISOString().slice(0, 7) + '.json'
  const amount = reviewCents(bytes)
  const budget = reviewBudgetCents()
  if (!budget) return null
  const accepted = await updateJson(key, empty, (usage) => {
    if (!Number.isSafeInteger(usage.reservedCents) || usage.reservedCents < 0)
      throw new Error('Invalid review budget record')
    if (usage.reservedCents + amount > budget) return false
    usage.reservedCents += amount
    return true
  })
  if (!accepted) return null
  // Only release a reservation if the provider explicitly rejected the request.
  let released = false
  return async () => {
    if (released) return
    released = true
    await updateJson(key, empty, (usage) => {
      if (!Number.isSafeInteger(usage.reservedCents) || usage.reservedCents < amount)
        throw new Error('Invalid review budget record')
      usage.reservedCents -= amount
    })
  }
}
