# MaiPiano.com

A Next.js piano sheet music shop with in-browser audio transcription and a visual MusicXML editor.

[Requirements](docs/requirements.md) · [SQS setup](docs/background-jobs.md) · [Project architecture](docs/architecture.md) · [Connect S3, DynamoDB, Firebase, OpenAI and Stripe](docs/backend.md) · [Desktop preview](docs/desktop.png) · [Phone preview](docs/mobile.png) · [Dark mode](docs/dark-mode.png) · [MusicXML editor](docs/musicxml-editor.png) · [Artwork and generation prompts](docs/artwork.md)

## Run locally

Use Node.js 24 and npm. Install with `npm ci`, then run `npm run dev` and open http://localhost:3000. The install step copies the Verovio WASM module to `public/`. Use the npm scripts so Webpack handles the worker and dynamic imports.

- Choose the sun or moon in the header to switch light and dark mode. The theme selector in the footer restores **System**.
- Choose **Edit MusicXML** on a personal score, or **My Library → Open MusicXML editor** for an uncompressed piano score. Select a note and change pitch, timing, duration or staff. Use undo and redo, then download a PDF or MusicXML or **Save a copy**. The original stays unchanged. [Supported notation and import limits](docs/architecture.md#appearance-and-musicxml-editing).
- Enter a title or composer and press Enter or tap the search icon to open a shareable [Browse search](http://localhost:3000/browse?text=Fur%20Elise). Focus the field to revisit or clear recent searches.
- Swipe or use the arrow keys in **Popular sheet music**. Open any current piece to read, print or download its complete PDF for free. Bach’s Prelude in C Major also includes free MusicXML and MP3 downloads. The other works offer audio previews and paid digital bundles. Development defaults to demo checkout for the catalog only.
- Choose **Upload audio**, sign in, select your recording or the 30-second Für Elise example and pick **Beginner**, **Intermediate** or **Advanced**. **Create sheet music** checks the recording and offers Stripe Checkout at $4.99 USD for the selected level. The generation screen opens automatically after payment. The same account can retry the same file without paying again. [Configure a sandbox first](docs/backend.md). Browse each page and zoom in before downloading the PDF. Solo piano works best. MP3, WAV and M4A are accepted up to 30 MB and five minutes, subject to browser codec support. Only use audio you have permission to transcribe.
- Open [MP3 converter](http://localhost:3000/mp3-converter) directly or choose **Convert a file to MP3** on Transcribe. It accepts local audio (including MP3) and compatible video. Drag the handles or enter start and end times to preview a selection. Loop the selection, add fades, choose a bitrate and name your download. Selections up to five minutes can be used for sheet music. Choose **Export clip** to reuse a selection from Transcribe. The converter supports files up to ten minutes and 100 MB, depending on browser codecs. For a [linked recording](docs/backend.md#link-a-recording-for-one-account), paste the YouTube link on either page and choose **Convert to MP3** or **Transcribe audio**.
- The score sidebar shows the saved settings. Use **Edit MusicXML** to make a separate edited copy. Download the printable PDF, editable MusicXML or synthesized piano MP3. MP3 playback follows the score and does not contain the original recording.
- Sign in with Google or verified email and password to sync scores and favorites through DynamoDB. Audio and exports stay in private S3. My Library, Favorites and the MusicXML editor require sign-in. Older items saved on this device can be imported after sign-in. Stripe purchases follow the signed-in account. Demo purchases are browser-only.

## How it works

`lib/transcribe.worker.ts` runs [Basic Pitch](https://github.com/spotify/basic-pitch-ts) with TensorFlow.js locally. A second pass checks proposed repeat strikes and harmonics against the audio, estimates tempo and key, and rounds note timing to sixteenth notes. The initial meter is 4/4. The worker is terminated after each job. A signed-in user can opt in to [OpenAI audio review](docs/backend.md#3-enable-optional-openai-audio-review) for a full piano transcription when configured. GPT uses the selected audio and local note estimates to propose notes, rhythm, dynamics and staff assignments. In production, [S3, SQS and Lambda](docs/background-jobs.md) handle this optional review. Keep the tab open until confirmation that the review is queued, then check My Library later. This sends a mono copy of the recording to GPT-6.3 Astra. If review fails the local score still works. A shared monthly budget defaults to $90 of estimated review costs. Original recordings go to Amazon S3 only when requested.

`lib/musicxml.ts` builds two-staff MusicXML. `lib/exports.ts` uses Verovio, svg2pdf.js, and jsPDF for score previews and PDF generation. `lib/piano.ts` renders existing note data using a synthesized piano timbre and LAME MP3 encoding. The store uses the original public-domain PDF engraving. Digitally reconstructed playback and MusicXML can differ from that engraving. Automatic transcription can misread notes, meter, sustain, and hand placement, especially with vocals, complex mixes and expressive timing. Edit MusicXML in a notation editor for publication.

YouTube links identify private recordings or recordings explicitly published for download on MaiPiano. Spotify links remain bookmarks. [Spotify's developer policy](https://developer.spotify.com/policy) limits ingesting its content into ML models. [YouTube's developer policy guide](https://developers.google.com/youtube/terms/developer-policies-guide) restricts audio isolation. The app makes no requests to those platforms to obtain tracks.

## Budget and launch plan

Pricing references checked December 2026. Recheck vendor terms at launch. These figures exclude hosting, domain registration, taxes and support.

| Need | Recommendation | Budget basis |
| --- | --- | --- |
| Initial transcription | Run Basic Pitch in the browser and archive each saved revision on the server. | No per-track API bill. Original recording storage is optional. Hosting still serves code, weights, artwork and catalog downloads. |
| Accounts and orders | Firebase Authentication with Google and email/password and an [on-demand DynamoDB table](https://aws.amazon.com/dynamodb/pricing/on-demand/). | Include point-in-time recovery and backups. Budget for storage, requests and outbound traffic in the selected region. |
| Optional audio archive | Upload directly to S3 with a short-lived signed URL. | Keep audio opt-in. The server stores generated PDFs, MusicXML and playback MP3s in private S3 with the account owner and revision. |
| Payments | [Stripe Checkout](https://stripe.com/payments/pricing?locale=en-US) with server-side price checks. | Standard US domestic cards cost 2.9% plus $0.30 per successful transaction. At $3.99 that is about $0.42. Consider bundles to reduce the impact of the fixed fee. |

For scale, 1,000 three-minute MP3 files at 128 kbps take roughly 2.88 GB before backups or repeated downloads.

## Testing and deployment

- `npm run build:worker` bundles the Lambda handler. After `npm run build`, run `npm run test:queue` for the local SQS, S3, DynamoDB, Firebase and OpenAI fixtures. Run `npm run test:converter` and `npm run test:carousel` with a local server on localhost:3000.
- `npm test` runs the score, encoder, DynamoDB concurrency, S3 storage, access control and checkout tests. After building, `npm run test:accounts` uses the Firebase Auth emulator to check Google, email verification, password recovery and session handling, library sync, private storage and Stripe events using local provider fixtures. `npm run typecheck` checks TypeScript. With the named AWS profile configured, `npm run test:s3` writes and removes temporary objects in the real bucket.
- `npm run test:flows` runs a Chrome integration test against a local demo at http://127.0.0.1:3000. Override the address with `TEST_ORIGIN`. It checks the login gate, previews, demo receipt, downloads, locked library and favorites, mobile search and filters. The account suite covers transcription, checkout and settings. Requires installed Google Chrome.
- `npm run build` creates the production build. `npm start` serves it with paid checkout disabled by default. To preview the production build locally in demo mode, use `STORE_DEMO=true npm start` without a Stripe key.
- Deploy on an HTTPS Node host with a server runtime for the checkout and score routes. Keep private scores outside the public directory. Read the [backend setup guide](docs/backend.md) and [catalog sources](private/scores/README.md). Test the configured Firebase sign-in, private bucket, and Stripe sandbox before accepting real payments. Review catalog licensing, price settings, tax and refund handling before launch.

See [credits](public/credits.txt) for third-party components.
