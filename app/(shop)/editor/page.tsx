import { EditorView } from '../../editor-view'

export const metadata = {
  title: 'MusicXML editor | MaiPiano',
  robots: { index: false, follow: false },
}

export default async function EditorPage({ searchParams }: PageProps<'/editor'>) {
  const { score } = await searchParams
  const id = Array.isArray(score) ? score[0] : score
  return <EditorView key={id} id={id} />
}
