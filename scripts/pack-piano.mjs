// Rebuild the Steinway B bank using the CC0 VCSL source WAVs in a local directory.
// node scripts/pack-piano.mjs <directory> (requires ffmpeg). Sources in public/credits.txt.
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'

const directory = process.argv[2]
const keys = [22, ...Array.from({ length: 21 }, (_, i) => 24 + i * 4)]
const seconds = 6
const samples = keys.map((key) => {
  const name = ['C', '', '', '', 'E', '', '', '', 'G#', '', 'A#'][key % 12] + (Math.floor(key / 12) - 1)
  const file = join(directory, 'JHPiano_NoSus_Close_' + name + '_vl3_rr1.wav')
  return execFileSync('ffmpeg', [
    '-loglevel',
    'error',
    '-i',
    file,
    '-t',
    String(seconds),
    '-af',
    'apad,afade=t=in:d=0.002,afade=t=out:st=5:d=1',
    '-ar',
    '32000',
    '-ac',
    '1',
    '-f',
    's16le',
    '-',
  ])
})
const mp3 = execFileSync(
  'ffmpeg',
  [
    '-loglevel',
    'error',
    '-ar',
    '32000',
    '-ac',
    '1',
    '-f',
    's16le',
    '-i',
    'pipe:0',
    '-b:a',
    '80k',
    '-c:a',
    'libmp3lame',
    '-f',
    'mp3',
    'pipe:1',
  ],
  { input: Buffer.concat(samples), maxBuffer: 3000000 },
)
writeFileSync('lib/steinway.json', JSON.stringify({ keys, seconds, mp3: mp3.toString('base64') }) + '\n')
