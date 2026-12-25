import { notFound } from 'next/navigation'
import { catalog } from '@/lib/catalog'
import { ScoreView } from '../../../score-view'

type Props = { params: Promise<{ id: string }> }

async function getPiece({ params }: Props) {
  const { id } = await params
  return catalog.find((piece) => piece.id === id) ?? notFound()
}

export async function generateMetadata(props: Props) {
  const piece = await getPiece(props)
  return {
    title: piece.title + ' by ' + piece.composer + ' | MaiPiano',
    description:
      piece.level + ' piano sheet music in ' + piece.key + '. View the score and listen to a preview.',
  }
}

export default async function ScorePage(props: Props) {
  const piece = await getPiece(props)
  return <ScoreView key={piece.id} piece={piece} />
}
