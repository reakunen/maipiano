# MaiPiano architecture and decisions

MaiPiano is a Next.js app for buying piano sheet music and turning a recording into a playable, editable score. The intended domain is `maipiano.com`. Keep recurring costs low, make downloads easy to recover and require sign-in and payment before audio transcription. This file records the project direction and implementation state. Read the [requirements](requirements.md) and [SQS design](background-jobs.md) for scope and rollout status. See the [backend guide](backend.md) for environment setup.

## Running today

| Area | Current behavior | Main code |
| --- | --- | --- |
| Website | Next.js App Router pages at `/`, `/browse`, `/scores/[id]`, `/transcribe`, `/favorites` and `/library` share account, playback and library state across client navigation. Old hash bookmarks are upgraded in the browser. The copyright year follows local time. | [Routes](../app/%28shop%29), [shared storefront](../app/storefront.tsx), [accounts](../app/account-dialog.tsx) |
| Login | Firebase Authentication with Google or verified email and password. Public visitors can browse and convert local media. There is no guest sign-in. Starting a transcription opens sign-in and resumes the upload after login. | [Browser SDK](../lib/firebase-browser.ts), [verification](../lib/firebase-server.ts), [session](../lib/account.ts) |
| Library | My Library, Favorites and the MusicXML editor require sign-in. Scores, favorites and optional original recordings sync to private S3. Users can explicitly import older device items. | [Library API](../app/api/library/route.ts), [collection](../lib/collection.ts) |
| Shop | The popular carousel uses native touch scrolling, keyboard navigation, mouse drag and buttons. Stripe-hosted Checkout for individual paid catalog scores. The server sets USD prices and verifies access. The Bach catalog sample is free. Personal audio transcription costs $4.99 per recording. The landing page offers US Letter PDFs of Clair de Lune and Für Elise separately from their paid bundles. | [Catalog](../lib/catalog.ts), [payments](../lib/payments.ts), [orders](../lib/orders.ts) |
| Transcription | The app accepts user-supplied MP3, WAV and M4A audio up to five minutes and 30 MiB. Basic Pitch and TensorFlow.js run in a browser worker. Signed-in users can opt in to GPT-6.3 Astra for meter, key and beat grouping when configured. All detections are estimates. | [Worker](../lib/transcribe.worker.ts), [transcription](../lib/transcribe.ts) |
| Exports | The server archives MusicXML, printable PDF and piano MP3 for each saved revision. The browser can also generate downloads from score data. Catalog previews show the original engraving. Paid A4 downloads use the server’s private files. Public Letter editions and preview images live in `public/sheet-music`. Signed-in users can separately download archived original audio. | [Exporters](../lib/exports.ts), [MusicXML](../lib/musicxml.ts), [playback](../lib/piano.ts) |

## Score pages and playback

Catalog thumbnails use the first systems of each actual engraving. Cards in the carousel, browse results, favorites and purchases link to [a score page](../app/score-view.tsx) at `/scores/[id]`. Sign-in and checkout return to that page. Zoom, full-screen reading, sharing, saving and audio previews work independently of purchases. The viewer uses PDF.js to render and print the free US Letter edition when available or the full A4 PDF for free or owned scores. Locked pieces without a free edition show only the public excerpt. The existing score endpoint checks ownership before serving paid files.

Favorites is a tab within My Library. The original `/favorites` route still works. Score cards and the reader retain their save controls. The floating [player](../app/player.tsx) appears only on Home and Browse. Moving between those two pages preserves playback. Leaving them stops playback, and library cards have inline controls.

Catalog cards use locally hosted 30-second CC0 audio excerpts for Für Elise, Gymnopédie No. 1 and Prelude in C Major. [Credits](../public/credits.txt) list sources. Other catalog previews are labeled score playback. Spotify and YouTube links remain references.

Score pages default to MIDI. Selecting a measure starts the corresponding passage and follows it across both staves, including when zoomed. The [measure map](../lib/measures.ts) uses percentage coordinates extracted from the engraving and the catalog's fixed MIDI tempo, with adjustments for pickups, short endings and unfolded repeats. Recording mode plays a separate excerpt without the MIDI highlight because performance timing differs. Locked excerpts support only the visible measures within the first 30 seconds. The two free Letter editions have public 64 kbps listening copies under `public/practice`. Paid score data, A4 PDFs and the 128 kbps export remain separate.

The [piano renderer](../lib/piano.ts) loads 22 isolated CC0 Steinway B keys on demand, resamples the nearest key and adjusts attack brightness and release for each note. It renders PCM for interactive playback and MP3 for downloads, new archives and the transcription sample. Pre-existing archived MP3s keep their original sound. See the [catalog notes](../private/scores/README.md) for regeneration instructions.

## Catalog search

[Search](../app/catalog-search.tsx) leaves the current page intact while typing. Enter, the magnifier and recent search buttons navigate through the App Router to `/browse?text=...`. The [Browse page](../app/%28shop%29/browse/page.tsx) matches all words on the server against public titles and composer names, ignoring case, accents and word order. Difficulty and sorting apply to the returned catalog. Private recordings stay in My Library.

Only submitted searches enter the browser’s recent list. It holds up to five distinct terms per signed-in account or signed-out browser. Visiting a link alone adds nothing. Users can remove one entry or clear the list. Submitted terms are visible in the URL and browser history. The mobile header and navigation menu both provide account access.

## Identity, privacy and access

The [site origin](../lib/site-origin.ts) is shared by Firebase, session cookies, same-origin checks, Stripe returns and local-only integrations. A loopback setting on Vercel production resolves to `https://www.maipiano.com`. Previews with a loopback setting cannot sign in. Request headers never select the trusted origin.

The Next.js server build bundles Firebase Admin and its jwks-rsa and jose dependencies. Leaving these modules external broke both `/api/store` and `/auth/login` on the production Node runtime before any session or credentials were checked. Keep the [account test](../tests/account-flows.mjs) running with `--no-experimental-require-module` to exercise that configuration.

1. The Firebase web SDK runs in memory. Google uses a popup. Email accounts require verification before access. Firebase handles verification links, email changes and password recovery. The app prompts for the current password before changing credentials.
2. A same-origin request to `/auth/login` sends the Firebase ID and refresh tokens. The Node server verifies the token, project, provider, email, freshness and current account status. The browser then clears the temporary Firebase SDK session. The server keeps the tokens in a sealed HttpOnly session cookie, split into chunks for long provider profiles. Never include these tokens in responses to the UI, server logs, or S3 manifests.
3. A hash of the Firebase project and UID selects a private `identity.json` record. It holds the account’s fixed library owner, optional display name, avatar ID and active device IDs with expiries. First Google login retains the original Google-subject library key. Email accounts initially use the Firebase identity hash. Subsequent sign-ins with the same Firebase UID always use the recorded owner. Never combine libraries by matching email addresses.
4. Protected requests check device membership and the Firebase account, including its revocation boundary. A session lasts at most seven days and can renew its ID token inside that period. Signing out removes the device. Signing out everywhere clears all MaiPiano devices for that UID. Existing downloads remain on the device.
5. The server derives all S3 paths from authenticated ownership. Older device items remain tied to their browser origin until explicitly imported.

### Cat Orchestra avatars

Use the [Cat Orchestra artwork guide](cat-orchestra.md) to generate another matching set and preserve existing avatar assignments.

The [shop layout](../app/%28shop%29/layout.tsx) renders the header per request. The server checks the sealed cookie, session expiry and active device record before passing just the avatar ID to the client. Signed-out requests skip the S3 read. This adds one identity read on a signed-in page load. Keep the HTML private. An unavailable lookup shows a neutral account icon while the browser retries through `/api/store`.

The avatar is a display hint. Only the account API verifies the current Firebase profile, renews tokens and supplies the authenticated storefront state. My Library and Favorites wait for that verification before showing private content or asking a signed-in visitor to sign in again.

The server assigns a random [avatar ID](../lib/avatars.ts) when it creates an identity. Accounts created before avatars get a stable default from their hashed identity until the next sign-in or explicit selection stores the ID. The [profile route](../app/auth/profile/route.ts) accepts one change at a time for the authenticated owner and checks the device again during the write. The display name and avatar can change independently.

The [navbar and account picker](../app/avatar.tsx) use the same [nine-cat sprite sheet](../public/art/cat-orchestra.png). The picker previews selections locally until **Save avatar**. Only the chosen ID is stored in the private identity record. A new session or refreshed page reads the saved choice.

## Storage and payments

On Vercel production, `MAIPIANO_AWS_ROLE_ARN` selects short-lived credentials via Vercel OIDC for S3 and SQS in `us-west-2`. The web role requires the [runtime policy](../infra/runtime-policy.json) for session registration and library access. Queue permissions are separate. The production role trusts only the `maipiano-5rrr` production deployment identity. Loopback development keeps the local AWS profile and Lambda uses its own execution role.

`HEAD /api/store` checks account configuration and S3 access with a signed `HeadBucket` request. It returns an empty 204 or 503, sharing the result for 30 seconds per instance. It reads no user objects. Login and library tests separately exercise session writes and ownership.

Use the named AWS CLI profile `maipiano` locally and a restricted IAM workload role in deployment. Private user objects are encrypted in S3 under `app/users/`. Library summaries, full scores, audio and test/live purchase ledgers are separate objects. Conditional writes protect read-modify-write operations. An upload URL is tied to an exact length, MIME type and object key, expires in five minutes and disallows overwriting. A recording download URL lasts one minute.

A signed-out buyer returns to the selected piece after authentication. The user still confirms the purchase. The app creates or resumes a pending order and passes its ID to Stripe for idempotency. The return route and signed Stripe webhooks validate the payment details. Paid orders unlock the full files. A full refund revokes future access. Local development uses the Stripe sandbox and CLI forwarding. There is no production payment or deployment implied by the local setup.

### Paid transcription and score files

The starting price is **$4.99 USD per recording**, set in [transcription-price.ts](../lib/transcription-price.ts). A signed-in user must choose a file and level. The browser checks decoding, duration and silence before payment. The [transcription endpoint](../app/api/transcribe/route.ts) derives a product key from the authenticated account and SHA-256 of the exact uploaded bytes. Stripe receives opaque IDs. Identical files, including renamed ones, reuse an open checkout or paid order in that account and Stripe environment. Re-encoding changes the file identity. All levels are included. The same payment gate applies to the built-in audio example. Catalog demo cookies cannot authorize transcription.

The tab holds its draft token in session storage. A temporary IndexedDB record preserves audio, level and preferences across the Stripe redirect. Returning to the same tab consumes the draft. Records older than 24 hours are discarded on the next site visit. If the tab closes, reselecting the identical file recovers the purchase. The return page and signed webhooks verify the order. The browser must check entitlement again before detection. The order UUID identifies the generated score. A retry opens an existing score or can regenerate a deleted one. Full refunds block further model requests and reviews. Existing personal files remain in the library.

Model files are served by the authenticated [model route](../app/api/transcribe/%5Border%5D/%5Basset%5D/route.ts) only for a paid order. The server also checks the order on transcription save and review requests. Detection runs in the browser, so model bytes already downloaded can be copied. Editing and importing existing notation remain separate from detection.

Every signed-in library save and completed background review uses the [revision publisher](../lib/collection.ts). The server renders from validated note data and writes private `app/users/<owner>/exports/<score-id>/<revision>/score.{musicxml,pdf,mp3}` objects. Each object carries the generating account ID, score ID and revision. The matching score JSON stores `generatedBy` from the authenticated owner. The MP3 contains piano playback. Original audio is a separate opt-in. The index publishes a revision once all three files and the score exist. Superseded and deleted revisions are removed. Interrupted staging entries age out after an hour and are reclaimed on the next publish or delete. The browser still renders downloads on demand, including for older scores with no archived files. The archived PDF uses built-in Latin fonts, so non-Latin titles may lose characters. Browser PDF downloads use the device fonts for Unicode titles.

## Appearance and MusicXML editing

Profile → Appearance uses a segmented radio group for System, Light and Dark. The footer keeps a compact selector with the same choices. The navbar has no theme switch. The [theme hook](../app/theme.tsx) stores an explicit preference under `maipiano-theme` in local storage. The layout reads it before first paint. CSS follows the OS when the key is absent. The score sheet and printable exports keep black notation on white paper.

The [MusicXML editor](../app/score-editor.tsx) is loaded on demand. **Edit MusicXML** starts from a copy of the selected personal edition, with reductions applied once. **My Library → Open MusicXML editor** reads a local uncompressed partwise file. The [reader](../lib/read-musicxml.ts) extracts validated notes and metadata and rebuilds notation. It supports one piano part, a single tempo, time and key signature, straight rhythms through 32nds, chords, ties and implicit pickups. Original page layout, expression, pedal, detailed voice assignments and arbitrary XML are not preserved. Compressed MXL, repeats, grace notes, tuplets and multi-part imports are unsupported.

Only internally generated MusicXML goes to Verovio. Editor-only note IDs connect each tied SVG segment to the original attack. The draft, undo history, display and exports stay in the tab. **Save a copy** creates a new library item. Signed-in users sync score data and generated files to S3, excluding the input file and undo history. Corrections never overwrite the source or trigger a paid review.

## MP3 conversion

The [converter](../app/converter.tsx) accepts local WAV, M4A, AAC, FLAC, OGG, MP4, MOV and WebM files with browser-decodable mono or stereo audio, up to five minutes and 100 MB. [Conversion](../lib/convert-mp3.ts) uses Web Audio and LAME locally at 44.1 kHz and 192 kbps. The output can be downloaded or passed to the Transcribe page. Conversion requires no API, cloud upload or account. The sheet music handoff requires sign-in. The converted recording and link are temporarily saved in the same tab’s local draft until the sign-in redirect returns. A Spotify or YouTube link travels with the optional transcription as a reference only. No streaming audio is fetched.

## Audio transcription and review

The [Transcribe page](../app/transcribe-view.tsx) lets visitors listen locally and choose a title, composer, playing level, style and PDF spacing. The selected file and settings survive same-tab sign-in and hosted checkout through the temporary draft. Generating still requires login and a paid entitlement. Existing purchases reopen the saved score. **Adjust score** can change style, level or spacing after generation.

**Original** preserves detected articulation after the selected level reduction. **Classical piano** brings out the top voice and shortens sustained inner voices. **Bossa nova** shortens chord and bass releases and emphasizes existing offbeats. These optional treatments change playback velocity and note lengths without adding notes, reharmonizing or replacing the original attacks. The editor applies the treatment once before making a new copy. Standard, Spacious and Compact change Verovio spacing in score previews and printed PDFs.

New uploads require an explicit playing level. [Score reductions](../lib/arrangement.ts) apply to previews, playback and downloads. Beginner keeps one note per hand and lighter bass. Intermediate limits the span and number of concurrent pitches. Advanced and legacy scores preserve the full detections. The original score stays available for reversible changes. Only a documented pickup is treated as a partial measure. See the [piano skill](skills/piano-sheet-music/SKILL.md).

After checkout the detector runs locally. **Try a 30-second sample of Für Elise** renders the public-domain 1888 catalog excerpt in the browser and runs the same audio decoder and note detector as a file upload. Only this built-in sample uses catalog tempo, meter, key, pickup offset and composer. Choosing a user file clears those hints. Basic Pitch detects notes, and the browser estimates tempo and key with 4/4 as the default meter. For stereo files where mixing cancels the signal, the decoder uses the strongest channel. Users can adjust beat grouping, meter and key signature before exporting.

When configured, a signed-in user may explicitly send the recording to [GPT-6.3 Astra](https://developers.openai.com/api/docs/guides/audio-understanding) through [the notation route](../app/api/notation/route.ts). Production review requires AWS SQS. The browser saves the detected score, uploads a temporary mono PCM copy directly to private S3, then submits the job. A Lambda worker updates the saved revision. My Library refreshes pending reviews. See the [deployment checklist](background-jobs.md) before enabling the queue. For loopback development without a queue, the browser sends PCM directly to the notation route. Both paths submit audio and numeric tempo and key estimates to the Responses API with storage disabled. The filename, source link, library ID and credentials are excluded from the model input. The [schema](../lib/openai-notation.ts) allows only the meter, key signature and a choice of half, unchanged or double pulse. The app rescales note positions and lengths together with tempo to preserve playback. No notes are added. Invalid or unavailable responses leave the local score intact. S3 archiving is an independent choice. The saved score records whether an optional review succeeded or fell back to local estimates. This is a client-reported display label. The score viewer lays out the whole score in Verovio and renders one zoomable page at a time. Downloading the PDF always includes all pages.

A [server-side budget](../lib/review-budget.ts) tracks a conservative estimate across all users and instances sharing an S3 bucket. The monthly counter in `app/usage/openai/YYYY-MM.json` stores only reserved cents. A conditional write must succeed before each call. Explicit provider rejections release reservations. Timeouts and ambiguous failures retain them. The budget covers synchronous and queued MaiPiano reviews. The provider’s spend controls and API credit balance remain separate.

## Future work

1. Evaluate review accuracy, latency and cost on authorized recordings before rollout. Keep Spotify and YouTube URLs as references only.
2. Evaluate serving repeat downloads directly from the archived revision through short-lived signed URLs. Longer term, move the initial detection and rendering work to a durable background job.
3. Before a production rollout, confirm the deployed domain, Firebase authorized hosts, AWS role, Stripe webhook and operating budget. Review upload limits, retention, backups, rate limits and account deletion requirements.
