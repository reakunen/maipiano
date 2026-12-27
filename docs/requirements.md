# MaiPiano product requirements

Use this as the product brief. [Architecture](architecture.md) tracks implemented behavior. [Backend setup](backend.md) and the [SQS runbook](background-jobs.md) cover configuration. A local fixture passing does not imply deployment.

## P0 · Background transcription

**AWS SQS is the selected production queue.** A two-minute MP3 may need eight minutes of processing. This is a design scenario, not a benchmark. A customer must be able to leave after submission and recover the result in My Library.

- Use short authenticated Next.js requests. Send large audio directly to private S3 in us-west-2. Send only opaque IDs to SQS. Keep media, credentials, source links and customer details out of messages and logs.
- A Lambda consumer claims one job at a time. Persist progress and results under the correct account. Prevent duplicate AI charges on redelivery and protect user edits and deletion. Set a bounded timeout, retry infrastructure failures, route exhausted messages to a dead-letter queue, and clean up temporary audio even after crashes.
- Show queued, processing, completed and failed states. Preserve an available local score if AI fails. Refresh status across reloads and devices. Never block a Vercel request for the duration of generation.
- Generate a full piano score from authorized audio with optional GPT transcription and a local fallback. Persist versioned outputs in S3. Test an eight-minute job, closing the browser, duplicate delivery, malformed responses, timeouts, recovery and deletion before production rollout.

## P0 · Sign-in, uploads and scores

- Brand all customer-facing screens MaiPiano. Google and verified email/password sign-in must restore the same private library. Require sign-in before every audio transcription, including sample audio and the converter handoff. Require sign-in for My Library, the MusicXML editor and Favorites. Closing sign-in must leave protected actions locked. Public visitors can browse and use the local converter.
- Accept authorized MP3, WAV and M4A files. Report invalid, oversized, silent or unsupported recordings clearly. Save every generated MusicXML, piano playback MP3 and printable PDF in private S3 with the authenticated owner and revision. Keep the source file in the browser and explain temporary GPT processing separately. Preserve access to older archived recordings.
- Route Transcribe and Upload audio to `/transcribe`. Show the recording’s waveform and allow local playback, seeking, trimming and reset. Preserve the selection through sign-in and checkout. Only transcribe and review the selected range. Keep purchases tied to the original file. Let signed-in users resume a draft in the same browser for 24 hours or discard it. Support optional title and composer, Original, Classical piano, Bossa nova, Pop ballad, Jazz piano, Blues, Ragtime, Cinematic and Minimalist articulation, and Standard, Spacious or Compact PDF spacing. Preserve choices through sign-in and checkout.
- Ask which piano version the customer wants before generation. Beginner (easy) emphasizes the melody and sparse bass. Intermediate preserves more rhythm and manageable chords. Advanced keeps all supported notes. Show the saved level and score settings as read-only details.
- Use the [piano sheet music skill](skills/piano-sheet-music/SKILL.md). Every style addition or change must update the skill, selector guidance, arrangement rules and tests together. Aim for professionally engraved piano grand staff, legible rhythms, faithful rests, known pickups, restrained credits and balanced page breaks. Never invent missing notes, tags, dynamics or decorations. Support preview, notation corrections, printable PDF, editable MusicXML and MP3 playback for each level.
- With consent, use GPT-6.3 Astra to transcribe the selected audio. Supply Basic Pitch estimates as hints and retain the draft if validation or processing fails.

## Appearance and client-side editing

- Give each new account one random Cat Orchestra avatar. Render the saved avatar in the first HTML response on mobile and desktop so a reload never flashes **Sign in** for an active account. Let users select any of the 12 available portraits from account settings and keep their choice across devices.

- Follow the device color scheme by default. Offer a System, Light and Dark radio group under Profile → Appearance and a compact selector in the footer. Keep theme controls out of the navbar. The profile offers regular sign-out only. Omit device import and manual all-device logout. Remember the preference on the device. Keep print previews and exported paper white.
- Offer visual MusicXML corrections from personal scores and a local file picker in My Library. Keep import, engraving, edits, undo, redo and export in the browser. Keep the original unchanged. Only sync a new copy to an account after the user chooses to save it.
- Select a note on the page or with the keyboard. Correct pitch, timing, staff and duration or remove a detection. Keep the engraved preview, MusicXML and PDF consistent. Explain input and notation limits before import.

## P1 · Paste a YouTube or Spotify link

The requested experience starts with a pasted track or video link and ends with a score. Save the link as a reference and ask for a matching recording the customer can supply or access through an authorized file library. Keep the link out of model input. A URL alone cannot start transcription. No MP3 conversion is required for supported uploads.

Do not download, extract, record or send streaming content to GPT. [YouTube API policies, III.I.7](https://developers.google.com/youtube/terms/developer-policies) restrict audio separation. [Spotify Developer Policy, III.13–14](https://developer.spotify.com/policy) prohibits analysis and AI ingestion. Link-only processing depends on a separately authorized audio source and provider permissions. Future file-library matching must confirm the selected recording before submission.

## P1 · MP3 converter

Offer a standalone `/mp3-converter` linked from Transcribe and storefront footers outside Home. Keep it out of the navbar. Accept local audio or video, including MP3, up to ten minutes and 100 MB. Support loop preview, fades, output filename and bitrate selection. Preview a waveform, trim by dragging or entering times and convert the selection or the full recording locally to MP3. Offer downloads for all selections. Allow a handoff to the playing-level prompt for selections up to five minutes, carrying through any optional Spotify or YouTube bookmark. Conversion must work without sign-in, uploads to third parties or paid AI calls. No URL-only media extraction. Verify mono, stereo, duration, invalid files and privacy.

## P1 · Discovery and pricing

- Use Next.js App Router paths for Home (`/`), Sheet Music (`/browse`), Favorites (`/favorites`) and My Library (`/library`). Link the logo to Home and show Home first in the navigation. Keep old fragment bookmarks working. Give the home page one prominent Upload audio button and omit the AI badge and How it works links. Show the visitor’s local year in the copyright line automatically.

- Keep sign-in in the mobile top bar and menu. Show only recent submitted queries in the search dropdown. Keep typing on the current page and submit to a shareable `/browse?text=...` URL. Support direct links, Back, Forward and clearing search history.
- Display notation in every catalog thumbnail. Show personal transcriptions in the same responsive card grid with their own notation previews, playback and sync status. Open transcriptions at private `/library/[id]` pages with the full score reader, piano playback, read-only settings, MusicXML editing and downloads. Link catalog cards to shareable `/scores/[id]` pages with playback, zoom, print, download, save and share. Respect edition access and credit audio sources. Prefer authorized recordings and distinguish MIDI playback.
- Open the signed-in MusicXML editor on its own page. Support undo and redo with keyboard shortcuts and toolbar buttons, preserve the original, and open the saved copy in the reader.
- Keep Favorites inside My Library and off the top navigation. Show the favorite button and public like total only on the score page. Keep both off catalog cards. Count each account once per score, include existing favorites and subtract removals. Keep account identities private. Show the floating 30-second player on Home, Browse and both My Library tabs when a preview starts. Align the score-page header with its full-width reader. Open Two pages in full screen, fitting a pair at 100% zoom and centering any unpaired final page. Preserve zoom, measure playback and single-page printing.
- Play MIDI with sampled acoustic piano keys. Let readers click a measure, follow its highlight, seek, pause and loop. Start playback at the chosen timeline position even when paused or before the first play. Keep live recordings separate from score playback. Support both free Letter editions, owned and free A4 editions, and visible bars within the 30-second preview for locked scores.
- Popular sheet music is a responsive carousel. Support keyboard, touch and pointer controls. Offer real licensed or public-domain sheet music including Für Elise and Clair de Lune, working previews, source credits and downloadable PDFs. Allow guests to read, print and download complete PDFs for all eight current pieces on the score page. Keep download buttons off cards. Retain ownership checks on paid MusicXML and MP3 files.
- Maintain a $100 maximum monthly OpenAI review budget with headroom, separate from subscription fees and AWS costs. Confirm provider credits and actual costs before launch. No secrets in the repository.
- Require a verified Stripe payment before detection. Start with $4.99 USD per recording up to five minutes. Confirm pricing before taking live payments. Include one selected level, edited copies, retries and repeat downloads. Start generation automatically on a dedicated status page after payment. Ask for a file and level first and validate the audio before checkout. Resume the same purchase after interruptions.
