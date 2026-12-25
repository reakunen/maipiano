// node --import tsx scripts/practice-audio.mjs
// Low-bitrate listening copies for the two free Letter editions (see private/scores/README.md).
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { renderMp3 } from '../lib/piano.ts'

await mkdir('public/practice', { recursive: true })
for (const id of ['fur-elise', 'clair-de-lune']) {
  const { bpm, notes } = JSON.parse(await readFile('private/scores/' + id + '.json', 'utf8'))
  const blob = await renderMp3(
    {
      bpm,
      notes: notes.map(([start, pitch, length, velocity]) => ({
        start: start / 8,
        pitch,
        duration: length / 8,
        velocity: velocity / 127,
      })),
    },
    Infinity,
    64,
  )
  await writeFile('public/practice/' + id + '.mp3', new Uint8Array(await blob.arrayBuffer()))
}
