# What improves the left hand in a mixed recording?

**31 December 2026 · Local experiment.** A new classifier recovers more lower notes from a detected piano part. Correcting the beat estimate matters for both hands. On the last seven synthetic clips the two changes together raised bass onset F1 from .214 to .709 and melody onset F1 from .291 to .535. The new model also played through more rests. On a historical orchestral recording the left hand was still empty.

**Decision.** Keep the [104-score AWS job](arrangement-training.md#aws-training) and the gated worker baseline unchanged. The audio tests measure recovery of detected notes. All 26 synthetic songs used the phrase pass in faithful mode. None triggered a newly composed accompaniment. These tests cannot establish commercial readiness or parity with another service.

## What the web search found

I compared 1,462 entries in the pinned [OpenScore Lieder metadata](https://github.com/OpenScore/Lieder/blob/38c5db510224d9facdc4b08d741fc788cfb58ea8/data/scores.yaml) with 5,882 records in the [Library of Congress National Jukebox data package](https://data.labs.loc.gov/jukebox/README.html). Composer and approximate title matching returned 31 possible links to 29 recordings. A title match alone says little about instrumentation, cuts, transposition or alignment.

Five leads have a recording, an encoded voice-and-piano score and a separately published piano transcription. I checked the digital score parts. The solo editions below are catalog leads. Their pages still need transcription, alignment and comparison by a pianist. No solo scan supplied a training label.

| Work | Recording | OpenScore ID and historical song edition | Solo piano lead |
| --- | --- | --- | --- |
| Gounod, *Le soir* | [Bass and orchestra, Victor 74272](https://www.loc.gov/item/jukebox-131349/), [1912 trade listing](https://www.worldradiohistory.com/Archive-Talking-Machine/10s/Talking-Machine-1912-09.pdf#page=49) | 29748062 · Choudens 1863, #258735 | [Gounod’s own arrangement](https://imslp.org/wiki/Le_soir,_CG_441_(Gounod,_Charles)#IMSLP258797), Choudens ca. 1865, four pages. First choice for a manual alignment study. |
| Schubert, *Die Forelle* | [Contralto and piano, Victor 87104](https://www.loc.gov/item/jukebox-131220/), [1912 trade listing](https://www.worldradiohistory.com/Archive-Talking-Machine/10s/Talking-Machine-1912-08.pdf#page=49) | 6900961 · fourth version, 1895, #10602 | [Liszt S.564](https://imslp.org/wiki/Die_Forelle,_D.550_(Schubert,_Franz)#IMSLP67827), Diabelli 1846. Check the version and repeats. |
| Bishop, *Home, Sweet Home* | [Voice and piano, 1901](https://www.loc.gov/item/jukebox-5742/) | 6486038 · ca. 1825, #119287 | [James Bellak, 1860](https://imslp.org/wiki/Home,_Sweet_Home_(Bishop,_Henry_Rowley)#IMSLP679643) |
| Sullivan, *The Lost Chord* | [Tenor and orchestra, 1912](https://www.loc.gov/item/jukebox-285285/) | 6205441 · ca. 1877–78, #75214 | [Wilhelm Kuhe, 1877](https://imslp.org/wiki/The_Lost_Chord_(Sullivan,_Arthur)#IMSLP585581). Prefer the complete copy over #139607, which lacks the final page. |
| Schubert, *Erlkönig* | [Contralto and orchestra, 1911](https://www.loc.gov/item/jukebox-131205/) | 29062370 · [1895, #15041](https://imslp.org/wiki/Erlk%C3%B6nig,_D.328_(Schubert,_Franz)#IMSLP15041). Check the lead manually. Its instrument label says clarinet despite lyric entries. | [Liszt S.558/4, 1838](https://imslp.org/wiki/12_Lieder_von_Franz_Schubert,_S.558_(Liszt,_Franz)#IMSLP14189) |

Only the first two recordings were used, for local listening and inference. The [Library’s rights statement](https://data.labs.loc.gov/jukebox/README.html) describes its pre-1923 publication criterion. I also checked contemporary publication records for these two issues. Verify the remaining releases individually before using them. None of these recordings entered either fit.

### Where to look for modern pairs

The search did not establish an available commercial collection with all four of a real mix, isolated stems, a separately written two-hand reduction and a verified alignment. Three suppliers are worth screening. No one was contacted and no license was purchased.

- [SourceX](https://sourcex.si/datasets/music-stems-midi) lists MusicXML, tempo maps, stems and rights metadata as possible custom deliverables. Supply depends on the catalog. Ask first for evidence that a pianist wrote the reduction independently.
- [SourceAudio](https://www.sourceaudio.com/ai-dataset-licensing/) describes opt-in licensing for recordings and compositions, including mixes and sometimes stems and MIDI. Check coverage for derived scores and commercial deployment.
- [XIM Audio](https://ximaudio.com/inside-the-song) describes aligned production sessions, useful for testing separation and timing. Group remakes and alternate DAW sessions of the same composition together.

For a pilot, request a small inspectable sample before committing to the [30-work review](arrangement-training.md#data-plan). Require a stable work and version ID, common-start mix and stems, bar-to-seconds map including repeats and pickups, source annotations, independent playable MusicXML with explicit hands, intended level, arranger credit and item-level rights for storage, training, evaluation and commercial use. If the supplier can provide only the audio and stem labels, commission the reductions separately. Keep all editions, arrangements and stems for a work in one split.

[POP909](https://github.com/music-x-lab/POP909-Dataset) offers a useful example of melody, bridge and piano labels. Its file description does not provide the required cleared recording pairs. [SPDMX](https://pnlong.github.io/SPDMX/) supplies synthesized stems for detector studies. Check individual works and attribution before any use. I excluded the noncommercial datasets [PianoCoRe](https://huggingface.co/datasets/SyMuPe/PianoCoRe), [MedleyDB](https://medleydb.weebly.com/description.html), [MAESTRO](https://magenta.tensorflow.org/datasets/maestro) and [ACPAS](https://zenodo.org/records/5569680).

## Additional historical scores

The [review manifest](../training/source-review.tsv) pins IDs, paths, edition references and SHA-256 hashes for 153 additional [CC0 OpenScore Lieder encodings](https://github.com/OpenScore/Lieder#license-and-acknowledgement). They share revision `38c5db510224d9facdc4b08d741fc788cfb58ea8` with the original inputs. The experiment uses only attacks from the sung part and two piano staves. It excludes four incompatible layouts and 22 pieces with multiple simultaneous sung pitches. The following table gives eligible and reviewed counts. The edition links identify the historical sources.

| Edition | Eligible / reviewed | Group for texture trial |
| --- | ---: | --- |
| [Bizet, 20 Mélodies, Op. 21](https://imslp.org/wiki/20_M%C3%A9lodies,_Op.21_(Bizet,_Georges)#IMSLP342985) · Choudens 1873 | 13 / 20 | Fit |
| [Wolf, Eichendorff-Lieder](https://imslp.org/wiki/Eichendorff-Lieder_(Wolf,_Hugo)#IMSLP23172) · Peters ca. 1915 | 20 / 20 | Fit |
| [Boulanger, Clairières dans le ciel](https://imslp.org/wiki/Clairi%C3%A8res_dans_le_ciel_(Boulanger,_Lili)#IMSLP25057) · Ricordi 1919 | 8 / 13 | Fit |
| [Coleridge-Taylor, Six Sorrow Songs](https://imslp.org/wiki/6_Sorrow_Songs,_Op.57_(Coleridge-Taylor,_Samuel)#IMSLP23607) · Augener 1906 | 5 / 6 | Fit |
| [Brahms, Op. 32](https://imslp.org/wiki/9_Lieder_and_Songs,_Op.32_(Brahms,_Johannes)#IMSLP97709) and [Op. 63](https://imslp.org/wiki/9_Lieder_and_Songs,_Op.63_(Brahms,_Johannes)#IMSLP88147) · Breitkopf 1926–27 | 8 / 9 and 9 / 9 | Fit |
| [Kralik, Jugend-Lieder](https://imslp.org/wiki/Jugend-Lieder_(Kralik,_Mathilde)#IMSLP621374) · Gutmann 1899 | 4 / 13 | Fit |
| [Schröter, 25 Lieder](https://imslp.org/wiki/25_Lieder_(Schr%C3%B6ter,_Corona)#IMSLP109659) · Hoffmann ca. 1786, reprint 1907 | 25 / 25 | Fit |
| [Butterworth, A Shropshire Lad](https://imslp.org/wiki/6_Songs_from_%27A_Shropshire_Lad%27_(Butterworth,_George)#IMSLP239744) · Augener 1911 | 6 / 6 | English evaluation |
| [Somervell, A Shropshire Lad](https://imslp.org/wiki/A_Shropshire_Lad_(Somervell,_Arthur)#IMSLP529227) · Boosey 1904 | 9 / 10 | English evaluation |
| [Boulton anthology, 12 New Songs](https://imslp.org/wiki/12_New_Songs_(Boulton,_Harold)#IMSLP285334) · Leadenhall 1891 | 11 / 12 | English evaluation |
| [Schoenberg, Op. 15](https://imslp.org/wiki/Das_Buch_der_h%C3%A4ngenden_G%C3%A4rten,_Op.15_(Schoenberg,_Arnold)#IMSLP23662) · Universal Edition 1914 | 9 / 10 | Chromatic evaluation |

The [screen](../training/screen.py) keeps entire volumes together, groups both Shropshire cycles with the anthology and rejects exact vocal repeats even after a global transposition or pickup shift. It cannot detect every variation. The first experiment added 7,195 windows from 92 works to the original 5,224 windows from 58 works, holding the texture classifier settings fixed. The baseline probabilities reproduced the checked-in model to within 0.00001.

| Evaluation | Works | Accuracy before → after | Macro F1 before → after | Works better / worse / tied |
| --- | ---: | ---: | ---: | ---: |
| Schumann validation | 26 | 61.23% → 59.35% | .3743 → .3385 | 13 / 11 / 2 |
| Schumann development test | 20 | 57.55% → 56.48% | .3528 → .3318 | 8 / 11 / 1 |
| English | 26 | 57.27% → 60.51% | .4023 → .4131 | 15 / 10 / 1 |
| Chromatic | 9 | 64.23% → 67.04% | .3760 → .3648 | 5 / 3 / 1 |

The expanded texture fit regressed on both original evaluation groups. Three groups lost macro F1. The report also estimates paired differences by resampling whole pieces. A larger number of overlapping windows does not create independent observations.

## Staff assignment and timing

The [second trainer](../training/lower_staff.py) estimates whether the lowest keyboard attack at each sixteenth-note position belongs to the lower staff. It sees pitches, spread and nearby attacks within two beats on either side. It never sees hand labels as inputs. It fit 32 depth-three gradient-boosted trees on 49,209 positions across 142 scores, 58 from the original fit and 84 from the expanded set. All 26 audio study pieces were kept out of this fit. Eight of the initial studies share volumes with training pieces. Both later groups come entirely from evaluation volumes. These works informed development and need a fresh blind release set.

The [4,078-byte export](../training/lower-model.json) reproduced twice with SHA-256 `6cace43ba170249395771f43353853873d8f4d1edb5ac26f1c07a7101dacb40c`. The trainer checks the [TypeScript evaluator](../training/lower-staff.ts) against scikit-learn on every evaluation row. At probability .80 the score-only tests gave 95.22–98.49% precision and 79.15–84.90% recall. Those clean scores supply exact pitches and attacks.

### Audio study

[Controlled mixes](../training/keyboard.py) combine the sampled piano with a synthetic vowel line and known attacks. Each lasts 32 seconds with a fixed articulation, no separate bass instrument, no pedal and no human tempo variation. The reference contains the voice and lower staff. The piano upper part remains in the input mix. The [detector](../training/detect-keyboard.mjs) uses the local cover service with Beat This! and two overlapping sections. The [comparison](../training/keyboard-evidence.mjs) reuses those exact responses across all variants. It checks that replaying the unchanged grid matches the default worker score and diagnostics.

- **Baseline** keeps the existing bass evidence. **Low** adds eligible lowest accompaniment attacks up to MIDI 54. **Learned** instead uses probability .80 up to MIDI 60. Both require detector confidence .70 and exclude close overlapping singer pitches.
- **Strict** reselects accompaniment bass with probability .95, detector confidence .82, nearby upper support and a veto for both the singer and upper-line candidates. Every variant leaves a dedicated bass track intact.
- The [timing check](../training/pulse.ts) looks for regular subdivisions in strong piano attacks across all three parts of the clip. It can reject a pulse change when the passage resembles triplets, is sparse or has a dedicated bass. It can still confuse half speed with the written meter. **Combined** uses the timing check and Learned. It never consults the reference tempo.

For detector evidence, compare each candidate at its unmodified recording time. For printed scores, apply Adaptive and the normal reduction, anchor the score clock to the first detected or corrected pulse, then follow the printed tempo. There is no search for an offset against the labels. The highest right-hand and lowest left-hand attack per onset count once at exact pitch within 50 ms. F1 balances missed and unmatched attacks. Each column pools attacks over the indicated works.

| Variant | Initial 12 bass F1 | Next 7 bass F1 | Different-speed 7 bass F1 | Different-speed 7 melody F1 |
| --- | ---: | ---: | ---: | ---: |
| Baseline | .398 | .257 | .214 | .291 |
| Low | .580 | .445 | .342 | .295 |
| Learned | .590 | .465 | .455 | .300 |
| Strict | .518 | .346 | .377 | .294 |
| Timing check alone | .444 | .467 | .446 | .518 |
| Timing and Low | .631 | .648 | .597 | .527 |
| Timing and Strict | .560 | .515 | .569 | .524 |
| Combined | .674 | .680 | .709 | .535 |

The first 19 clips used 100 BPM. The last seven used 76–146 BPM and were evaluated after selecting the timing rules. On these seven clips the combined approach improved bass F1 on all seven. It matched 315 of 477 attacks with 96 unmatched, compared with 70 and 106 before. Melody matches rose from 101 to 178 of 357. Most of the melody gain came from timing. Two clips were written at half tempo and one at 145 instead of 109 BPM.

There are costs. Sound inside lower-staff rests grew from 7.85 to 9.86 seconds and counted melody octave errors rose from five to seven. The timing and Strict version had 31 unmatched lower attacks and filled 3.64 seconds of rests, but missed 275 attacks. The combined model added 39 unmatched bass notes on one Schumann clip alone. The two original controls with dedicated bass kept their 60 anchors, 56 additional lower attacks and 89 of 90 melody matches. No staff-duration or crossing checks failed on the controlled clips. These checks cannot establish musical preference.

### Historical recordings

I reviewed automatic playback, individual active hands and PDF layouts. The latest local worker comparison reused the detections from the same recordings. No GPT or manual edits contributed to these examples.

- *Die Forelle* ran four sections over 109.75 seconds. The baseline phrase pass found no bass in 96 of 118 windows. Printed left-hand note counts went from 29 to 135 with Combined, or 23 with the stricter approach. The upper line also changed as fewer gaps received instrumental answers. The additional bass still left long gaps, and the printed tune breaks up repeated and sustained singing. Counts alone do not show which pitches are correct.
- *Le soir* ran three sections over the central 60 seconds, starting at 108.294 seconds. Every variant fell back to vocal cleanup with 209 upper notes and zero lower notes. The held singing became many short notes. A staff classifier cannot recover sounds absent from the detector. The existing Full song method supplied only one lower note here and raised two hand-conflict flags.

For reproducibility, the [National Jukebox manifest](https://data.labs.loc.gov/jukebox/manifest.txt) identifies the two source files. The SHA-256 values are `9c4896bc31920044ff59e1ce3f75ed054a0b23dd1be5e202c9e4ea7df5191552` for `jukebox-131220_1.mp3` and `afce3586b8becadaf257d2668c289a09dd7dc3d5544b48d2779566f0f5f02468` for `jukebox-131349_1.mp3`. Source audio, scores, intermediate detections and playback remain outside the repository and AWS training bucket.

The next comparison should measure real singers, half-tempo errors, missed notes, sound inside rests, actual fallback rate and pianist correction time. Separate quality of detected hands from quality of newly written accompaniment. See [reproduction commands](../training/README.md#local-source-and-audio-study).
