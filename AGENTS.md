<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## MaiPiano project memory

Read [product requirements](docs/requirements.md) and [the architecture and decisions](docs/architecture.md) before changing authentication, storage, payments, transcription, or exports. Update that file when a decision or shipped feature changes. Keep [setup and testing instructions](docs/backend.md) in sync. Preserve the distinction between running code and planned features. Never record tokens, credentials, real customer identities, or private media in these files.

- MaiPiano at `maipiano.com` is a cost-conscious Next.js sheet music shop and personal transcription library. Run locally at `http://localhost:3000`.
- Use Firebase Authentication project `maipiano-3896b` with Google and verified email/password sign-in. Keep the server-side library mapping stable across provider and email changes. Require sign-in for My Library, Favorites and the MusicXML editor. Do not offer guest sign-in.
- Store private audio and exports in S3. Store application records, scores, favorites and orders in DynamoDB. Keep both in `us-west-2`. Always pass `--profile maipiano` for local AWS CLI work. Keep deployment credentials scoped to the app. Do not reintroduce Supabase.
- Require verified sign-in and a paid Stripe order before audio transcription. Stripe Checkout covers individual catalog purchases and per-recording transcription. Confirm prices and ownership server-side. Keep test and live orders separate.
- AWS SQS is required for long-running production transcription. Follow [the background job design](docs/background-jobs.md) with private S3 uploads, a Lambda consumer, idempotent claims, a dead-letter queue and status in My Library. Keep long jobs outside Vercel request lifetimes.
- Use Adaptive automatically for new MaiPiano transcriptions. Keep existing saved levels intact. Follow the [piano sheet music skill](docs/skills/piano-sheet-music/SKILL.md).
- For arrangement changes, verify both hands on the same authorized recording through the sectioned worker path. Check the sung melody, octave jumps, attacks, rests and left-hand movement against the source. Listen to the rendered result and inspect the score. Confirm which pass actually ran. Keep repeatable fixes in the pipeline and regression tests, never song-specific rules. Distinguish hand edits, local replays and deployed results. See [the quality checks](docs/backend.md#arrangement-quality-checks).
- Whenever a piano style is added or changed, update the piano sheet music skill, the guidance in `lib/score.ts` and the treatment in `lib/arrangement.ts` together. Verify all three levels in `tests/arrangement.test.mjs`.
- Use the Popular sheet music carousel for real catalog previews, including Für Elise and Clair de Lune.
- Basic Pitch detects notes in the browser. GPT-6.3 Astra reviews optional audio. Keep the monthly OpenAI budget at or below $100. Only transcribe supplied or authorized audio. Spotify links are references. The MP3 converter can download a YouTube link as MP3. Archive the printable PDF, editable MusicXML and MP3 playback with the stable owner and score revision in private S3. Original audio storage is optional.
- After auth changes, run `npm run typecheck`, `npm test`, `npm run build`, and `npm run test:accounts`. The last command uses a demo Firebase emulator, local S3 and DynamoDB fixtures and test Stripe events. Keep real users and live payments out of automated tests.
