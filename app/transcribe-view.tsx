'use client'

import { FileText, FileMusic, Headphones } from 'lucide-react'
import { useShop } from './shop-context'
import styles from './transcription-offer.module.css'

export function TranscribeView() {
  const { transcription } = useShop()
  return (
    <section className={styles.page}>
      <div className={styles.intro}>
        <div>
          <h1>Transcribe audio</h1>
          <p>Turn a solo piano recording into sheet music you can play and edit.</p>
        </div>
        <ul className={styles.formats} aria-label="Included formats">
          <li>
            <FileText size={17} />
            PDF
          </li>
          <li>
            <FileMusic size={17} />
            MusicXML
          </li>
          <li>
            <Headphones size={17} />
            MP3
          </li>
        </ul>
      </div>
      <div className={styles.workspace}>{transcription}</div>
    </section>
  )
}
