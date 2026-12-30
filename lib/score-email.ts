import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2'
import { z } from 'zod'
import { collection } from './collection'
import { siteOrigin } from './site'
import { siteOrigin as configuredOrigin } from './site-origin'
import { awsClientOptions } from './storage'
import type { Score } from './score'

// Only the web app can opt a job in. Its recipient comes from a verified session.
export function scoreRecipient(email: string) {
  if (
    process.env.SCORE_READY_EMAILS !== '1' ||
    process.env.VERCEL_ENV !== 'production' ||
    configuredOrigin() !== siteOrigin ||
    !/^[sr]k_live_/.test(process.env.STRIPE_SECRET_KEY ?? '') ||
    !z.email().safeParse(email).success
  )
    return
  return email
}

// Email clients can strip stylesheets. Inline the light theme from app/tokens.css
// and keep the score name and action readable even when images are blocked.
const theme = {
  paper: '#ffffff',
  ink: '#1d1b23',
  muted: '#686570',
  line: '#e2dfe3',
  action: '#663bda',
  hover: '#522abd',
  sans: "'DM Sans', Arial, sans-serif",
  display: "'Instrument Serif', Georgia, serif",
}

type Details = Pick<Score, 'title' | 'level' | 'bpm'>
export function scoreEmail(id: string, score: Details, fallback = false) {
  const url = siteOrigin + '/library/' + z.uuid().parse(id)
  const subject = 'Your piano score is ready'
  const title = score.title.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').trim()
  // Avoid auto-linked URLs, email addresses or markup from uploaded filenames.
  const caption = title && !/[:@<>]|\.\p{L}{2,}/u.test(title) ? title : 'Piano transcription'
  const escaped = caption.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
  const tempo = Math.round(score.bpm) + ' BPM'
  const detail = score.level ? score.level + ' piano, ' + tempo : 'Piano, ' + tempo
  const intro = fallback
    ? 'Cloud processing didn’t finish. We saved the score made in your browser so you can still play and edit it.'
    : 'Your score is ready. Play it back, print the PDF or edit the MusicXML.'
  const signIn = 'This score is private. Sign in with the account you used to upload the recording.'
  const text = [subject, caption + '\n' + detail, intro, 'Open my score\n' + url, signIn, 'MaiPiano'].join(
    '\n\n',
  )
  const html = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="description" content="${intro}">
<title>${subject}</title>
<style>
/* Hallmark · component: score email · genre: editorial · theme: MaiPiano · v2.0.0 */
/* Hallmark · pre-emit critique: P4 H5 E4 S4 R5 V4 · weakest: S, the piece title now leads the message */
html,body{overflow-x:clip}
h1{text-wrap:balance}
a:focus-visible{outline:3px solid ${theme.ink};outline-offset:4px}
a:hover,a:active{color:${theme.hover}!important}
a.open:hover,a.open:active{background:${theme.hover}!important;color:${theme.paper}!important}
@media(max-width:480px){
  h1{font-size:36px!important}
  .open{display:block!important}
}
</style></head>
<body style="margin:0;padding:0;background:${theme.paper};color:${theme.ink};font-family:${theme.sans}">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="table-layout:fixed">
<tr><td align="center" style="padding:28px 6%">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;table-layout:fixed;text-align:left;font-family:${theme.sans};color:${theme.ink}">
<tr><td style="padding-bottom:20px;border-bottom:1px solid ${theme.line}">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>
<td width="36"><img src="${siteOrigin}/apple-icon.png" width="28" height="28" alt="" style="display:block;border-radius:6px"></td>
<td style="font:bold 22px/28px ${theme.sans};letter-spacing:-1px">maipiano</td>
<td align="right"><a href="${siteOrigin}/library" style="font:14px/22px ${theme.sans};color:${theme.muted};text-underline-offset:3px">My Library</a></td>
</tr></table>
</td></tr>
<tr><td style="padding:32px 0">
<h1 dir="auto" style="margin:0;min-width:0;font:normal 44px/1.1 ${theme.display};letter-spacing:-1px;overflow-wrap:break-word;word-break:break-word">${escaped}</h1>
<p style="margin:8px 0 24px;font-size:16px;line-height:24px;color:${theme.muted}">${detail}</p>
<p style="margin:0 0 24px;font-size:17px;line-height:26px;text-wrap:pretty">${intro}</p>
<a class="open" href="${url}" style="display:inline-block;text-align:center;background:${theme.action};color:${theme.paper};border-radius:8px;padding:14px 24px;font:bold 16px/22px ${theme.sans};text-decoration:none">Open my score</a>
</td></tr>
<tr><td style="border-top:1px solid ${theme.line};padding-top:16px;font-size:14px;line-height:21px;color:${theme.muted};text-wrap:pretty">${signIn}</td></tr>
</table>
</td></tr></table>
</body></html>`
  return { subject, html, text }
}

async function deliver(recipient: string, message: ReturnType<typeof scoreEmail>) {
  const ses = new SESv2Client({ ...awsClientOptions(), region: 'us-west-2', maxAttempts: 1 })
  const content = (Data: string) => ({ Data, Charset: 'UTF-8' })
  try {
    await ses.send(
      new SendEmailCommand({
        FromEmailAddress: 'MaiPiano <scores@maipiano.com>',
        Destination: { ToAddresses: [recipient] },
        Content: {
          Simple: {
            Subject: content(message.subject),
            Body: { Html: content(message.html), Text: content(message.text) },
          },
        },
      }),
      { abortSignal: AbortSignal.timeout(5000) },
    )
  } finally {
    ses.destroy()
  }
}

// Claim before sending. A provider timeout might mean the email was already
// accepted. Don't retry an ambiguous send or fail a completed score.
export async function notifyScoreReady(owner: string, id: string, recipient?: string, send = deliver) {
  if (!recipient || process.env.SCORE_READY_EMAILS !== '1') return
  try {
    const library = collection(owner)
    const saved = await library.get(id)
    if (!saved?.revision || !(await library.claimNotice(id, saved.revision))) return
    await send(recipient, scoreEmail(id, saved.score, saved.review === 'unavailable'))
  } catch {
    console.warn('MAIPIANO_SCORE_EMAIL_FAILED')
  }
}
