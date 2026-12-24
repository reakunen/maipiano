# MyPiano architecture and decisions

MyPiano is a Next.js app for buying piano sheet music and turning a recording into a playable, editable score. The intended domain is `maipiano.com`. Keep recurring costs low, make downloads easy to recover and let people try transcription as guests. This file records the project direction and implementation state. See the [backend guide](backend.md) for environment setup.

## Running today

| Area | Current behavior | Main code |
| --- | --- | --- |
| Website | Next.js App Router, TypeScript and a Node server. The same account dialog serves the header, library and purchase flow. | [Page](../app/page.tsx), [accounts](../app/account-dialog.tsx) |
| Login | Firebase Authentication with Google or verified email and password. Guests can continue without an account. | [Browser SDK](../lib/firebase-browser.ts), [verification](../lib/firebase-server.ts), [session](../lib/account.ts) |
| Library | Guests use IndexedDB and local storage. Signed-in users sync scores, favorites and optionally original recordings to private S3 storage. They can copy guest items explicitly. | [Library API](../app/api/library/route.ts), [collection](../lib/collection.ts) |
| Shop | Stripe-hosted Checkout for individual paid catalog scores. The server sets USD prices and verifies access. Personal transcriptions and the Bach sample are free. | [Catalog](../lib/catalog.ts), [payments](../lib/payments.ts), [orders](../lib/orders.ts) |
| Transcription | The app accepts user-supplied MP3, WAV and M4A audio up to five minutes and 30 MiB. Basic Pitch and TensorFlow.js run in a browser worker. Tempo, key and note timing are estimates. | [Worker](../lib/transcribe.worker.ts), [transcription](../lib/transcribe.ts) |
| Exports | The browser generates MusicXML, printable PDF and piano MP3 from score data. Catalog PDFs use the server’s private engravings. Signed-in users can separately download archived original audio. | [Exporters](../lib/exports.ts), [MusicXML](../lib/musicxml.ts), [playback](../lib/piano.ts) |

## Identity, privacy and access

1. The Firebase web SDK runs in memory. Google uses a popup. Email accounts require verification before access. Firebase handles verification links, email changes and password recovery. The app prompts for the current password before changing credentials.
2. A same-origin request to `/auth/login` sends the Firebase ID and refresh tokens. The Node server verifies the token, project, provider, email, freshness and current account status. The browser then clears the temporary Firebase SDK session. The server keeps the tokens in a sealed HttpOnly cookie. Never include these tokens in responses to the UI, server logs, or S3 manifests.
3. A hash of the Firebase project and UID selects a private `identity.json` record. It holds the account’s fixed library owner, optional display name and active device IDs with expiries. First Google login retains the original Google-subject library key. Email accounts initially use the Firebase identity hash. Subsequent sign-ins with the same Firebase UID always use the recorded owner. Never combine libraries by matching email addresses.
4. Protected requests check device membership and the Firebase account, including its revocation boundary. A session lasts at most seven days and can renew its ID token inside that period. Signing out removes the device. Signing out everywhere clears all MyPiano devices for that UID. Existing downloads remain on the device.
5. The server derives all S3 paths from authenticated ownership. Guest data remains tied to its browser origin. The local site uses `localhost`. Guest items from `127.0.0.1` stay on that origin.

## Storage and payments

Use the named AWS CLI profile `maipiano` locally and a restricted IAM workload role in deployment. S3 objects are private, encrypted and under `app/users/`. Library summaries, full scores, audio and test/live purchase ledgers are separate objects. Conditional writes protect read-modify-write operations. An upload URL is tied to an exact length, MIME type and object key, expires in five minutes and disallows overwriting. A recording download URL lasts one minute.

A signed-out buyer returns to the selected piece after authentication. The user still confirms the purchase. The app creates or resumes a pending order and passes its ID to Stripe for idempotency. The return route and signed Stripe webhooks validate the payment details. Paid orders unlock the full files. A full refund revokes future access. Local development uses the Stripe sandbox and CLI forwarding. There is no production payment or deployment implied by the local setup.

## Requested direction for transcription

The owner’s preferred future model is **GPT-6.3 Astra**. This is a product requirement for evaluation. Model availability, a supported audio input API, accuracy, pricing and latency remain unverified. There is no active Astra call or assumed model identifier in the code.

1. Accept an MP3 upload or a reference such as a Spotify or YouTube track URL. For links, keep the reference and request an audio upload or an authorized file from a connected library. Do not extract protected audio from a stream.
2. For a future server job, obtain consent for remote processing and use only the authorized recording. Keep source audio private, minimize retention and avoid exposing signed URLs to other users.
3. Transcribe the recording to validated score data. Preserve the source material. Keep the existing browser path available for a low-cost, local option. Allow users to review the notation and correct mistakes.
4. The target is to store the generated PDF, MusicXML and piano MP3 privately in S3 for repeat downloads across devices. Associate exports with a specific score revision and regenerate after edits. Check account ownership before signing downloads. Today the app persists the score and renders these exports on demand.
5. Before a production rollout, confirm the deployed domain, Firebase authorized hosts, AWS role, Stripe webhook and operating budget. Review upload limits, retention, backups, rate limits and account deletion requirements.
