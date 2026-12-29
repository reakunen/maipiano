import { createHash } from 'node:crypto'
import { planAccess } from './membership'
import { paidOrders } from './orders'
import { storeMode } from './store'
import { transcriptionCents } from './transcription-price'

// Stripe sees a per-account identifier, never a filename or a reusable audio fingerprint.
export function transcriptionProduct(owner: string, digest: string) {
  if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error('Invalid recording')
  return {
    id:
      'transcription-' +
      createHash('sha256')
        .update(owner + ':' + digest)
        .digest('hex'),
    title: 'MaiPiano transcription',
    composer: 'One recording · One playing level',
    price: transcriptionCents / 100,
  }
}

async function grants(owner: string) {
  if (storeMode() !== 'stripe') return []
  const live = /^[sr]k_live_/.test(process.env.STRIPE_SECRET_KEY!)
  return (await paidOrders(owner, live)).filter((o) => o.piece.startsWith('transcription-'))
}
export async function paidTranscription(owner: string, digest: string) {
  if (!/^[a-f0-9]{64}$/.test(digest)) return
  const product = transcriptionProduct(owner, digest)
  return (await grants(owner)).find((o) => o.piece === product.id)
}
export async function paidScore(
  owner: string,
  id: string,
  action: 'model' | 'save' | 'prepare' | 'submit' = 'model',
  job?: string,
) {
  if ((await grants(owner)).some((o) => o.id === id)) return true
  return storeMode() === 'stripe' && planAccess(owner, id, action, job)
}
