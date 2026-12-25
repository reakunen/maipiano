import styles from './skeletons.module.css'
import reader from './score-view.module.css'

export function Skeleton({ width = '100%', height = 14 }: { width?: string; height?: number }) {
  return <span aria-hidden="true" className={styles.block} style={{ width, height }} />
}

export function SheetSkeleton({
  full = false,
  continuation = false,
}: {
  full?: boolean
  continuation?: boolean
}) {
  return (
    <div
      className={(full ? styles.page : styles.sheet) + (continuation ? ' ' + styles.continuation : '')}
      aria-hidden="true"
    >
      {!continuation && <div className={styles.title} />}
      {!continuation && <div className={styles.composer} />}
      <div className={styles.staves} />
    </div>
  )
}

export function CardSkeletons() {
  return (
    <div className={'grid ' + styles.cards} aria-hidden="true">
      {[0, 1, 2, 3].map((index) => (
        <div key={index}>
          <div className="cover">
            <SheetSkeleton />
            <div className="cover-controls">
              <div className={styles.circle} />
              <Skeleton width="20%" />
            </div>
          </div>
          <div className={styles.caption}>
            <Skeleton width={index % 2 ? '56%' : '74%'} height={22} />
            <Skeleton width="46%" />
            <Skeleton width="32%" height={12} />
          </div>
        </div>
      ))}
    </div>
  )
}

export function ReaderSkeleton() {
  return (
    <div className={reader.layout} aria-busy="true" role="status" aria-label="Loading score">
      <div className={reader.reader}>
        <div className={reader.toolbar}>
          <div className={styles.circle} />
          <Skeleton width="24%" height={20} />
          <div className={styles.right}>
            <Skeleton height={28} />
          </div>
        </div>
        <div className={reader.stage}>
          <div className={reader.paper} style={{ maxWidth: 900 }}>
            <SheetSkeleton full />
          </div>
        </div>
      </div>
      <div className={reader.details}>
        <div className={styles.stack}>
          <Skeleton width="34%" />
          <Skeleton width="75%" height={40} />
          <Skeleton width="50%" height={18} />
          <Skeleton height={72} />
          <Skeleton height={44} />
          <Skeleton height={44} />
        </div>
      </div>
    </div>
  )
}

export function SettingsSkeleton() {
  return (
    <div className={styles.stack} aria-busy="true" role="status" aria-label="Loading score settings">
      <Skeleton height={212} />
      <div className={styles.row}>
        <Skeleton width="20%" />
        <Skeleton width="32%" />
      </div>
      <Skeleton width="min(180px, 60%)" height={32} />
      <div className={styles.fields}>
        {[0, 1, 2].map((index) => (
          <div className={styles.caption} key={index}>
            <Skeleton width="38%" />
            <Skeleton height={44} />
            <Skeleton width="80%" />
          </div>
        ))}
      </div>
      <div className={styles.row}>
        <Skeleton width="35%" />
        <Skeleton width="32%" height={48} />
      </div>
    </div>
  )
}

export function WaveformSkeleton() {
  return (
    <div className={styles.waveform} aria-busy="true" role="status" aria-label="Reading waveform">
      <div className={styles.row}>
        <div className={styles.circle} />
        <Skeleton width="20%" />
      </div>
      <div className={styles.bars} />
      <div className={styles.row}>
        <Skeleton width="15%" />
        <Skeleton width="15%" />
      </div>
    </div>
  )
}
