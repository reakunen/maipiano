import { LibraryScore } from '../../../library-score'

export const metadata = {
  title: 'My transcription | MaiPiano',
  robots: { index: false, follow: false },
}

export default async function TranscriptionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <LibraryScore key={id} id={id} />
}
