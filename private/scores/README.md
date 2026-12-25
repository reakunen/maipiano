# MaiPiano catalog and demo checkout

## Music sources

The [Mutopia Project](https://www.mutopiaproject.org/legal.html) lists each encoding below as public domain. The store uses the unchanged A4 engraving from each page. Its editable downloads and audio use the corresponding LilyPond MIDI event data. No commercial recordings are bundled.

| Score | Historical source or date | Mutopia record |
| --- | --- | --- |
| Claude Debussy, Clair de Lune, Suite bergamasque | Fromont, 1905 | [1778](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1778) |
| Ludwig van Beethoven, Für Elise, WoO 59 | Breitkopf & Härtel, 1888 | [931](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=931) |
| Erik Satie, Gymnopédie No. 1 | [First published 1888](https://imslp.org/wiki/Trois_Gymnop%C3%A9dies_%28Satie%2C_Erik_Alfred_Leslie%29), Mutopia lists a Dover reprint | [37](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=37) |
| Frédéric Chopin, Prelude in E Minor, Op. 28 No. 4 | Peters, 1879 | [468](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=468) |
| Scott Joplin, The Entertainer | Original edition, 1902 | [263](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=263) |
| Johann Sebastian Bach, Prelude in C Major, BWV 846 | [The Well-Tempered Clavier I, first published 1801](https://imslp.org/wiki/Well-Tempered_Clavier%2C_Book_1_Nos.1-12%2C_BWV_846-857_%28Bach%2C_Johann_Sebastian%29), Mutopia's exact source unspecified | [5](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=5) |
| Frédéric Chopin, Waltz in B Minor, Op. 69 No. 2 | Peters, edited by Herrmann Scholtz, 1900 | [511](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=511) |
| Scott Joplin, Maple Leaf Rag | Original edition, 1899 | [23](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=23) |

Prices and difficulty labels in `lib/catalog.ts` are sample merchandising choices. These works and typesettings remain freely available from the linked sources. The PDF preserves the source's dynamics, page layout, repeats, and pedal marks. MIDI-based playback and MusicXML can differ. Timing is rounded to the nearest 32nd note, pickup bars are padded with rests, and the initial key signature and tempo are retained throughout. Review MusicXML exports for accuracy before selling.

The public catalog offers free US Letter copies of [Clair de Lune](https://www.mutopiaproject.org/ftp/DebussyC/L75/debussy_Ste_Bergamesq_Clair/debussy_Ste_Bergamesq_Clair-let.pdf) and [Für Elise](https://www.mutopiaproject.org/ftp/BeethovenLv/WoO59/fur_Elise_WoO59/fur_Elise_WoO59-let.pdf) in `public/sheet-music/`. The WebP previews there show the first two systems of each engraving, using the Letter version where available and A4 otherwise. Replace previews when updating the corresponding PDFs.

The checked-in data is ready to serve. To rebuild the private bundles, install Python and [mido](https://mido.readthedocs.io/) in a virtual environment and run `python3 private/scores/import.py`. Check the links and rights before adding or replacing any score. Keep the A4 and score data files outside `public/`. On custom hosts, include `private/scores/*.pdf` and `private/scores/*.json` with the Node server.

## Updating playback assets

Run these from the repository root. The generated assets are checked in.

- After changing PDFs or WebP crops, run `python3 scripts/measure-map.py` with PyMuPDF, Pillow and NumPy installed. Check each repeat, pickup and courtesy signature against the printed edition and update `lib/measures.ts` if the MIDI sequence changes. The generated JSON contains geometry and timing metadata only.
- To repack the piano, run `node scripts/pack-piano.mjs <directory>` with ffmpeg and the original CC0 Steinway B NoSus close-mic WAV files from [the credited source](../../public/credits.txt). Use the original filenames for velocity layer 3, round robin 1.
- After changing the instrument or MIDI, run `node --import tsx scripts/practice-audio.mjs` to refresh the lower-bitrate listening copies for just the free Letter scores. These are MIDI performances using acoustic samples. Keep recordings by individual performers in the separate preview directory.
- Run `npm test` and the browser checks in [the backend guide](../../docs/backend.md).

## Checkout setup

See the [backend setup guide](../../docs/backend.md) for Firebase Authentication, private S3 storage, and Stripe Checkout. Paid access uses the signed-in account and the S3 order ledger. Local demo purchases remain browser-only.
