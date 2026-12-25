import type { Metadata } from 'next'
import '@fontsource-variable/dm-sans'
import '@fontsource/instrument-serif/latin-400-italic.css'
import './globals.css'

const banner = {
  url: '/art/maipiano-share.jpg',
  width: 1200,
  height: 630,
  type: 'image/jpeg',
  alt: 'A grand piano in a field of purple flowers beside a mountain lake',
}

export const metadata: Metadata = {
  metadataBase: new URL('https://www.maipiano.com'),
  title: 'MaiPiano — Piano sheet music & transcription',
  description:
    'Find a score to play or turn your own piano recording into printable sheet music, MusicXML and MP3.',
  // Next fills in the title and description from each page, including individual scores.
  openGraph: {
    type: 'website',
    siteName: 'MaiPiano',
    url: './',
    images: [banner],
  },
  twitter: { card: 'summary_large_image', images: [banner] },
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
