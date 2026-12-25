import { catalog } from '@/lib/catalog'
import { searchCatalog } from '@/lib/catalog-search'
import { CollectionView } from '../../collection-view'

export async function generateMetadata({ searchParams }: PageProps<'/browse'>) {
  const { text } = await searchParams
  if (text !== undefined)
    return { title: 'Search results | MaiPiano', robots: { index: false, follow: true } }

  return {
    title: 'Piano Sheet Music by Composer and Level | MaiPiano',
    description:
      'Find piano sheet music by Debussy, Beethoven, Chopin and more. Filter by playing level, preview the score and listen before you choose a piece.',
  }
}

export default async function BrowsePage({ searchParams }: PageProps<'/browse'>) {
  const { text } = await searchParams
  const query = ((Array.isArray(text) ? text[0] : text) ?? '').trim().slice(0, 120)
  if (!query) return <CollectionView view="browse" />

  const results = searchCatalog(catalog, query)
  return <CollectionView view="browse" search={{ query, results }} />
}
