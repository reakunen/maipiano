import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, CloudUpload, Download, FileMusic, Headphones, LockKeyhole, Music2 } from 'lucide-react'
import { referenceURL } from '@/lib/reference'
import { convertMP3, decodeForMP3, formats } from '@/lib/convert-mp3'
import type { Trim } from '@/lib/transcribe'
import { AudioTrimmer } from './audio-trimmer'
import { WaveformSkeleton } from './skeletons'
import styles from './transcription-offer.module.css'

export function Converter({
  onUse,
  initialLink,
  initialFile,
  initialTrim,
  inline = false,
}: {
  onUse: (file?: File, link?: string) => void
  initialLink: string
  initialFile?: File
  initialTrim?: Trim
  inline?: boolean
}) {
  const [file, setFile] = useState(initialFile)
  const [audio, setAudio] = useState<AudioBuffer>()
  const [trim, setTrim] = useState(initialTrim)
  const [result, setResult] = useState<File>()
  const [url, setURL] = useState('')
  const [progress, setProgress] = useState<number>()
  const [error, setError] = useState('')
  const [link, setLink] = useState(initialLink)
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
        // Transcribe decodes at 22.05 kHz, so its final sample can round past this buffer.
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
  function changeTrim(range?: Trim) {
    setTrim(range)
    setResult(undefined)
    setURL('')
    setError('')
  }
  function select(input?: File) {
    if (!input || busy || input === file) return
    changeTrim()
    setAudio(undefined)
    setFile(input)
  }
  async function convert() {
    if (!file || !audio || busy) return
    const controller = new AbortController()
    abort.current = controller
    setError('')
    setProgress(0)
    try {
      const mp3 = await convertMP3(file.name, audio, trim, setProgress, controller.signal)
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
  return (
    <div className={styles.converter}>
      {inline ? (
        <>
          <button className={styles.back} disabled={busy} onClick={() => onUse(undefined, link.trim())}>
            <ArrowLeft size={16} /> Back to upload
          </button>
          <h1>MP3 converter</h1>
        </>
      ) : (
        <>
          <div className="eyebrow">
            <Headphones size={16} />
            Audio tools
          </div>
          <h2 id="dialog-heading">MP3 converter</h2>
        </>
      )}
      <p>Trim a clip or convert the whole file to a 192 kbps MP3.</p>
      <input
        hidden
        type="file"
        ref={ref}
        accept={formats}
        onChange={(event) => {
          select(event.target.files?.[0])
          event.target.value = ''
        }}
      />
      <button
        className={file ? 'drop ' + styles.converterFile : 'drop'}
        disabled={busy}
        onClick={() => ref.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          select(e.dataTransfer.files[0])
        }}
      >
        {file ? <FileMusic size={24} /> : <CloudUpload size={36} />}
        <strong>{file?.name ?? 'Choose a file or drop it here'}</strong>
        <small>{file ? 'Replace' : 'MP3, WAV, M4A, AAC, FLAC, OGG, MP4, MOV or WebM'}</small>
        {!file && <small>Up to 100 MB and 5 minutes</small>}
      </button>
      {audio ? (
        <div inert={busy}>
          <AudioTrimmer audio={audio} trim={trim} onTrim={changeTrim} editableTimes />
        </div>
      ) : file && !error ? (
        <WaveformSkeleton />
      ) : null}
      <div className="ref">
        <input
          type="url"
          aria-label="Optional reference link"
          placeholder="Spotify or YouTube reference link (optional)"
          value={link}
          onChange={(e) => setLink(e.target.value)}
        />
        <small aria-live="polite">
          {invalid ? (
            'Enter a valid HTTPS link to Spotify or YouTube.'
          ) : !reference ? (
            'Links are bookmarks for sheet music. Conversion uses the file above.'
          ) : file ? (
            <>The {spotify ? 'Spotify' : 'YouTube'} link is a bookmark. Conversion uses the selected file.</>
          ) : spotify ? (
            'Spotify links are bookmarks only. Choose your original recording above to make an MP3.'
          ) : (
            <>
              Your own YouTube upload? Open{' '}
              <a href="https://studio.youtube.com/" target="_blank" rel="noopener noreferrer">
                YouTube Studio
              </a>
              , go to Content and select Download from the video’s menu. Choose the MP4 above to convert it.
            </>
          )}
        </small>
      </div>
      <p className="note">
        <LockKeyhole size={16} />
        Your file stays on this device during conversion.
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {busy ? (
        <div className="conversion">
          <small role="status">
            {progress ? 'Converting · ' + Math.round(progress * 100) + '%' : 'Preparing MP3…'}
          </small>
          <progress value={progress || undefined} max={1} />
          <button className="btn secondary full" onClick={() => abort.current?.abort()}>
            Cancel conversion
          </button>
        </div>
      ) : result && url ? (
        <>
          <a className="btn primary full" href={url} download={result.name}>
            <Download size={18} />
            Download MP3
          </a>
          <button
            className="inline-link use-mp3"
            disabled={invalid}
            onClick={() => onUse(result, link.trim())}
          >
            <Music2 size={16} />
            Use MP3 for sheet music
          </button>
        </>
      ) : (
        <button className="btn primary full" disabled={!audio} onClick={convert}>
          {trim ? 'Convert clip to MP3' : 'Convert to MP3'}
        </button>
      )}
      {!inline && !busy && !result && (
        <button
          className="inline-link use-mp3"
          disabled={invalid}
          onClick={() => onUse(undefined, link.trim())}
        >
          Back to Upload audio
        </button>
      )}
    </div>
  )
}
