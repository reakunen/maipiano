import { useEffect, useRef, useState } from 'react'
import { CloudUpload, Download, FileMusic, Headphones, LockKeyhole, Music2 } from 'lucide-react'
import { referenceURL } from '@/lib/reference'

export function Converter({
  onUse,
  initialLink,
}: {
  onUse: (file?: File, link?: string) => void
  initialLink: string
}) {
  const [file, setFile] = useState<File>()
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
    if (!result) return
    const href = URL.createObjectURL(result)
    setURL(href)
    return () => URL.revokeObjectURL(href)
  }, [result])
  function select(input?: File) {
    if (!input || busy) return
    setResult(undefined)
    setURL('')
    setError('')
    setFile(input)
  }
  async function convert() {
    if (!file || busy) return
    const controller = new AbortController()
    abort.current = controller
    setError('')
    setProgress(0)
    try {
      const { convertMP3 } = await import('@/lib/convert-mp3')
      const mp3 = await convertMP3(file, setProgress, controller.signal)
      setResult(mp3)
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
    <>
      <div className="eyebrow">
        <Headphones size={16} />
        Audio tools
      </div>
      <h2 id="dialog-heading">MP3 converter</h2>
      <p>Convert your own audio or video to a 192 kbps MP3.</p>
      <input
        hidden
        type="file"
        ref={ref}
        accept=".wav,.m4a,.aac,.flac,.ogg,.mp4,.mov,.webm"
        onChange={(event) => {
          select(event.target.files?.[0])
          event.target.value = ''
        }}
      />
      <button
        className="drop"
        disabled={busy}
        onClick={() => ref.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          select(e.dataTransfer.files[0])
        }}
      >
        {file ? <FileMusic size={36} /> : <CloudUpload size={36} />}
        <strong>{file?.name ?? 'Choose a file or drop it here'}</strong>
        <small>
          {file
            ? (file.size / 1048576).toFixed(2) + ' MB · Click to change'
            : 'WAV, M4A, AAC, FLAC, OGG, MP4, MOV or WebM'}
        </small>
        {!file && <small>Up to 100 MB and 5 minutes</small>}
      </button>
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
        Conversion runs on this device. Use only files you have permission to convert.
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {busy ? (
        <div className="conversion">
          <small role="status">
            {progress ? 'Converting · ' + Math.round(progress * 100) + '%' : 'Reading audio…'}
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
        <>
          <button className="btn primary full" disabled={!file} onClick={convert}>
            Convert to MP3
          </button>
          <button
            className="inline-link use-mp3"
            disabled={invalid}
            onClick={() => onUse(undefined, link.trim())}
          >
            Back to Upload audio
          </button>
        </>
      )}
    </>
  )
}
