import type { PlayingLevel, Score } from './score'

export type Sheet = {
  id: string
  title: string
  composer: string
  level?: PlayingLevel
  format: 'pdf' | 'musicxml'
  pages?: number
  published: boolean
  created: number
}
export type SheetDetail = { sheet: Sheet; mine: boolean; score?: Score }
export const isSheetId = (id: string) => /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)
export const sheetLimit = 100
export const pageLimit = 16
export const uploadBytes = 4_000_000
export const sheetAsset = (id: string, asset: 'cover' | 'pdf') =>
  '/api/sheets?id=' + encodeURIComponent(id) + '&asset=' + asset
