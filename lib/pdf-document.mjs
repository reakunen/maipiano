// PDFKit lazily requires font metrics from its installation directory by
// default. Explicit imports keep them available in the single-file Lambda.
import PDFDocument, { registerStdFonts } from 'pdfkit'
import roman from 'pdfkit/standard-fonts/TimesRoman'
import italic from 'pdfkit/standard-fonts/TimesItalic'

registerStdFonts(roman, italic)
export default PDFDocument
