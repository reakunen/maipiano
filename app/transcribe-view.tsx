'use client'

import { useShop } from './shop-context'
import styles from './transcription-offer.module.css'

export function TranscribeView() {
  const { transcription } = useShop()
  return (
    <section className={styles.page}>
      <h1>Transcribe audio</h1>
      <p>Turn a piano recording into a printable score, editable MusicXML and piano MP3.</p>
      <div className={styles.workspace}>{transcription}</div>
    </section>
  )
}
