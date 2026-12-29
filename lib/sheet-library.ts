import { randomUUID } from 'node:crypto'
import { get, query, update, put, drop } from './records'
import { namespace, removeObject, sheetKey, writeSheetAsset } from './storage'
import { deleteScore, loadScore, storeScore } from './score-records'
import { sheetLimit, type Sheet } from './sheets'
import type { Score } from './score'

const directory = 'published-sheets'
type Listing = { owner: string; sheet: Sheet }
const shelf = (owner: string) => 'sheets#' + namespace(owner)
const notation = (owner: string, id: string) => namespace(owner) + '/scores/sheet-' + id

export async function mySheets(owner: string) {
  return (await get<Sheet[]>(shelf(owner)))?.data ?? []
}
export async function publicSheets() {
  return (await query<Listing>(directory)).map((row) => row.data.sheet).sort((a, b) => b.created - a.created)
}
export async function findSheet(id: string, viewer?: string): Promise<Listing | undefined> {
  const listing = (await get<Listing>(directory, id))?.data
  if (listing || !viewer) return listing
  const sheet = (await mySheets(viewer)).find((item) => item.id === id)
  if (sheet) return { owner: viewer, sheet }
}
export async function sheetScore({ owner, sheet }: Listing) {
  return (await loadScore(owner, notation(owner, sheet.id)))?.score
}

// The public row and owner list change together. Only the server chooses the ID
// and owner, and only uploads in this separate collection can be published.
function changeSheet<T>(owner: string, id: string, apply: (items: Sheet[]) => T) {
  return update<Sheet[], T>(
    shelf(owner),
    () => [],
    apply,
    (before, after) => {
      const sheet = after.find((item) => item.id === id)
      if (sheet?.published) return [put(directory, id, { owner, sheet })]
      return before.some((item) => item.id === id && item.published) ? [drop(directory, id)] : []
    },
  )
}

async function removeFiles(owner: string, sheet: Sheet) {
  await Promise.all([
    removeObject(sheetKey(owner, sheet.id, 'cover')),
    sheet.format === 'pdf'
      ? removeObject(sheetKey(owner, sheet.id, 'pdf'))
      : deleteScore(owner, notation(owner, sheet.id)),
  ])
}

export async function addSheet(
  owner: string,
  info: Pick<Sheet, 'title' | 'composer' | 'level' | 'published'>,
  cover: Buffer,
  content: { pdf: Buffer; pages: number } | { score: Score },
) {
  const id = randomUUID()
  const created = Date.now()
  const sheet: Sheet = {
    ...info,
    id,
    created,
    ...('score' in content
      ? { format: 'musicxml' as const }
      : { format: 'pdf' as const, pages: content.pages }),
  }
  if ((await mySheets(owner)).length >= sheetLimit) return
  try {
    if ('score' in content)
      await storeScore(owner, notation(owner, id), { id, created, score: content.score })
    else await writeSheetAsset(owner, id, 'pdf', content.pdf)
    await writeSheetAsset(owner, id, 'cover', cover)
    const saved = await changeSheet(owner, id, (items) => {
      if (items.length >= sheetLimit) return false
      items.unshift(sheet)
      return true
    })
    if (saved) return sheet
  } catch (error) {
    // An ambiguous transaction response must not remove a committed upload.
    if ((await mySheets(owner)).some((item) => item.id === id)) return sheet
    await removeFiles(owner, sheet)
    throw error
  }
  await removeFiles(owner, sheet)
}
export function setPublished(owner: string, id: string, published: boolean) {
  return changeSheet(owner, id, (items) => {
    const sheet = items.find((item) => item.id === id)
    if (sheet) sheet.published = published
    return sheet
  })
}
export async function removeSheet(owner: string, id: string) {
  const sheet = await changeSheet(owner, id, (items) => {
    const i = items.findIndex((item) => item.id === id)
    if (i >= 0) return items.splice(i, 1)[0]
  })
  if (!sheet) return false
  await removeFiles(owner, sheet)
  return true
}
