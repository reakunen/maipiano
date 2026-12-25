import { catalog } from '@/lib/catalog'
import { CollectionView } from '../../collection-view'

export const metadata = { title: 'Sheet Music | MaiPiano' }

function normalize(value: string) {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

export default async function BrowsePage({ searchParams }: PageProps<'/browse'>) {
  const { text } = await searchParams
  const query = ((Array.isArray(text) ? text[0] : text) ?? '').trim().slice(0, 120)
  if (!query) return <CollectionView view="browse" />

  const words = normalize(query).split(' ').filter(Boolean)
  const results = catalog.filter(({ title, composer }) => {
    const name = normalize(title + ' ' + composer)
    return words.length > 0 && words.every((word) => name.includes(word))
  })
  return <CollectionView view="browse" search={{ query, results }} />
}
