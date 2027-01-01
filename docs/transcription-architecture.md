# MaiPiano transcription architecture

**Opt-in transcription pilot, December 2026.** The AWS runtime uses a private model Lambda. See [the current workflow](architecture.md#audio-transcription-and-review) and [deployed worker design](background-jobs.md).

## Implementation status

The [local CPU service](../inference/README.md), [comparison runner](../scripts/benchmark-transcription.mjs), [worker pipeline](../worker/pipeline.ts) and paid recovery are implemented behind the [pilot flags](backend.md#optional-piano-service-pilot). Specialist methods create the score with their own models. Transcribe does not offer a separate GPT passage checkbox. The runner shares browser detection and quantization with the app. Its Intermediate arrangement route also runs the worker’s [mixed recording pass](../lib/mix.ts) on eligible clips. The [duration model](../scripts/train-rhythm.mjs) uses only note timing from public-domain scores. Training an audio detector or learning arrangements from paired recordings and scores remains future work. The flow below describes the longer-term target.

The pilot uses a 44.1 kHz selection, Kong piano detection, optional Demucs six-source separation, CREPE tiny for separated vocals and pYIN for bass, and a beat-aligned score adapter. Scores use one meter. The optional Piano Cover path supports changes of tempo between measures. One optional GPT request can check pitches in a window of up to ten seconds with up to one second of context on each side. The selection uses the weakest onset activation. Coverage and reach checks are heuristics. Passing them does not establish transcription accuracy. The service returns pedal intervals but the printed adapter does not yet use them.

The three synthetic probes produced three onset matches for Basic Pitch and two for the piano detector. These isolated tones exercise timing and failure handling. The [cover pilot](arrangement-training.md#piano-cover-pilot) includes a trained symbolic classifier, two synthetic controls and a historical audio stress test. The paired 30-clip trial below, independent human review, sustained load measurement, GPU scheduling, retaining performance maps, triplet-aware engraving, training a new acoustic model and commercial rollout remain pending.

The [AWS training project](../training/README.md) fits and evaluates the cover texture model on demand, independently of customer jobs. It has no deployment permissions. The [two-hand training study](arrangement-training.md) documents the bass motion and phrase models, offline experiments on six scores, and a proposed training and evaluation plan for arranging mixed recordings.

## Decision to test

Use a pretrained piano detector for solo piano, separate the musical parts of mixed recordings when useful, and build MaiPiano's own system for turning detected events into a playable score. Keep Basic Pitch as a local option and baseline. Test GPT as an optional reviewer of difficult passages against the current whole-recording workflow. Defer training a new audio model until we can measure a specific failure and have suitable data.

The first question for a pianist is what they want to play. A faithful transcription preserves a performance. A piano arrangement preserves the recognizable melody, bass and essential harmony at the selected playing level. A band recording might call for either the original piano part or a playable version of the entire song. Ask which result they want before discarding instruments.

## Proposed flow

```mermaid
flowchart TD
  A[Select and trim a recording] --> B[Validate audio and verify entitlement]
  B --> C[Local Basic Pitch draft]
  B -->|Cloud processing allowed| D[Private clip upload and queued job]
  D --> E{Source and goal}
  E -->|Solo piano| F[Piano note and pedal detector]
  E -->|Piano within a mix| G[Isolate piano when reliable]
  G --> F
  E -->|Full song to piano| H[Estimate melody, bass, harmony and beat from mix and stems]
  E -->|Other solo instrument| I[Single instrument detector]
  F --> J[Timed events and beat map]
  H --> J
  I --> J
  J --> K[Build candidate score for the selected goal]
  K --> L[Check coverage, rhythm and playability]
  L -->|Uncertain bars and explicit GPT opt-in| M[Review short excerpts and validate edits]
  M --> N[Select best validated version]
  L --> N
  C -->|If usable| N
  N --> O[Publish private score and exports or offer recovery]
```

### 1. Let the audio reach the right model

- Keep local decoding, silence checks, trim preview, sign-in and server-side payment verification. The default [generation page](../app/generation-view.tsx) needs a local score before [queueing work](../app/api/notation/route.ts). Introduce a job keyed to the verified order or plan recording, independent of score creation. A failed detector should leave the authorized cloud path available. Never upload audio when the user chose local processing.
- Preserve the selected clip at source quality for the cloud path, including stereo when available. The current [review input](../lib/notation.ts) is 22,050 Hz mono. Downmix and resample separately per detector. Version the upload contract and validate format, duration and size server-side. Keep existing PCM jobs readable during rollout.
- Distinguish permission to process on MaiPiano servers from permission to send audio to OpenAI. Specify what is uploaded and how long it lasts. Default to no training or permanent storage of source audio. Do not collect clips or edits for training without separate permission.

### 2. Keep performances separate from printed scores

| Representation | Proposed contents | Purpose |
| --- | --- | --- |
| Performance | Stable event ID, pitch, onset and release in seconds, velocity, pedal, confidence where available, source and model version | Preserve timing and evidence before quantization |
| Beat map | Beat and downbeat times in seconds, bar boundaries, pickup, meter and tempo changes | Align expressive playing to a readable pulse |
| Score | Bar, rational beat position and duration, pitch spelling, voice, staff, ties, tuplets, source event IDs and arrangement decisions | Produce readable notation and trace edits back to the recording |

The current [score type](../lib/score.ts) has one meter, a starting BPM and optional bar-level tempo changes. The [GPT validator](../lib/hybrid-score.ts) and [MusicXML writer](../lib/musicxml.ts) use eight ticks per quarter. A triplet falls between those ticks. Keep the performance intact and quantize a copy. First test a versioned adapter for simple scores. Before enabling tuplets or finer tempo changes, verify the editor, PDF, MusicXML, measure seeking, piano roll and MP3 all follow the same map. Preserve old saved scores and their existing playback.

For mixed recordings, test whether separated vocals and bass improve melody and bass tracking over the original mix. Keep the original mix for beat and chord evidence. A lead instrument can carry the melody when the singer stops. Avoid treating the highest active pitch as the melody by default. Evaluate separation artifacts on quiet and overlapping passages.

### 3. Give GPT a bounded job

Use short passages with surrounding measures when detectors disagree, a melody drops out, or the beat map is ambiguous. Send only permitted audio and the relevant candidate notes. Request structured edits tied to event IDs and bar ranges. Leave high-confidence material outside that range unchanged. An edit must pass duration, coverage, overlap, hand-span and export checks. Keep the candidate if review fails. Compare this strategy to [the current full-score request](../lib/openai-notation.ts) with equal recordings and the same publication checks.

Apply level-specific constraints after transcription. For an arrangement, protect the lead line before thinning chords, limit simultaneous reach and rapid leaps, and let a pianist compare versions. Preserve the underlying performance so changing the rendering does not require another paid inference call. Keep today's one-level purchase policy unless explicitly changed.

## Deployment proposal

Reuse the existing Next.js app, private S3 storage, DynamoDB records, SQS and Lambda in us-west-2. Start with an offline evaluation runner. The on-demand CPU Lambda is the initial deployment. Profile full-length recordings before expanding capacity.

| Component | Responsibility |
| --- | --- |
| Next.js and DynamoDB | Verify ownership and entitlement, record consent, create one logical job per selection and settings revision, expose private status |
| Private S3 | Store temporary audio and intermediate artifacts under job-scoped keys. Remove them on completion, failure or deletion, with lifecycle expiry as backup |
| SQS and Lambda | Claim an attempt with a lease, dispatch work, track cost, validate results and publish using the existing revision mechanism |
| Optional container worker | Run pretrained inference on CPU first. If GPU tests justify it, evaluate [AWS Batch GPU jobs](https://docs.aws.amazon.com/batch/latest/userguide/gpu-jobs.html) and [completion events](https://docs.aws.amazon.com/batch/latest/userguide/batch_job_events.html). Measure cold starts. End the dispatch invocation while the job runs |

Use conditional writes on job ID, attempt and revision. Handle duplicate events and late results without consuming another plan slot or overwriting an edit. Recheck ownership, refund status and deletion before publication. Retain the current rule against blindly retrying ambiguous billable requests. A valid draft can be labeled as a fallback. If every path fails, show recovery under the existing entitlement and reconcile any unsaved plan reservation.

Measure queue delay, completion time, cost per usable score, fallback reason and validation failures by model version. Include failed attempts and idle compute in cost. Keep titles, recordings, notes and user identifiers out of metrics. The existing [review reservation](../lib/review-budget.ts) is a budget guard, not a provider invoice. Under its current formula a five-minute clip reserves up to $2.42. Set separate limits for compute and review before any rollout.

## First experiment

1. Assemble 30 rights-cleared clips of 20–45 seconds, ten each of clean solo piano, expressive or noisy piano, and full mixes. Include sustain, triplets, tempo changes, repeated chords, a lead vocal and instrumental breaks. Include synchronized MIDI for piano where available. Keep performances of the same piece in one split. Use half for development and half for a blind pilot. Add full-length recordings before release.
2. Run Basic Pitch alone, the existing Basic Pitch plus GPT workflow, a specialist pipeline alone and that pipeline with targeted GPT edits. For mixes, compare with and without separation. Score the same trims and levels. Use the same engraving when comparing detectors. Record failures as failures. Keep latency, cost and correction time for every attempt.
3. For piano, measure note onset F1 at a 50 ms tolerance with matching pitch, release accuracy, downbeat errors and wrong-hand assignments. For arrangements, ask two pianists to rate melody recognition, bass and harmony, comfort and readability in randomized order. Multiple arrangements can be valid. Record minutes of editing per minute of input until the pianist would use the score.
4. Proposed pilot gate: advance a route if it reduces median correction time by at least 25% against the current workflow without lowering melody ratings or completion rate. Report results separately for each source type. Check cost per completed score and 95th-percentile wait on a larger set before rollout. These are proposed tests, not measured results.

## When to train

Start with a small model that ranks alternative hand assignments or rhythmic spellings if those dominate edits. If missed or spurious piano notes dominate, evaluate fine-tuning an eligible detector on licensed paired audio and MIDI. Train from scratch only once the benchmark, data rights, budget and improvement over pretrained choices justify it. Use commissioned performances or other material with explicit training rights. Keep the final evaluation set separate.

### Candidate references

- [Spotify Basic Pitch](https://github.com/spotify/basic-pitch) documents its single-instrument preference. [Kong et al.](https://arxiv.org/abs/2010.01815) describe a piano-specific detector for onsets, releases and pedal. [Demucs](https://github.com/facebookresearch/demucs) is a reference baseline for separating vocals, bass, drums and other audio. Its standard four stems do not isolate piano.
- [OpenAI audio understanding](https://developers.openai.com/api/docs/guides/audio-understanding) supports music input. Measure note accuracy separately.
- Review code, checkpoint and dataset terms separately before use. The [MAESTRO dataset](https://magenta.tensorflow.org/datasets/maestro#license) carries CC BY-NC-SA 4.0. Do not assume it is available for commercial training.
