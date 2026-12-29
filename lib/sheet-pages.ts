import sharp from 'sharp'
import { buffer } from 'node:stream/consumers'
import PDFDocument from './pdf-document.mjs'
import { uploadBytes } from './sheets'

// Only accept bounded, flattened pages. Neither uploaded PDF actions nor
// arbitrary XML, embedded attachments or image metadata get published.
export async function sheetPages(files: File[], musicxml: boolean) {
  const pages: { image: Buffer; width: number; height: number }[] = []
  let total = 0
  for (const file of files) {
    const bytes = Buffer.from(await file.arrayBuffer())
    if (bytes.readUInt16BE(0) !== 0xffd8) throw new Error('Expected JPEG')
    const {
      data: image,
      info: { width, height },
    } = await sharp(bytes, { limitInputPixels: 5_000_000 })
      .greyscale()
      .jpeg({ quality: 94 })
      .toBuffer({ resolveWithObject: true })
    if (width < 100 || height < 100 || width > height * 3 || height > width * 3)
      throw new Error('Invalid page')
    total += image.length
    if (total > uploadBytes) throw new Error('Too large')
    pages.push({ image, width, height })
  }
  const cover = await sharp(pages[0].image)
    .resize(720, 450, { fit: 'cover', position: 'top' })
    .jpeg({ quality: 88 })
    .toBuffer()
  if (musicxml) return { cover }
  const doc = new PDFDocument({ autoFirstPage: false, margin: 0, font: 'Times-Roman' })
  const output = buffer(doc)
  for (const page of pages) {
    const factor = 842 / Math.max(page.width, page.height)
    const width = page.width * factor,
      height = page.height * factor
    doc.addPage({ size: [width, height] }).image(page.image, 0, 0, { width, height })
  }
  doc.end()
  return { cover, pdf: await output }
}
