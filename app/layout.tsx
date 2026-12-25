import type { Metadata } from 'next'
import '@fontsource-variable/dm-sans'
import '@fontsource/instrument-serif/latin-400-italic.css'
import './globals.css'

export const metadata: Metadata = {
  title: 'MaiPiano.com — Piano sheet music & audio transcription',
  description:
    'Find piano sheet music or transcribe your own recording into a piano score. Download PDF, MusicXML and MP3 files.',
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Read only the appearance preference before first paint. CSS handles System. */}
        <script
          id="maipiano-theme"
          dangerouslySetInnerHTML={{
            __html: `try{const mode=localStorage.getItem('maipiano-theme');if(mode==='light'||mode==='dark')document.documentElement.dataset.theme=mode}catch{}`,
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  )
}
