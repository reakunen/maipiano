# Training a two-hand piano arrangement

## Piano Cover pilot

**December 2026 · AWS training and local arrangement evaluation.** The optional mixed-recording method uses a new left-hand texture classifier, the existing melody ranker and a constrained search. It does not train on uploads, ratings, competitor scores or recordings. The acoustic detectors use existing weights. The browser default, solo detector, isolation method and faithful **Full song for piano** option remain available. See [training commands](backend.md#piano-cover-pilot) and [audio comparison](../inference/README.md#compare-piano-cover).

The [December 31 follow-up](arrangement-sources.md) screens 153 more historical scores, identifies five possible recording and arrangement pairs and evaluates a separate staff classifier and timing check on 26 synthetic mixes and two historical recordings. This local study did not update the AWS inputs or the active worker model.

### What was trained

[Training](../scripts/train-cover.py) uses the historical voice and piano editions in the [existing split](../scripts/voice-sources.tsv), excluding the solo works, plus [26 validation scores](../scripts/cover-validation.tsv) from Schumann’s [Myrthen, Op. 25](https://imslp.org/wiki/Myrthen,_Op.25_(Schumann,_Robert)), Breitkopf & Härtel, plate R.S. 120, IMSLP 270905. The [OpenScore Lieder encodings](https://github.com/OpenScore/Lieder#license-and-acknowledgement) are CC0. The [edition metadata](https://github.com/OpenScore/Lieder/blob/38c5db510224d9facdc4b08d741fc788cfb58ea8/data/scores.yaml) and encodings share a pinned revision. Check work families and hashes before slicing. The private training snapshot includes the verified sources and manifests. The parser discards lyrics. No lyrics or source scores are bundled with the worker.

Each two-quarter-note window has one lower-staff attack label. The classes are silence or a continuing hold, a single anchor, repetitions of one pitch, changing single pitches and chords. Eighteen features describe the sung line, piano upper staff, a simulated monophonic low tracker and neighboring activity. The bass proxy uses the lowest attack up to MIDI 54. This exposes some of the target rhythm and uses cleaner evidence than a live recording. A successful classification does not establish that a generated accompaniment sounds good.

The [export](../lib/cover-model.json) contains 12 rounds of five depth-two gradient-boosted trees and smoothed transition counts. The [TypeScript evaluator](../lib/cover-texture.ts) checks feature and probability parity against a Python example. The [decoder](../lib/piano-cover.ts) keeps up to eight paths over two bars. It can prefer a previously chosen texture when the melodic contour returns. Each window still needs independent evidence. A new pattern requires a single, sustained low anchor, compatible third and fifth, reliable beat timing and space beneath the tune. Weak windows retain eligible detected attacks without embellishment. A missing hand or inadequate coverage can trigger the faithful path.

| Development split | Works | Windows | Training majority accuracy | Classifier accuracy | Macro F1 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Schubert fit | 58 | 5,224 | 52.45% | 71.96% | .5013 |
| Schumann validation | 26 | 1,550 | 60.32% | 61.23% | .3743 |
| Schumann development test | 20 | 1,404 | 54.70% | 57.55% | .3528 |

The majority rule always predicts chords. These groups informed development and model selection. The small gains outside the fitting set and low macro F1 warrant keeping the model as one preference within the search. A fresh, blind evaluation remains necessary.

### AWS training

The [training project](../training/README.md) fits this classifier on demand in Oregon. It checks both sets of exported weights against the same evaluation groups and two frozen synthetic controls. The report records runtime versions, all input digests, both model digests, per-split statistics, timing, coverage and playability. It always requires a separate release decision. No customer audio, edits, ratings, historical recordings or third-party transcription results enter the project.

The first AWS run on December 30, 2026 Pacific time succeeded in about 80 seconds. It used Python 3.11.18, scikit-learn 1.9.1 and Node 22.23.5 on a small Linux CPU build. It returned `reproduced` with zero failed checks. The 3,678-byte model matched the local export exactly, including SHA-256 `9c99890fd355693b71127e2eab0d0c69158a81752976472318fe69c55965ad0f`. All split metrics agreed with the table above. The replays retained 45 and 44 of 45 melody attacks and all 30 bass anchors each. They also produced 29 and 27 extra lower attacks. This run verifies the training pipeline. It does not establish an improvement over the development model.

To inspect that run without starting another build, use `python3 -B -m training.cloud report 6d5092b1-b7f3-40fc-a22c-72ea26ca8e34` from the repository root with the local MaiPiano AWS profile.

### Detector comparison

The [controlled multitrack](../scripts/cover-fixtures.py) renders an original study twice, with a constant pulse and a sustained tempo shift. It contains a synthetic vowel-like lead, repeated notes, an octave leap, an instrumental break, silence, bass, chords and percussion. These related controls were used to develop the pipeline. On full clips, Demucs six-source separation and CREPE tiny on the combined upper stems reached melody onset F1 of .938 and .989. Four-source separation gave .894 and .875. Neither isolated vocal stream captured the synthetic lead. This explains the need for the upper-line candidate and limits what the controls say about singers.

On the six-source isolated bass, Basic Pitch gave onset F1 of .923 and .906. pYIN found the pitches but its onset lag put all 30 events on each clip outside the 50 ms tolerance. Refining onsets against the local rise in signal energy matched all 30 on each. Beat F1 was .992 and .946 for optional [Beat This!](https://github.com/CPJKU/beat_this#license), versus .985 and .899 for librosa. Keep checkpoint provenance and training-data review separate from code licensing. The [SOME releases](https://github.com/openvpi/SOME/releases) with noncommercial terms are excluded.

For an additional stress test, the [historical manifest](../scripts/cover-history.tsv) pins sample-pack excerpts from the [Library of Congress Citizen DJ public-domain collection](https://citizen-dj.labs.loc.gov/loc-jukebox-popular/use/). The middle six seconds or less of each of 30 selections totaled 173.8 seconds. On six-source stems both CREPE variants returned vocal notes on 29 clips. Full used about 62.9 local CPU wall seconds per audio minute, tiny 5.2. Four-source separation with tiny returned notes on 27 clips. Neither separator yielded a usable pYIN bass event on this set. These are presence and runtime checks without aligned labels.

### Sectioned worker comparison

Each request used the same PCM, two overlapping sections, the worker’s scoring function, Adaptive and automatic exports. No GPT, manual edits or production jobs were involved. Timings include local inference and scoring and exclude rendering. Fresh inference and cached replay produced byte-identical MusicXML and MP3 files for each request. PDF layout was also checked visually. The source reference lists melody and bass attacks only. Each result aligns its first attack once. Exact pitch within 50 ms counts once. The melody is the highest right-hand attack and the bass is the lowest left-hand attack per onset.

| Study | Request and pass | Seconds | Melody matches | Melody onset F1 | Melody release F1 | Bass matches | Extra lower attacks |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Steady, 39.20 s | Full song, raw | 24.8 | 4/45 | .075 | .000 | 30/30 | 16 |
| Steady | Cover, phrase | 27.6 | 45/45 | 1.000 | .711 | 30/30 | 29 |
| Tempo change, 36.32 s | Full song, raw | 17.8 | 2/45 | .038 | .000 | 3/30 | 43 |
| Tempo change | Cover, phrase | 22.0 | 44/45 | .978 | .711 | 30/30 | 27 |

Both covers used the upper-line fallback. The improvement combines detection, beat alignment and arrangement changes. It cannot be attributed to the trained classifier alone. The tempo change was marked at the ninth complete measure from 100 to 117.6 BPM. Both covers preserved the leap, reattacks and two long right-hand gaps, with no counted octave errors. Mean absolute melody release error was about 52 ms on matched notes. A first pass used nearly continuous eighth notes. Penalizing dense left-hand rhythms under busy melodic lines reduced extra attacks from 65 and 69 to 29 and 27 on replay, while preserving the reference bass anchors. The bass reference penalizes every new accompaniment attack. Bass onset F1 fell from .789 to .674 on the steady study and rose from .079 to .690 with the tempo change. Playing the correct anchors is insufficient evidence of a good reduction.

To isolate the model’s influence, replay the same detections while replacing all five classifier probabilities with 0.2 and leaving transition counts and search costs fixed. That changed the selected texture in 6 of 33 windows on the steady study and 5 of 33 on the tempo change. Flattening the transition counts as well changed 3 and 2 windows relative to the trained version. The comparison confirms that the learned preferences affect the output. It does not measure listener preference.

A full 30.39-second [historical vocal excerpt](https://citizen-dj.labs.loc.gov/loc-jukebox-popular/remix/?itemId=jukebox-133443) took 17.5 and 20.5 seconds. The cover request ran vocal cleanup, then fell back to faithful scoring. Listening and inspection found less rapid pitch flutter but remaining octave and rhythm errors, with no left-hand part. Across the six exports the bar duration, held span over an octave and crossing checks flagged no violations. A missing hand can pass all three checks.

**Release decision.** Keep the flag disabled. Test fresh, authorized modern mixes paired with independent pianist reductions, including at least the 30-work pilot below. Measure attacks, releases, octave errors, silence, accompaniment density, hand coverage, reach, fallback rates and correction time by work. Blind-review matched playback and PDFs with pianists. Require a credible preference improvement without regression in melody, rests or playability, plus acceptable runtime and commercial clearance for each model. The current study cannot establish parity with Songscription.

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
