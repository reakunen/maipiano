import { TranscribeView } from '../../transcribe-view'

export const metadata = {
  title: 'Transcribe Piano Audio to Sheet Music | MaiPiano',
  description:
    'Turn an MP3, WAV or M4A recording into piano sheet music. Trim your recording, select a playing level and download a printable PDF, editable MusicXML and piano MP3.',
}

export default function TranscribePage() {
  return <TranscribeView />
}
