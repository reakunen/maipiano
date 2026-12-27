import type { MetadataRoute } from 'next'
import { catalog } from '@/lib/catalog'
import { siteOrigin } from '@/lib/site'

export default function sitemap(): MetadataRoute.Sitemap {
  const paths = ['/', '/browse', '/transcribe', '/mp3-converter', ...catalog.map((piece) => '/scores/' + piece.id)]
  return paths.map((path) => ({ url: siteOrigin + path }))
}
