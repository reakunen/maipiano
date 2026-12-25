import { CollectionView } from '../../collection-view'

export const metadata = {
  title: 'Favorites | MaiPiano',
  robots: { index: false, follow: false },
}

export default function FavoritesPage() {
  return <CollectionView view="favorites" />
}
