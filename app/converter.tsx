'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowLeftRight,
  ChevronDown,
  CloudUpload,
  Download,
  FileMusic,
  Link2,
  LockKeyhole,
  Music2,
} from 'lucide-react'
import { referenceURL } from '@/lib/reference'
import {
  bitrates,
  convertMP3,
  decodeForMP3,
  formats,
  maxConverterMinutes,
  type MP3Options,
} from '@/lib/convert-mp3'
import { AudioTrimmer, timestamp } from './audio-trimmer'
import { WaveformSkeleton } from './skeletons'
import { useShop } from './shop-context'
import styles from './converter.module.css'

const defaults: MP3Options = { bitrate: 192, fadeIn: 0, fadeOut: 0 }
const fades = [0, 0.5, 1, 2, 3, 5]
const mb = (bytes: number) =>
  bytes < 1048576 ? Math.ceil(bytes / 1024) + ' KB' : (bytes / 1048576).toFixed(1) + ' MB'

function Wave() {
  return (
    <svg className={styles.wave} aria-hidden="true" viewBox="0 0 320 140" preserveAspectRatio="none">
      {[
        6, 12, 20, 14, 32, 46, 32, 16, 40, 66, 52, 26, 44, 86, 116, 72, 42, 58, 94, 130, 108, 66, 40, 62, 80,
        56, 28, 40, 26, 18, 10, 6,
      ].map((h, i) => (
        <rect key={i} x={i * 10 + 2} y={70 - h / 2} width={5} height={h} rx={2.5} />
      ))}
    </svg>
  )
}

export function Converter() {
  const { converterDraft, transcribeMP3, ready } = useShop()
  const [file, setFile] = useState(converterDraft?.file)
  const [audio, setAudio] = useState<AudioBuffer>()
  const [trim, setTrim] = useState(converterDraft?.trim)
  const [options, setOptions] = useState(defaults)
  const [name, setName] = useState('')
  const [result, setResult] = useState<Blob>()
  const [url, setURL] = useState('')
  const [progress, setProgress] = useState<number>()
  const [error, setError] = useState('')
  const [link, setLink] = useState(converterDraft?.reference ?? '')
  const [drag, setDrag] = useState(false)
  const ref = useRef<HTMLInputElement>(null)
  const abort = useRef<AbortController>(null)
  const busy = progress !== undefined
  useEffect(() => () => abort.current?.abort(), [])
  useEffect(() => {
    if (!file) return
    const controller = new AbortController()
    const { signal } = controller
    decodeForMP3(file, signal).then(
      (buffer) => {
        if (signal.aborted) return
        // The transcription decoder uses a different sample rate.
        setTrim((range) => range && { ...range, end: Math.min(range.end, buffer.duration) })
        setAudio(buffer)
      },
      (error) => {
        if (!signal.aborted) setError(error instanceof Error ? error.message : 'Could not read this file.')
      },
    )
    return () => controller.abort()
  }, [file])
  useEffect(() => {
    if (!result) return
    const href = URL.createObjectURL(result)
    setURL(href)
    return () => URL.revokeObjectURL(href)
  }, [result])
  function invalidate() {
    setResult(undefined)
    setURL('')
    if (audio) setError('')
  }
  function select(input?: File) {
    if (!input || busy || input === file) return
    invalidate()
    setTrim(undefined)
    setName('')
    setError('')
    setAudio(undefined)
    setFile(input)
  }
  async function convert() {
    if (!audio || busy) return
    const controller = new AbortController()
    abort.current = controller
    setError('')
    setProgress(0)
    try {
      const mp3 = await convertMP3(audio, trim, options, setProgress, controller.signal)
      if (!controller.signal.aborted) setResult(mp3)
    } catch (error) {
      if (!controller.signal.aborted)
        setError(error instanceof Error ? error.message : 'Could not convert this file.')
    } finally {
      setProgress(undefined)
    }
  }
  const reference = referenceURL(link.trim())
  const invalid = !!link.trim() && !reference
  const spotify = reference && /(^|\.)spotify\.(com|link)$/.test(new URL(reference).hostname)
  const seconds = trim ? trim.end - trim.start : (audio?.duration ?? 0)
  const downloadOnly = seconds > 5 * 60
  const suggested = (file?.name.replace(/\.[^.]+$/, '') || 'Audio') + (trim ? '-clip' : '')
  const filename =
    (name
      .trim()
      .replace(/\.mp3$/i, '')
      .replace(/[\\/:*?"<>|]/g, '-') || suggested) + '.mp3'
  function setting(key: keyof MP3Options, label: string, values: readonly number[]) {
    return (
      <label>
        {label}
        <span className={styles.field}>
          <select
            value={options[key]}
            aria-label={label}
            onChange={(e) => {
              invalidate()
              setOptions({ ...options, [key]: Number(e.target.value) })
            }}
          >
            {values.map((value) => (
              <option key={value} value={value}>
                {key === 'bitrate' ? value + ' kbps' : value ? value + ' s' : 'Off'}
              </option>
            ))}
          </select>
          <ChevronDown size={16} />
        </span>
      </label>
    )
  }
  return (
    <section className={styles.page}>
      <Link className={styles.back} href="/transcribe">
        <ArrowLeft size={16} /> Back to upload
      </Link>
      <div className={styles.heading}>
        <div>
          <h1>MP3 converter</h1>
          <p>Trim audio, add fades or extract a soundtrack from a video.</p>
        </div>
        <span>
          <LockKeyhole size={15} /> Your file stays on this device.
        </span>
      </div>
      <input
        hidden
        type="file"
        ref={ref}
        accept={formats}
        onChange={(e) => {
          select(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      <div
        className={styles.source}
        data-drag={drag}
        onDragOver={(e) => {
          e.preventDefault()
          if (!busy) setDrag(true)
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false)
        }}
        onDrop={(e) => {
          e.preventDefault()
          setDrag(false)
          select(e.dataTransfer.files[0])
        }}
      >
        {file ? (
          <div className={styles.file}>
            <FileMusic size={26} />
            <div>
              <strong title={file.name}>{file.name}</strong>
              <small>
                {mb(file.size)}
                {audio &&
                  ' · ' +
                    (audio.numberOfChannels === 2 ? 'Stereo' : 'Mono') +
                    ' · ' +
                    timestamp(audio.duration)}
              </small>
            </div>
            <button className="btn secondary" disabled={busy} onClick={() => ref.current?.click()}>
              <ArrowLeftRight size={15} /> Replace
            </button>
          </div>
        ) : (
          <button className={styles.drop} onClick={() => ref.current?.click()}>
            <Wave />
            <span>
              <strong>Drop audio or video here</strong>
              <small>MP3, WAV, M4A, AAC, FLAC, OGG, MP4, MOV or WebM</small>
              <small>Up to 100 MB and {maxConverterMinutes} minutes</small>
              <span className="btn primary">
                <CloudUpload size={19} /> Choose a file
              </span>
            </span>
            <Wave />
          </button>
        )}
        {audio ? (
          <div inert={busy}>
            <AudioTrimmer
              audio={audio}
              trim={trim}
              onTrim={(range) => {
                invalidate()
                setTrim(range)
              }}
              converter={{ ...options, busy }}
            />
          </div>
        ) : file && !error ? (
          <WaveformSkeleton />
        ) : null}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </div>
      <fieldset className={styles.settings} disabled={busy}>
        <legend>Export settings</legend>
        <div className={styles.fields}>
          <label>
            File name
            <span className={styles.field}>
              <input
                aria-label="File name"
                placeholder={suggested}
                maxLength={120}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
              <span>.mp3</span>
            </span>
          </label>
          {setting('bitrate', 'Bitrate', bitrates)}
          {setting('fadeIn', 'Fade in', fades)}
          {setting('fadeOut', 'Fade out', fades)}
        </div>
      </fieldset>
      <div className={styles.bottom}>
        <div className={styles.reference}>
          <label className={styles.field}>
            <Link2 size={17} />
            <input
              type="url"
              aria-label="Optional reference link"
              placeholder="Spotify or YouTube link (optional)"
              value={link}
              onChange={(e) => setLink(e.target.value)}
            />
          </label>
          <small aria-live="polite">
            {invalid ? (
              'Enter a valid HTTPS link to Spotify or YouTube.'
            ) : !reference ? (
              'Links are bookmarks for sheet music. Conversion uses your file.'
            ) : file ? (
              <>
                The {spotify ? 'Spotify' : 'YouTube'} link is a bookmark. Conversion uses the selected file.
              </>
            ) : spotify ? (
              'Spotify links are bookmarks only. Choose your original recording above to make an MP3.'
            ) : (
              <>
                Your own upload? Download the MP4 from{' '}
                <a href="https://studio.youtube.com/" target="_blank" rel="noopener noreferrer">
                  YouTube Studio
                </a>{' '}
                and choose it above.
              </>
            )}
          </small>
        </div>
        <div className={styles.export}>
          {seconds > 0 && (
            <div className={styles.summary}>
              <strong>{timestamp(seconds)}</strong>
              <small>{result ? mb(result.size) : '≈ ' + mb(seconds * options.bitrate * 125)}</small>
            </div>
          )}
          <div className={styles.buttons}>
            {busy ? (
              <>
                <small role="status">Converting · {Math.round(progress * 100)}%</small>
                <progress value={progress} max={1} />
                <button className="inline-link" onClick={() => abort.current?.abort()}>
                  Cancel conversion
                </button>
              </>
            ) : result && url ? (
              <>
                <a className="btn primary full" href={url} download={filename}>
                  <Download size={18} /> Download MP3
                </a>
                {!downloadOnly && (
                  <button
                    className="inline-link"
                    disabled={invalid || !ready}
                    onClick={() =>
                      transcribeMP3(new File([result], filename, { type: result.type }), link.trim())
                    }
                  >
                    <Music2 size={16} /> Use MP3 for sheet music
                  </button>
                )}
              </>
            ) : (
              <button className="btn primary full" disabled={!audio} onClick={convert}>
                {trim ? 'Convert clip to MP3' : 'Convert to MP3'}
              </button>
            )}
          </div>
          {downloadOnly && (
            <small className={styles.limit}>
              For sheet music, trim to 5 minutes or less. You can download the full selection.
            </small>
          )}
        </div>
      </div>
    </section>
  )
}
