---
name: piano-sheet-music
description: Prepare, simplify or professionally engrave piano sheet music from an authorized recording, existing notation or an identified public-domain edition. Use for level-specific piano transcription, score cleanup, printable PDFs and editable MusicXML.
---

# Piano sheet music

## Ask the pianist

If the requester hasn't specified a level, ask “Which version would you like to play — Beginner (easy), Intermediate, or Advanced?” Wait for their choice before making a reduction. Accept “easy” as Beginner. If they request all three, produce separate labeled editions. Honor any hand, reach, notation or page-size preferences they already supplied.

Identify the exact source and passage. If missing, ask for it alongside the level. Work from supplied files, authorized recordings or an identified public-domain score or edition at least 95 years old. Treat streaming links as references. Preserve rests and genuine gaps. Ask for missing material when necessary. Never fill a gap from memory. For faithful transcription, never invent accompaniment, notes, fingering, pedal, dynamics or ornamentation.

Always use Adaptive for new recordings in the MaiPiano transcription form. Use detected note speed, chord size and hand movement to select one of the three levels below. Preserve the levels on existing scores.

## Prepare a playable reduction

Keep an immutable copy of the source events. Build each edition from it independently. Preserve the key, meter, pickup, phrasing, essential rhythm and recognizable melody. Prefer documented score markings over estimates. If major/minor is ambiguous, use the supported key signature without claiming a mode.

- **Beginner (easy)** — Favour a single melodic line and sparse bass anchors already present. Reduce dense runs to their structural attacks. Avoid simultaneous stretches, busy accompaniment, hand crossings and unnecessary ties. Simplify further if specific mobility needs warrant it.
- **Intermediate** — Retain characteristic syncopation and broken chords. Thin dense voicings to playable intervals within each hand. Preserve the outer voices and important harmonic changes. Check the transition between consecutive hand positions.
- **Advanced** — Preserve the full supported texture, independent releases and expressive detail available in the source. Handle cross-staff passages deliberately. Do not embellish for difficulty.

For audio, review noisy detections, pedal echoes, octave duplicates, hand assignment, tempo doubling and pickup alignment. Keep ambiguous passages identifiable for the requester outside the printed score. Tell them when the output is an automated estimate.

When a dense mixed recording has repeated bass anchors, compare the left hand in isolation and together with the melody. Prefer connected, reachable movement through chord tones supported by the recording. Use learned interval counts to rank those choices. Leave silence intact when a connecting tone or continuing release lacks audio evidence.

For a vocal mix, compare the right hand to the isolated singing. Treat vibrato, slides and brief tracker dropouts as possible parts of one sustained note. Preserve intentional repeated syllables, short pickups, expressive leaps, rests and instrumental answers. Test the same input through the sectioned inference path. Confirm the arrangement actually ran, then listen to the piano rendering and inspect both staves. Note counts and interval statistics alone cannot establish accuracy. Keep any hand-edited reference separate from the automatic output.

### Piano Cover for mixed recordings

Only an explicit Piano Cover request permits writing new accompaniment. Keep the detected melody intact. Prefer a quiet bass, a broken chord or a small chordal answer within the reach of one hand. Require a supported pulse, stable bass, clear chord quality and room below the sounding melody. Preserve long holds, changes of root, breaks and ambiguous passages with the detected material. Keep **Full song for piano** available for faithful reductions.

Use Adaptive and Original as usual. Write the part once before level reduction. Do not regenerate it on playback or export. Compare both requests on the same authorized clip through overlapping sections. Verify the actual pass, fallback locations, pickup, tempo changes, sustained pitches and releases on both staves. Listen to each hand separately and together. Report a missing part even if the pipeline succeeded.

## Preserve the articulation of saved scores

Use Original for all new MaiPiano transcriptions. Do not prompt for piano style. Honor stored treatments only when playing, editing or exporting older scores. Analyze tempo, key and meter from the source before applying the style. Apply it once to a fresh level reduction. Keep pitches, onset times, hand assignments, meter and genuine silence intact. Shape the balance with playback velocity and shorten releases only where supported. Never invent a bass pattern, swing subdivision, chord, ornament or performance marking to suggest a genre.

- **Original** — Keep the timing and dynamics of the detected notes.
- **Classical piano** — Bring out the upper melody and soften the accompaniment.
- **Bossa nova** — Shorten chords and accent existing offbeats. Works best with a syncopated recording.
- **Pop ballad** — Let the melody ring over softer chords and a gently pulsing bass.
- **Jazz piano** — Give offbeat chords a crisp release and keep the bass light.
- **Blues** — Lean into the backbeat and let the bass notes ring.
- **Ragtime** — Keep the left hand short and springy. Highlight syncopation in the right hand.
- **Cinematic** — Emphasize low downbeats and long melody notes over quiet inner voices.
- **Minimalist** — Even out the dynamics and give each note a short, clear release.

Treat the highest simultaneous right-hand note as the melody. Use the recorded pulse for accents and count dotted-quarter pulses in compound eighth-note meters. With a sparse source, let the treatment remain subtle. Compare the styled edition with Original at the same level and check that shortened releases leave correctly notated rests in both staves.

When adding or changing a MaiPiano style, update the style list and guidance in `lib/score.ts`, its treatment in `lib/arrangement.ts`, and this guide together. Verify that previously styled scores still play as saved. Run the arrangement tests before shipping.

## Engrave and verify

Use a piano grand staff with brace, aligned barlines, clear clefs, conventional accidentals and rhythmically legible beaming. Keep pitches tied across barlines and split voices only where supported. Balance system spacing and page turns, avoid an isolated final measure, and give the notation room to breathe.

Use a restrained title, supplied composer or attribution, and a discreet edition label if useful. Omit unknown credits. Keep the page clean of illustrations, logos, marketing copy and invented markings. Default to a printable portrait PDF and editable MusicXML unless the requester specifies another format.

Check duration totals on each staff, accidental resets, ties, pickup, and alignment against the source. Review the hardest passage at the chosen level. Open the MusicXML in an engraving engine and inspect every rendered PDF page at print size. Fix clipped stems, collisions, confusing rests, broken fonts and awkward page breaks before delivery. Briefly describe any reductions and remaining uncertainties.
