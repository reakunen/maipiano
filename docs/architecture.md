# MaiPiano architecture and decisions

MaiPiano is a Next.js app for buying piano sheet music and turning a recording into a playable, editable score. The intended domain is `maipiano.com`. Keep recurring costs low, make downloads easy to recover and let people try transcription as guests. This file records the project direction and implementation state. Read the [requirements](requirements.md) and [SQS design](background-jobs.md) for scope and rollout status. See the [backend guide](backend.md) for environment setup.

## Running today

| Area | Current behavior | Main code |
| --- | --- | --- |
| Website | Next.js App Router, TypeScript and a Node server. The same account dialog serves the header, library and purchase flow. | [Page](../app/page.tsx), [accounts](../app/account-dialog.tsx) |
| Login | Firebase Authentication with Google or verified email and password. Guests can continue without an account. | [Browser SDK](../lib/firebase-browser.ts), [verification](../lib/firebase-server.ts), [session](../lib/account.ts) |
| Library | Guests use IndexedDB and local storage. Signed-in users sync scores, favorites and optionally original recordings to private S3 storage. They can copy guest items explicitly. | [Library API](../app/api/library/route.ts), [collection](../lib/collection.ts) |
| Shop | The popular carousel uses native touch scrolling, keyboard navigation, mouse drag and buttons. Stripe-hosted Checkout for individual paid catalog scores. The server sets USD prices and verifies access. Personal transcriptions and the Bach sample are free. The landing page offers US Letter PDFs of Clair de Lune and Für Elise separately from their paid bundles. | [Catalog](../lib/catalog.ts), [payments](../lib/payments.ts), [orders](../lib/orders.ts) |
| Transcription | The app accepts user-supplied MP3, WAV and M4A audio up to five minutes and 30 MiB. Basic Pitch and TensorFlow.js run in a browser worker. Signed-in users can opt in to GPT-6.3 Astra for meter, key and beat grouping when configured. All detections are estimates. | [Worker](../lib/transcribe.worker.ts), [transcription](../lib/transcribe.ts) |
| Exports | The browser generates MusicXML, printable PDF and piano MP3 from score data. Catalog previews show the original engraving. Paid A4 downloads use the server’s private files. Public Letter editions and preview images live in `public/sheet-music`. Signed-in users can separately download archived original audio. | [Exporters](../lib/exports.ts), [MusicXML](../lib/musicxml.ts), [playback](../lib/piano.ts) |

## Identity, privacy and access

1. The Firebase web SDK runs in memory. Google uses a popup. Email accounts require verification before access. Firebase handles verification links, email changes and password recovery. The app prompts for the current password before changing credentials.
2. A same-origin request to `/auth/login` sends the Firebase ID and refresh tokens. The Node server verifies the token, project, provider, email, freshness and current account status. The browser then clears the temporary Firebase SDK session. The server keeps the tokens in a sealed HttpOnly session cookie, split into chunks for long provider profiles. Never include these tokens in responses to the UI, server logs, or S3 manifests.
3. A hash of the Firebase project and UID selects a private `identity.json` record. It holds the account’s fixed library owner, optional display name and active device IDs with expiries. First Google login retains the original Google-subject library key. Email accounts initially use the Firebase identity hash. Subsequent sign-ins with the same Firebase UID always use the recorded owner. Never combine libraries by matching email addresses.
4. Protected requests check device membership and the Firebase account, including its revocation boundary. A session lasts at most seven days and can renew its ID token inside that period. Signing out removes the device. Signing out everywhere clears all MaiPiano devices for that UID. Existing downloads remain on the device.
5. The server derives all S3 paths from authenticated ownership. Guest data remains tied to its browser origin. The local site uses `localhost`. Guest items from `127.0.0.1` stay on that origin.

## Storage and payments

Use the named AWS CLI profile `maipiano` locally and a restricted IAM workload role in deployment. Private user objects are encrypted in S3 under `app/users/`. Library summaries, full scores, audio and test/live purchase ledgers are separate objects. Conditional writes protect read-modify-write operations. An upload URL is tied to an exact length, MIME type and object key, expires in five minutes and disallows overwriting. A recording download URL lasts one minute.

A signed-out buyer returns to the selected piece after authentication. The user still confirms the purchase. The app creates or resumes a pending order and passes its ID to Stripe for idempotency. The return route and signed Stripe webhooks validate the payment details. Paid orders unlock the full files. A full refund revokes future access. Local development uses the Stripe sandbox and CLI forwarding. There is no production payment or deployment implied by the local setup.

## MP3 conversion

The [converter](../app/converter.tsx) accepts local WAV, M4A, AAC, FLAC, OGG, MP4, MOV and WebM files with browser-decodable mono or stereo audio, up to five minutes and 100 MB. [Conversion](../lib/convert-mp3.ts) uses Web Audio and LAME locally at 44.1 kHz and 192 kbps. The output can be downloaded or passed to the upload dialog. Conversion requires no API, cloud upload or account. A Spotify or YouTube link travels with the optional transcription as a reference only. No streaming audio is fetched.

## Audio transcription and review

New uploads require an explicit playing level. [Score reductions](../lib/arrangement.ts) apply to previews, playback and downloads. Beginner keeps one note per hand and lighter bass. Intermediate limits the span and number of concurrent pitches. Advanced and legacy scores preserve the full detections. The original score stays available for reversible changes. Only a documented pickup is treated as a partial measure. See the [piano skill](skills/piano-sheet-music/SKILL.md).

The default path runs locally. **Try a 30-second sample of Für Elise** renders the public-domain 1888 catalog excerpt in the browser and runs the same audio decoder and note detector as a file upload. Only this built-in sample uses catalog tempo, meter, key, pickup offset and composer. Choosing a user file clears those hints. Basic Pitch detects notes, and the browser estimates tempo and key with 4/4 as the default meter. For stereo files where mixing cancels the signal, the decoder uses the strongest channel. Users can adjust beat grouping, meter and key signature before exporting.

When configured, a signed-in user may explicitly send the recording to [GPT-6.3 Astra](https://developers.openai.com/api/docs/guides/audio-understanding) through [the notation route](../app/api/notation/route.ts). Production review requires AWS SQS. The browser saves the detected score, uploads a temporary mono PCM copy directly to private S3, then submits the job. A Lambda worker updates the saved revision. My Library refreshes pending reviews. See the [deployment checklist](background-jobs.md) before enabling the queue. For loopback development without a queue, the browser sends PCM directly to the notation route. Both paths submit audio and numeric tempo and key estimates to the Responses API with storage disabled. The filename, source link, library ID and credentials are excluded from the model input. The [schema](../lib/openai-notation.ts) allows only the meter, key signature and a choice of half, unchanged or double pulse. The app rescales note positions and lengths together with tempo to preserve playback. No notes are added. Invalid or unavailable responses leave the local score intact. S3 archiving is an independent choice. The saved score records whether an optional review succeeded or fell back to local estimates. This is a client-reported display label. The score viewer lays out the whole score in Verovio and renders one zoomable page at a time. Downloading the PDF always includes all pages.

A [server-side budget](../lib/review-budget.ts) tracks a conservative estimate across all users and instances sharing an S3 bucket. The monthly counter in `app/usage/openai/YYYY-MM.json` stores only reserved cents. A conditional write must succeed before each call. Explicit provider rejections release reservations. Timeouts and ambiguous failures retain them. The budget covers synchronous and queued MaiPiano reviews. The provider’s spend controls and API credit balance remain separate.

## Future work

1. Evaluate review accuracy, latency and cost on authorized recordings before rollout. Keep Spotify and YouTube URLs as references only.
2. The target is to store the generated PDF, MusicXML and piano MP3 privately in S3 for repeat downloads across devices. Associate exports with a specific score revision and regenerate after edits. Check account ownership before signing downloads. Today the app persists the score and renders these exports on demand.
3. Before a production rollout, confirm the deployed domain, Firebase authorized hosts, AWS role, Stripe webhook and operating budget. Review upload limits, retention, backups, rate limits and account deletion requirements.
