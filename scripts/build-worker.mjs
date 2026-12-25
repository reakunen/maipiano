import { copyFile } from 'node:fs/promises'
import { build } from 'esbuild'

await build({
  entryPoints: ['worker/review.ts'],
  outfile: 'dist/background/index.mjs',
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  banner: {
    js: "import {createRequire as createWorkerRequire} from 'node:module'; const require=createWorkerRequire(import.meta.url);",
  },
})
// Fontkit resolves the Unicode character table relative to import.meta.url.
await copyFile(new URL(import.meta.resolve('unicode-properties/data.trie')), 'dist/background/data.trie')
