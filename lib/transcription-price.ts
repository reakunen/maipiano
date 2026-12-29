// One purchase covers a single transcription of the recording.
export const transcriptionCents = 499
export const transcriptionPrice = '$' + (transcriptionCents / 100).toFixed(2)

export const monthlyCents = 1499
export const monthlyPrice = '$' + (monthlyCents / 100).toFixed(2)
export const monthlyLimit = 4
export type Membership = {
  active: boolean
  subscribed: boolean
  remaining: number
  resets?: number
  canceling?: boolean
}
