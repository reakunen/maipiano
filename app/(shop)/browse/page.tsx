import { catalog } from '@/lib/catalog'
import { searchCatalog } from '@/lib/catalog-search'
import { CollectionView } from '../../collection-view'

export const metadata = { title: 'Sheet Music | MaiPiano' }

export default async function BrowsePage({ searchParams }: PageProps<'/browse'>) {
  const { text } = await searchParams
  const query = ((Array.isArray(text) ? text[0] : text) ?? '').trim().slice(0, 120)
  if (!query) return <CollectionView view="browse" />

  const results = searchCatalog(catalog, query)
  return <CollectionView view="browse" search={{ query, results }} />
}
