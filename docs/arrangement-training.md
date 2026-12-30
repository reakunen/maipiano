# Training a two-hand piano arrangement

**Decision for the next experiment, December 2026.** Rank melody and accompaniment candidates separately over two to four bars, then evaluate the complete piano part. Give it the notes and audio evidence the detector heard, including plausible alternatives. Let the player’s chosen level limit reach, speed and simultaneous notes. Keep the raw detection available. Keep the existing processing path for solo piano.

## Two-hand phrase model

The [trainer](../scripts/train-voices.py) fits two gradient-boosted classifiers with 56 depth-three trees each. Each ranks competing pitches using motion to and from nearby notes. The [worker](../lib/voice-leading.ts) loads their [aggregate weights](../lib/voice-model.json) locally. No model service, user recordings, feedback records or GPT calls are involved in fitting or running these classifiers. This change applies to the steady, dense mixed-recording pass when the worker is deployed. It leaves the solo-piano detector unchanged.

### Sources and split

The [manifest](../scripts/voice-sources.tsv) pins the split, paths and SHA-256 checksums. The CC0 [OpenScore Lieder Corpus](https://github.com/OpenScore/Lieder#license-and-acknowledgement) provides the sung line separately from both piano staves. The [source metadata](https://github.com/OpenScore/Lieder/blob/38c5db510224d9facdc4b08d741fc788cfb58ea8/data/scores.yaml) identifies the historical editions. The six solo transcriptions use public-domain Mutopia encodings.

| Use | Scores | Source |
| --- | ---: | --- |
| Fit | 58 | Schubert, Die schöne Müllerin, Winterreise and Schwanengesang. Breitkopf & Härtel, 1895. IMSLP 03233, 60822 and 60828 |
| Fit | 1 | [Ascher, Alice, Where Art Thou?](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=449), Nicholson & Co., 1890s |
| Evaluation | 20 | Schumann, Frauenliebe und Leben and Liederkreis Op. 39. Breitkopf & Härtel, 1885. IMSLP 51733 and 270920 |
| Evaluation | 5 | [Toledo's piano transcriptions of Verdi's La Traviata](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1214), Nueva Biblioteca Musical Económica, 1857–69. Five movements of the same opera |

For songs, the highest newly attacked vocal note supplies the melody. In solo scores the upper staff's highest attack is a proxy, which can miss an inner melody. The lowest new lower-staff pitch supplies the bass. Long ties are counted once. Neighboring attacks can be up to two quarter notes apart. We learn from **10,428 melody and 14,283 bass targets**. Features describe direction, distance, changes in direction and the two surrounding attacks on either side. The closest previous and next attacks are required. The outer ones can be absent.

Octave challenges pair a target with each synthetic octave neighbor. Melody challenges also compare the target to other pitches in the piano part at the same onset within one octave. Each onset gets equal weight within a task, including when there are many chord tones. Ties earn half credit. The bass model sees only octave challenges because predicting the lowest member of a known chord would reveal the label.

### Evaluation

These are pairwise ranking percentages with a known attack time, the correct pitch among the choices and equal acoustic support. The two-neighbor rule minimizes the total distance to the previous and following pitches. In the noisy test, each surrounding pitch independently has a 20% chance of moving up or down by five or twelve semitones. The trainer evaluates the exported trees including rounding.

| Material and choice | Attacks | Two neighbors | Trees | Noisy neighbors | Noisy trees |
| --- | ---: | ---: | ---: | ---: | ---: |
| Schumann melody vs piano | 1,498 | 91.47 | 93.79 | 85.15 | 89.18 |
| Schumann melody octave | 2,356 | 99.48 | 99.30 | 93.47 | 94.06 |
| Schumann bass octave | 3,648 | 89.27 | 90.20 | 85.99 | 87.63 |
| Verdi melody vs piano | 1,627 | 89.27 | 95.00 | 83.05 | 89.89 |
| Verdi melody octave | 4,555 | 95.57 | 96.45 | 90.79 | 91.88 |
| Verdi bass octave | 5,236 | 89.65 | 92.97 | 85.85 | 90.34 |

The [TypeScript benchmark](../scripts/benchmark-voices.mjs) checks transfer on the six catalog works below. It keeps attacks on an eighth-note grid and tests the worker's preference alone with clean surrounding attacks. The independent trees slightly lost to the simple rule on melody octaves. This informed our choice to use the two-neighbor rule on that task and defer ties to existing detection logic. The benchmark counts abstentions as ties. These pieces are outside the fitting set and were used to select the final rule, so a future release evaluation needs fresh examples.

| Choice | Attacks | Two neighbors | Trees | Worker preference |
| --- | ---: | ---: | ---: | ---: |
| Melody vs piano | 917 | 86.80% | 92.00% | 90.27% |
| Melody octave | 1,863 | 94.19% | 93.79% | 94.19% |
| Bass octave | 2,187 | 77.58% | 85.06% | 85.06% |

In recordings, only two competing candidates with confident single detections nearby receive a preference. Bass candidates must be one octave apart. The maximum relative adjustment is 0.06 for bass and spectral candidates, 0.12 for vocal detections. Other cases retain the existing logic. The ranker cannot recover a missing note, decide the rhythm or verify playability on its own. These scores give no estimate of end-to-end audio accuracy, how often competing detections occur, or pianist preference on pop songs. Run the licensed audio trial below before making those claims.

## Where MaiPiano loses information

1. The [motion trainer](../scripts/train-bass.py) retains the lowest pitch at each lower-staff onset. Its interval table excludes chords, wide leaps and disconnected passages. This is a useful statistic for flowing single notes. It cannot learn when to switch to block chords, drop out or change inversion.
2. The [mix pass](../lib/mix.ts) chooses one bass detection per slot. The [voicing pass](../lib/mix-harmony.ts) operates in four-beat meter, requires a stable detected root, and looks for at least four identical bass strikes in a specific register. A walking line, a held bass under a changing chord, and a sparse verse can all bypass it. The path search ranks pitch choices after onset selection, within one bar at a time.
3. In the [specialist path](../worker/pipeline.ts), optional GPT review sees one weak passage. The [edit contract](../lib/passage.ts) permits pitch changes on low-confidence events in a ten-second window. It cannot merge attacks into a hold, alter a rest or supply a missing chord. The separate whole-clip GPT path has a different contract. These are code paths, not evidence that an individual production job called GPT.

## What the scores tell us

Run `python3 scripts/probe-texture.py` with Python 3.10+ and the six bundled [public-domain scores](../private/scores/README.md) named in the script. It runs offline using the standard library. No account, API, customer data or media download is involved. It fits small count models in memory and discards them.

The six pieces contain **2,621 lower-staff attacks**, of which **1,556 (59.4%)** involve two or more simultaneous pitches. A staff is only a proxy for a hand. These scores are classical pieces and ragtime, with a heavy Joplin contribution. Their proportions are unsuitable as targets for a pop song. The six works are outside the bass motion training manifest, though some also appear in the separate rhythm trainer. The experiments here use neither saved model.

| Catalog encoding | Lower-staff attacks | Attacks with chords | Silent sixteenth positions |
| --- | ---: | ---: | ---: |
| Clair de Lune | 537 | 20.7% | 0.5% |
| Für Elise | 328 | 14.3% | 44.6% |
| Maple Leaf Rag | 575 | 92.0% | 2.3% |
| Prelude in E Minor | 173 | 99.4% | 8.7% |
| The Entertainer | 583 | 71.9% | 4.3% |
| Waltz in B Minor | 425 | 65.4% | 2.7% |

Silence here means no active lower-staff event on the encoded grid. The calculation ignores pedal resonance. A model that learns a fixed average chord density would overfill Für Elise and strip harmony from the Prelude. Include sparse and dense examples in every evaluation and report them separately.

### What changes in the right hand?

The upper staff contains **3,131 attacks**. Of these, **1,055 (33.7%)** are chords. The share ranges from zero in the Prelude to 51.3% in The Entertainer. In the Prelude the lower staff handles nearly all the chord changes under a single upper voice. A melody detector needs to preserve that contrast. A top note alone is only a proxy for a melody, especially in arpeggios and cross-staff passages.

With 25% independent simulated label errors, upper-staff single-note versus chord accuracy was 74.94% before smoothing, 76.38% using neighboring attacks, and 72.46% using matching bar positions. Applying the bass pattern to the treble blindly would make this test worse.

### Can the previous bar help the left hand?

Train on three composers, evaluate on the fourth, then rotate. Given known attack positions, randomly flip the single-note versus chord label. Estimate how often labels agree between adjacent attacks or between attacks at the same position in consecutive measures. Use forward and backward probabilities to combine noisy observations with the learned transition rates. The noise level is known. Each work runs through 50 seeded trials. Results pool attacks across all pieces.

| Simulated errors | Input accuracy | Adjacent attacks | Matching position across bars |
| --- | ---: | ---: | ---: |
| Independent, 10% | 89.93% | 87.63% | 93.19% |
| Independent, 25% | 74.93% | 77.16% | 85.18% |
| 25% with a 90% chance of reusing the previous bar’s error flag | 74.73% | 75.43% | 72.54% |

The last row is why this model stays offline. A recurring drum hit or overtone could fool a detector on every repetition. Repetition alone cannot establish that a pitch was played. Require fresh acoustic evidence and reduce the influence of similar bars when they share the same uncertainty.

### Can it choose when to play?

The second test hides four consecutive sixteenth-note positions at a time. It predicts rest, hold, single attack or chord attack. A fresh attack takes precedence over a sustained tone. Each position gets tested once with clean labels outside the gap. Count tables back off from detailed contexts to simpler ones with at least five observations. The balanced variant divides each class count by that class’s frequency among the training composers.

| Context | Rest F1 | Hold F1 | Single F1 | Chord F1 | Mean F1 | Extra / missed attacks |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Gap edges and subdivision | .183 | .738 | .400 | .443 | .441 | 980 / 830 |
| Add matching positions one bar either side | .095 | .850 | .592 | .697 | .559 | 751 / 238 |
| Add class balancing | .274 | .832 | .558 | .710 | .594 | 847 / 198 |

F1 combines precision and recall. Mean F1 weights the four classes equally. Balancing recovers more rests and also adds 96 false attacks versus the unbalanced cross-bar model. A high average can hide an intrusive bass line. These are exploratory symbolic tests with known meter. They measure neither audio transcription accuracy nor pianist preference.

### Can both hands recover the same missing beat?

Hide one quarter note simultaneously on both staves. Retain the original 32nd-note grid because several upper-staff attacks fall between sixteenths. Train separate four-state predictors, then compare with a single predictor over all sixteen possible state pairs. Each fold holds out a composer. The last column measures whether both hands attack at the same instant, independent of pitch. The grid differs from the lower-staff-only test above.

| Model | Right macro F1 | Left macro F1 | Both attack F1 |
| --- | ---: | ---: | ---: |
| Separate, local context | .374 | .379 | .484 |
| Separate, local and bar context | .487 | .593 | .649 |
| Joint, local and bar context | .377 | .536 | .531 |

On these six pieces the separate models made better predictions, including on simultaneous attacks. The joint model has fewer examples per state. All three models struggled with rests. These results describe timing and texture under artificial masking. They cannot tell us whether the right pitches were recovered or whether someone would enjoy playing the result. The live arrangement code uses none of these experimental tables.

### What the worker does today

The [mix pass](../lib/mix.ts) and [performance arranger](../lib/performance.ts) compare competing lead detections using confidence, duration, velocity and a bounded preference for continuity. Strong evidence can still support a leap. The dense mix pass protects confident repeated lead detections from backing-pattern suppression. It caps the duration of selected non-octave inner notes at their detected length. During mixed-score assembly, a held note in either hand limits optional harmony. A new outer voice can release a conflicting tail. Bass and inner attacks are softened when they would mask an active lead. These rules do not modify the source events or the solo-piano path.

## What to extract from a score

Prefer a verified MusicXML or MuseScore source paired with an edition record. Keep the measure map through pickups, repeats, endings, meter changes and tuplets. Preserve separate sounding and written durations. Merge tied continuations for attack labels. Keep the notation needed to write the ties back. Mark unresolved staff crossings or hand changes for review. MIDI alone loses some of these distinctions.

| Unit | Labels to keep | What the model can learn |
| --- | --- | --- |
| Subdivision | Beat position, accent, rest, held voice, new single note or chord, pedal | When to leave space and when to rearticulate |
| Attack | All pitches, ordered intervals from the bass, span, bass scale degree, inversion, hand and voice | Chord shape and register without tying the rule to a single key |
| Phrase | Pattern changes, cadence, melody density, distance below the tune, leaps in semitones per second | Whether the bass supports the tune and is reachable at tempo |
| Audio alignment | Beat map, onset strength, low-frequency sustain, separated bass and harmony, uncertainty and alternate downbeats | Which notated choices the source actually supports |

Separate inputs available at inference from reference labels. For instance, a corrected bass inversion is a training target. Feeding the corrected inversion back as an input would give a misleading benchmark. Estimate beats and chords from the mix for the main test, then compare with clean reference timing to isolate alignment errors.

## Data plan

- For symbolic pretraining, extend the verified [Mutopia manifest](../scripts/bass-sources.tsv) with full chord groups. Screen [OpenScore Lieder](https://github.com/OpenScore/Lieder#license-and-acknowledgement) by source edition and provenance. The CC0 encodings include a separate sung line and piano accompaniment. Remove lyrics and use them to study how accompaniment changes under an active melody. A pianist arranging for two hands must also find room for the sung melody.
- For timing tests, [Vienna 4×22](https://github.com/CPJKU/vienna4x22) offers aligned scores and performances with attribution requirements. Keep every performance of a work in the same split. Exclude [MAESTRO](https://magenta.withgoogle.com/datasets/maestro) and [ASAP](https://github.com/fosfrancesco/asap-dataset) from the commercial training pool without separate permission. Both list noncommercial terms.
- For the actual mixed-song task, start with a pilot of 30 original or expressly licensed mixes with pianist-written reductions. Include held bass, syncopated drums, changes within a measure, pickups, triple meter and quiet verses. Record rights, source hashes, work family, arranger, level and alignment confidence. Group covers, transpositions and repeated sections by work **before** windowing. Freeze a blind test split. Expand the corpus if the pilot exposes a gain. Thirty recordings are a feasibility test.
- Pair a mix with the pianist’s aligned MusicXML, a beat map and optional stems. [POP909](https://github.com/music-x-lab/POP909-Dataset) illustrates separating melody, secondary melody and accompaniment. [Pop2Piano](https://arxiv.org/abs/2211.00895) and [PiCoGen2](https://arxiv.org/pdf/2408.01551) motivate aligned pairs and pretraining on piano. Their performance outputs do not establish engraving quality or authorize reuse of their music.

## Training and release plan

1. Log candidate coverage on licensed evaluation clips offline. At each slot, can the decoder represent the pianist’s choice, including a rest? When the answer is no, improve candidate generation first. Retain alternatives across barlines, including changing inversions, short answers and sustained bass. Respect the detected key and keep intentional chromatic tones.
2. Fit a compact classifier per hand for the four states using timing, acoustic evidence, bass and melody context. Rank the playable alternatives with a second model trained on pianist choices versus detector errors. Include repeated false positives, misplaced octaves, dropped holds and overly busy inner voices as hard examples. Compare against the current decoder with the same detected inputs.
3. Compare the best melody and accompaniment paths together. Keep several alternatives per hand so an inner voice can move or drop out without moving the tune. Check held pitches as well as simultaneous attacks. Reward melody clarity and continuity across barlines. Penalize crowded low chords, crossed hands, unsupported strikes and jumps that are too fast at the actual tempo. Use [difficulty-aware reduction](https://arxiv.org/abs/1808.05006) and [voice and staff separation](https://arxiv.org/abs/2407.21030) as distinct evaluation tasks. Fall back when uncertain. Keep Beginner simpler without overwriting the detailed detections.
4. Use [GPT-6.3 Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra) as an optional second opinion. Send a short authorized ambiguous clip and two anonymized candidate renderings in randomized order. Ask which preserves the melody and pulse, identify suspect measures, and allow a tie or abstention. Reverse order on a subset and compare with independent pianists. Use disagreements for human review. Train the separate model on cleared references and human decisions. OpenAI’s [self-service fine-tuning API](https://developers.openai.com/api/docs/guides/supervised-fine-tuning) closed December 15, 2026. Keep calls within the existing monthly cap. This experiment makes none.
5. On pianist-labeled mixes, measure lead pitch and onset F1, octave errors, syncopation, inner-voice accuracy and melody releases. Report missing and extra bass attacks per bar, rest F1, held-note duration error, simultaneous attacks, unintended crossings, playable spans, and invalid measures per level and genre. Inspect sparse verses and dense choruses separately. Have pianists blind-compare matched playback and sight-read the PDFs. Count ties and bootstrap uncertainty by song. Require a credible preference win with no regression in rests, unsupported attacks, melody retention or playability before changing the worker.

The rating form collects optional private feedback. An opted-in low rating tagged “Left hand” identifies a failure to investigate. It supplies neither a corrected passage nor a recording. No script here reads customer data. A future correction program needs a separate explicit contribution flow, rights checks, de-identification, a withdrawal path and pianist validation before incorporating a corrected pair.
