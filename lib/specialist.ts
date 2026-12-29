import { readPerformance } from './performance'
import type { Specialist } from './notation'

export function inferenceEndpoint() {
  const url = process.env.PIANO_INFERENCE_URL
  const token = process.env.PIANO_INFERENCE_TOKEN
  if (!url || !token || token.length < 32) return
  if (!URL.canParse(url)) return
  const endpoint = new URL(url)
  if (endpoint.username || endpoint.password || endpoint.pathname !== '/' || endpoint.search || endpoint.hash)
    return
  if (
    endpoint.protocol !== 'https:' &&
    !(endpoint.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(endpoint.hostname))
  )
    return
  return { endpoint, token }
}

export async function infer(pcm: ArrayBuffer, route: Specialist, rate: number, channels: number) {
  const config = inferenceEndpoint()
  if (!config) throw new Error('Specialist unavailable')
  const response = await fetch(new URL('/' + route, config.endpoint), {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + config.token,
      'Content-Type': 'audio/pcm',
      'X-Sample-Rate': String(rate),
      'X-Channels': String(channels),
    },
    body: pcm,
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(240000),
  })
  if (!response.ok) throw new Error('Inference failed')
  return readPerformance(await response.json(), pcm.byteLength / (rate * channels * 2))
}
