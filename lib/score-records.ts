import { gzipSync, gunzipSync } from 'node:zlib'
import { commit, drop, put, query } from './records'
import { namespace } from './storage'
import type { Upload } from './library'

type Stored = Upload & { generatedBy?: string; revision?: string }
type Part = { bytes: Uint8Array; count: number }
function partition(owner: string, file: string) {
  if (!file.startsWith(namespace(owner) + '/scores/')) throw new Error('Invalid score owner')
  return 'score#' + file
}
// Revisions are immutable. Bound each binary attribute below DynamoDB's
// 400 KiB item limit, including large editor imports with up to 24k notes.
export async function storeScore(owner: string, file: string, value: Stored) {
  const pk = partition(owner, file)
  const body = gzipSync(JSON.stringify(value))
  const size = 240 * 1024
  const count = Math.ceil(body.length / size)
  await commit(
    Array.from({ length: count }, (_, i) => {
      const write = put(pk, String(i).padStart(4, '0'), {
        bytes: body.subarray(i * size, (i + 1) * size),
        count,
      })
      write.Put!.ConditionExpression = 'attribute_not_exists(pk)'
      return write
    }),
  )
}
export async function loadScore(owner: string, file: string) {
  const parts = await query<Part>(partition(owner, file))
  if (!parts.length) return
  if (parts.some(({ sk, data }, i) => sk !== String(i).padStart(4, '0') || data.count !== parts.length))
    throw new Error('Incomplete revision')
  return JSON.parse(gunzipSync(Buffer.concat(parts.map((row) => row.data.bytes))).toString()) as Stored
}
export async function deleteScore(owner: string, file: string) {
  const pk = partition(owner, file)
  const rows = await query<Part>(pk)
  await commit(rows.map((row) => drop(pk, row.sk)))
}
