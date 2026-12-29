import { pageLimit, uploadBytes } from './sheets'
import { readMusicXML } from './read-musicxml'
import type { Score } from './score'

export type PreparedSheet = { title: string; composer: string; pages: Blob[]; score?: Score }

function canvasFor(width: number, height: number) {
  if (!width || !height || width > height * 3 || height > width * 3)
    throw new Error('Unsupported page shape.')
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(width)
  canvas.height = Math.ceil(height)
  return canvas
}
function jpeg(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Could not prepare this page.'))),
      'image/jpeg',
      0.91,
    ),
  )
}
async function imagePage(blob: Blob, notation = false) {
  const url = URL.createObjectURL(blob)
  try {
    const image = new Image()
    image.src = url
    await image.decode().catch(() => {
      throw new Error('Could not open this image.')
    })
    const factor = (notation ? 1080 : 2180) / Math.max(image.naturalWidth, image.naturalHeight)
    const canvas = canvasFor(image.naturalWidth * factor, image.naturalHeight * factor)
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    return await jpeg(canvas)
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function prepareSheet(file: File): Promise<PreparedSheet> {
  if (!file.size || file.size > 20_000_000) throw new Error('Choose a file up to 20 MB.')
  const title = file.name.replace(/\.[^.]*$/, '').slice(0, 100)
  if (/\.(musicxml|xml)$/i.test(file.name)) {
    if (file.size > uploadBytes) throw new Error('Choose MusicXML under 4 MB.')
    const score = readMusicXML(await file.text(), file.name)
    const { openPreview } = await import('./exports')
    const doc = await openPreview(score)
    try {
      const cover = await imagePage(new Blob([doc.render(1)], { type: 'image/svg+xml' }), true)
      return { title: score.title, composer: score.composer, pages: [cover], score }
    } finally {
      doc.close()
    }
  }
  if (/\.(png|jpe?g)$/i.test(file.name)) return { title, composer: '', pages: [await imagePage(file)] }
  if (!/\.pdf$/i.test(file.name)) throw new Error('Choose a PDF, MusicXML, JPG or PNG file.')
  const pdfjs = await import('pdfjs-dist')
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.min.mjs',
    import.meta.url,
  ).toString()
  const task = pdfjs.getDocument({
    data: await file.arrayBuffer(),
    maxImageSize: 32_000_000,
    stopAtErrors: true,
  })
  try {
    const doc = await task.promise.catch(() => {
      throw new Error('Choose a valid PDF without a password.')
    })
    if (doc.numPages > pageLimit) throw new Error('Choose up to ' + pageLimit + ' pages at a time.')
    const pages: Blob[] = []
    let total = 0
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i)
      const { width, height } = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: 2180 / Math.max(width, height) })
      const canvas = canvasFor(viewport.width, viewport.height)
      await page.render({ canvas, viewport }).promise
      const blob = await jpeg(canvas)
      total += blob.size
      if (total > uploadBytes) throw new Error('These pages are too large. Try a shorter PDF.')
      pages.push(blob)
      page.cleanup()
      canvas.width = 0
    }
    return { title, composer: '', pages }
  } finally {
    await task.destroy()
  }
}
