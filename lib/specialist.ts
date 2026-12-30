import { readPerformance, type Performance } from './performance'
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

// Each section owns its onsets. One second of context on either side lets
// the detector see attacks and releases across the cut without double counting.
export async function inferSections(
  frames: number,
  rate: number,
  run: (offset: number, length: number) => Promise<Performance>,
) {
  if (frames <= 30 * rate) return run(0, frames)
  const count = Math.ceil(frames / (28 * rate))
  const parts: Performance[] = []
  let next = 0
  async function consume() {
    while (next < count) {
      const index = next++
      const start = Math.floor((index * frames) / count)
      const stop = Math.floor(((index + 1) * frames) / count)
      const offset = Math.max(0, start - rate)
      const length = Math.min(frames, stop + rate) - offset
      const result = await run(offset, length)
      const owns = (t: number) => t >= (start - offset) / rate && t < (stop - offset) / rate
      const shift = (t: number) => t + offset / rate
      parts[index] = {
        version: 1,
        notes: result.notes.filter((n) => owns(n.start)).map((n) => ({ ...n, start: shift(n.start) })),
        beats: result.beats.filter(owns).map(shift),
        pedals: result.pedals.filter(([a]) => owns(a)).map(([a, b]) => [shift(a), shift(b)]),
      }
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(3, count) }, consume))
  } finally {
    next = count
  }
  return readPerformance(
    {
      version: 1,
      notes: parts.flatMap((p) => p.notes),
      beats: parts.flatMap((p) => p.beats),
      pedals: parts.flatMap((p) => p.pedals),
    },
    frames / rate,
  )
}

export async function infer(
  pcm: ArrayBuffer,
  route: Specialist,
  rate: number,
  channels: number,
  key?: string,
) {
  const functionArn = process.env.PIANO_MODEL_ARN
  if (functionArn) {
    if (!key || rate !== 44100) throw new Error('Missing job selection')
    // Never forward the clip, owner metadata or an arbitrary URL as the invocation body.
    const { LambdaClient, InvokeCommand } = await import('@aws-sdk/client-lambda')
    const client = new LambdaClient({ region: 'us-west-2', maxAttempts: 1 })
    const abortSignal = AbortSignal.timeout(550000)
    const stride = channels * 2
    try {
      return await inferSections(pcm.byteLength / stride, rate, async (offset, length) => {
        const result = await client.send(
          new InvokeCommand({
            FunctionName: functionArn,
            InvocationType: 'RequestResponse',
            Payload: Buffer.from(
              JSON.stringify({
                key,
                route,
                channels,
                size: pcm.byteLength,
                offset: offset * stride,
                length: length * stride,
              }),
            ),
          }),
          { abortSignal },
        )
        if (result.FunctionError || result.StatusCode !== 200 || !result.Payload)
          throw new Error('Model invocation failed')
        return readPerformance(JSON.parse(new TextDecoder().decode(result.Payload)), length / rate)
      })
    } finally {
      client.destroy()
    }
  }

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
