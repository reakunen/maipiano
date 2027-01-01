// Preloaded only into the account test's Next server. Keep all test audio local.
import assert from 'node:assert/strict'

const original = globalThis.fetch
let calls = 0
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input)
  if (url.origin === 'http://127.0.0.1:1') {
    const request = new Request(input, init)
    assert.equal(request.headers.get('authorization'), 'Bearer ' + 'x'.repeat(32))
    assert.equal(request.headers.get('x-sample-rate'), '44100')
    const length =
      (await request.arrayBuffer()).byteLength / (2 * 44100 * Number(request.headers.get('x-channels')))
    assert.ok(length > 3.9)
    if (url.pathname === '/cover') {
      const beats = Array.from({ length: Math.floor(length * 2) }, (_, i) => i / 2)
      const notes = beats.flatMap((start, i) => {
        const event = (source, pitch, duration) => ({
          source, pitch, start, duration, confidence: 0.95, velocity: 0.8,
        })
        const melody = event('lead', 69 + i % 2, 0.5)
        return i % 2 || start + 1 > length
          ? [melody]
          : [melody, event('bass', 41, 1), event('harmony', 57, 1), event('harmony', 60, 1)]
      })
      return Response.json({ version: 1, beats, pedals: [], notes })
    }
    assert.equal(url.pathname, '/piano')
    return Response.json({
      version: 1,
      beats: [],
      pedals: [],
      notes: [
        { source: 'piano', pitch: 55, start: 0.05, duration: 0.8, confidence: 0.5, velocity: 0.8 },
        { source: 'piano', pitch: 55, start: length - 0.5, duration: 0.45, confidence: 0.9, velocity: 0.7 },
      ],
    })
  }
  if (url.hostname !== 'api.openai.com') return original(input, init)
  const request = new Request(input, init)
  assert.equal(request.headers.get('Authorization'), 'Bearer fixture-openai')
  assert.equal(url.pathname, '/v1/responses')
  const payload = await request.json()
  assert.equal(payload.store, false)
  assert.equal(payload.model, 'gpt-6.3-astra')
  const [audio] = payload.input[0].content
  assert.equal(audio.format.sample_rate, 22050)
  assert.match(audio.audio_url, /^data:audio\/pcm;base64,/)
  const bytes = Buffer.from(audio.audio_url.split(',')[1], 'base64').length
  if (calls === 0) assert.equal(bytes, 3.1 * 22050 * 2, 'only the trimmed selection should reach review')
  else assert.ok(bytes > 100000)
  assert.ok(!JSON.stringify(payload).includes('My test.mp3'))
  assert.equal(payload.text.format.strict, true)
  assert.equal(payload.text.format.schema.additionalProperties, false)
  assert.match(payload.instructions, calls === 0 ? /Reduce the mix/ : /One instrument plays alone/)
  if (++calls > 1) return Response.json({ error: { code: 'credit_balance_exhausted' } }, { status: 429 })
  assert.ok(!JSON.stringify(payload).includes('Test pianist'))
  assert.match(payload.input[0].content[1].text, /Hints .*: \[\[/)
  const text = JSON.stringify({
    meter: '3/8',
    bpm: 96,
    fifths: 0,
    pickup: false,
    notes: [
      [0, 8, 48, 64, 2],
      [0, 4, 64, 82, 1],
      [12, 4, 67, 78, 1],
      [32, 4, 60, 80, 1],
    ],
  })
  return Response.json({
    status: 'completed',
    output: [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text }] }],
  })
}
