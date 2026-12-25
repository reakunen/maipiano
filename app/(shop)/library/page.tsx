import { CollectionView } from '../../collection-view'

export const metadata = {
  title: 'My Library | MaiPiano',
  robots: { index: false, follow: false },
}

export default function LibraryPage() {
  return <CollectionView view="library" />
}
