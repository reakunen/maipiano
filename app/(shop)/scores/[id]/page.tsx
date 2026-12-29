import { SheetReader } from '../../../sheet-reader'
import { notFound } from 'next/navigation'
import { isSheetId } from '@/lib/sheets'
import { catalog } from '@/lib/catalog'
import { ScoreView } from '../../../score-view'

type Props = { params: Promise<{ id: string }> }

async function getPiece({ params }: Props) {
  const { id } = await params
  if (isSheetId(id)) return id
  return catalog.find((piece) => piece.id === id) ?? notFound()
}

export async function generateMetadata(props: Props) {
  const piece = await getPiece(props)
  if (typeof piece === 'string')
    return { title: 'Sheet music | MaiPiano', robots: { index: false, follow: false } }
  return {
    title: piece.title + ' by ' + piece.composer + ' – Piano Sheet Music | MaiPiano',
    description: `Preview ${piece.title} by ${piece.composer} in ${piece.key}. Listen and follow the notes on this ${piece.pages}-page score for ${piece.level.toLowerCase()} pianists.`,
  }
}

export default async function ScorePage(props: Props) {
  const piece = await getPiece(props)
  if (typeof piece === 'string') return <SheetReader key={piece} id={piece} />
  return <ScoreView key={piece.id} piece={piece} />
}
