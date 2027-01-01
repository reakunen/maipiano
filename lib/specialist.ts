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
  const rightEdges: Performance[] = []
  const seams: { cut: number; context: Performance }[] = []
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
      const move = <T extends Performance['notes'][number]>(n: T) => ({ ...n, start: shift(n.start) })
      if (index + 1 < count) {
        const nearCut = (n: Performance['notes'][number]) =>
          shift(n.start) >= stop / rate && shift(n.start) < stop / rate + 0.04
        rightEdges[index] = {
          version: 1,
          beats: [],
          pedals: [],
          notes: result.notes.filter(nearCut).map(move),
          candidates: result.candidates?.filter(nearCut).map(move),
        }
      }
      if (index)
        seams[index] = {
          cut: start / rate,
          context: {
            version: 1,
            beats: [],
            pedals: [],
            notes: result.notes.filter((n) => !owns(n.start) && shift(n.start) < start / rate).map(move),
            candidates: result.candidates?.filter((n) => shift(n.start) < start / rate).map(move),
          },
        }
      parts[index] = {
        version: 1,
        notes: result.notes.filter((n) => owns(n.start)).map(move),
        candidates: result.candidates?.filter((n) => owns(n.start)).map(move),
        downbeats: result.downbeats?.filter(owns).map(shift),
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
  // A sustained note can run beyond the previous section's right context.
  // Extend only a clipped tail with continuous evidence from the overlap.
  function stitch<T extends Performance['notes'][number]>(select: (p: Performance) => T[] | undefined) {
    const joined: T[] = []
    for (const [index, part] of parts.entries()) {
      const incoming = select(part) ?? []
      if (index) {
        const { cut, context } = seams[index]
        const overlap = select(context) ?? []
        for (const note of joined) {
          const end = note.start + note.duration
          if (end < cut + 0.9) continue
          const same = (n: T) => n.pitch === note.pitch && n.source === note.source
          const continuation = overlap.find(
            (n) =>
              same(n) &&
              n.start + n.duration > end &&
              (Math.abs(n.start - note.start) <= 0.08 || (note.start < cut - 1 && n.start < cut - 0.88)),
          )
          if (!continuation) continue
          const next = incoming.filter(same).reduce((t, n) => Math.min(t, n.start), Infinity)
          note.duration = Math.min(continuation.start + continuation.duration, next) - note.start
        }
        // If both estimates land just outside their section, retain one
        // only when the two detectors agree on pitch and source.
        for (const a of select(rightEdges[index - 1]) ?? []) {
          const same = (n: T) =>
            Math.abs(n.start - a.start) <= 0.04 && n.pitch === a.pitch && n.source === a.source
          if (incoming.some(same) || joined.some(same)) continue
          const b = overlap.find(same)
          if (b) joined.push({ ...b, duration: Math.max(b.duration, a.start + a.duration - b.start) })
        }
        // Two estimates of one attack may straddle the ownership boundary.
        for (const n of incoming) {
          if (n.start >= cut + 0.04) continue
          const prior = joined.find(
            (a) => a.start >= n.start - 0.04 && a.pitch === n.pitch && a.source === n.source,
          )
          if (!prior) continue
          prior.duration = Math.max(prior.duration, n.start + n.duration - prior.start)
          prior.confidence = Math.max(prior.confidence, n.confidence)
          n.duration = 0
        }
      }
      for (const n of incoming) if (n.duration > 0) joined.push(n)
    }
    return joined
  }
  return readPerformance(
    {
      version: 1,
      notes: stitch((p) => p.notes),
      ...(parts.some((p) => p.candidates) ? { candidates: stitch((p) => p.candidates) } : {}),
      ...(parts.some((p) => p.downbeats) ? { downbeats: parts.flatMap((p) => p.downbeats ?? []) } : {}),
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
): Promise<Performance> {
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

  if (route === 'cover' && pcm.byteLength > 30 * rate * channels * 2) {
    const stride = 2 * channels
    return inferSections(pcm.byteLength / stride, rate, (offset, length) =>
      infer(pcm.slice(offset * stride, (offset + length) * stride), route, rate, channels),
    )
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
