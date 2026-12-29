import { detect } from './detection'
import * as tf from '@tensorflow/tfjs'
import { quantize } from './quantize'
import type { DetectionInput, DetectionMessage } from './transcribe'

const send = (message: DetectionMessage) => self.postMessage(message)

class ModelAccessError extends Error {}

// TensorFlow uses this loader for the manifest and each relative weights file.
async function fetchModelAsset(url: string) {
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', mode: 'same-origin' })
  if (response.status === 401) throw new ModelAccessError('Sign in again to transcribe this recording.')
  if (response.status === 403)
    throw new ModelAccessError('Choose the recording you purchased or complete checkout first.')
  if (!response.ok) throw new ModelAccessError('Could not load the transcriber. Please try again.')
  return response
}

self.onmessage = async ({ data }: MessageEvent<DetectionInput>) => {
  try {
    await tf.ready()
    const model = tf.loadGraphModel('/api/transcribe/' + data.order + '/model.json', {
      fetchFunc: fetchModelAsset,
    })
    const events = await detect(data.mono, model, (progress) => send({ progress }))
    if (!events.length) {
      send({ error: 'No clear notes found. Try a recording with one instrument and less background noise.' })
      return
    }
    send({ progress: 0.96 })
    send(quantize(events, data.sample))
  } catch (error) {
    send({
      error:
        error instanceof ModelAccessError
          ? error.message
          : 'Could not analyze this recording. Reload and try a shorter clip.',
    })
  }
}
