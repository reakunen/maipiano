'use client'

import { useRouter } from 'next/navigation'
import { LibraryAccess, LibraryItem } from './library-access'
import ScoreEditor from './score-editor'
import { useShop } from './shop-context'

export function EditorView({ id }: { id?: string }) {
  const router = useRouter()
  const { saveCopy } = useShop()
  function close() {
    router.replace(id ? '/library/' + encodeURIComponent(id) : '/library')
  }
  return (
    <LibraryAccess editor>
      {id ? (
        <LibraryItem key={id} id={id} editing>
          {(source) => <ScoreEditor source={source} close={close} save={saveCopy} />}
        </LibraryItem>
      ) : (
        <ScoreEditor close={close} save={saveCopy} />
      )}
    </LibraryAccess>
  )
}
