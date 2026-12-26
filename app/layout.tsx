import type { Metadata } from 'next'
import '@fontsource-variable/dm-sans'
import '@fontsource/instrument-serif/latin-400.css'
import { siteOrigin } from '@/lib/site'
import { WebAnalytics } from './web-analytics'
import './globals.css'

const banner = {
  url: '/art/maipiano-share.jpg?v=2',
  width: 1200,
  height: 630,
  type: 'image/jpeg',
  alt: 'MaiPiano and an open score of Clair de Lune by Claude Debussy',
}

export const metadata: Metadata = {
  metadataBase: new URL(siteOrigin),
  alternates: { canonical: './' },
  title: 'MaiPiano — Piano Sheet Music & Audio Transcription',
  description:
    'Browse piano sheet music by composer and playing level, listen to previews, or turn your own piano recording into a printable PDF, MusicXML and MP3.',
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
      <body>
        {children}
        {process.env.VERCEL_ENV === 'production' && <WebAnalytics />}
      </body>
    </html>
  )
}
