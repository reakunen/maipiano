# MaiPiano arrangement training on AWS

The `maipiano-training-cover` CodeBuild project in `us-west-2` trains the Piano Cover **left-hand texture classifier**. It can run from S3 without a checkout, a local detector or any customer recordings. The public website and paid SQS worker do not read the training bucket. The project cannot publish to either one.

## Run or inspect a fit

From the repository root, use Python 3.11+ and AWS CLI v2 with the local `maipiano` profile. Use a scoped operator identity. Reserve infrastructure changes for the deployer. The project uses its own service role.

```sh
python3 -B -m training.cloud run
```

This starts **one billable CPU build**, prints its ID and waits. Alternatively, use **Start build** without overrides in [CodeBuild](https://us-west-2.console.aws.amazon.com/codesuite/codebuild/projects/maipiano-training-cover/history?region=us-west-2). There is no timer, upload trigger, standing instance, GPU or OpenAI request. The project admits one build at a time, allows five minutes in queue and limits a build to ten minutes. S3 storage, requests and log charges can still apply.

Use the UUID after the project name in the build ID to recheck an existing build without starting another one. The example retrieves the [first verified AWS fit](../docs/arrangement-training.md#aws-training).

```sh
RUN_ID=6d5092b1-b7f3-40fc-a22c-72ea26ca8e34
python3 -B -m training.cloud report "$RUN_ID"
```

The CLI checks the build's input hashes, S3 versions, encryption and SHA-256 checksums. It writes `report.json` and the candidate `cover-model.json` to `~/.cache/maipiano-cover/aws-training/runs/<uuid>/`. The S3 keys have the same `runs/<uuid>/` suffix. A new run cannot overwrite earlier results. Review build failures in `/aws/codebuild/maipiano-training-cover` within 14 days. A setup or runtime failure can leave no report.

| Decision | Action |
| --- | --- |
| `reproduced` | The exported weights match the reference byte for byte. This confirms repeatability. |
| `blocked` | A check regressed. The build fails and keeps diagnostic outputs when available. Inspect `failures` in the report. |
| `needs-pianist-review` | The weights changed and automated checks passed. Proceed to independent listening and score review. |

All reports set `productionApproved` to false. The reference is the packaged [development model](../lib/cover-model.json). The worker bundles weights at build time. An S3 upload never changes an arrangement on maipiano.com.

## What a build does

1. The [project](../infra/training.yaml) reads only five SHA-256-addressed objects in the [private versioned bucket](../infra/training-data.yaml). It checks each digest before extraction. The Linux job installs only the pinned Python wheels from that snapshot.
2. The [trainer](../scripts/train-cover.py) checks every score digest and work family. It fits 5,224 windows from 58 Schubert works. It evaluates separate groups of 26 and 20 Schumann works. These 46 pieces informed development. Keep a fresh blind set for release review.
3. The [evaluation](run.py) runs the exported baseline and candidate through the same metrics and [TypeScript replay](replay.mjs), in separate Node processes. Both must have compatible labels. The candidate must beat or tie the training majority on both evaluation groups and avoid regressions in accuracy, macro F1 and log loss.
4. Two original synthetic studies replay frozen detections across overlapping sections. Check the actual cover pass, pickup, pulse, tempo changes, melody, bass, releases, octave errors, rests, extra attacks, staff durations and hand conflicts. Fixed thresholds also catch some regressions shared by both versions of the arranger. The job does not rerun source separation or measure live singer accuracy.
5. Only the candidate and report are written. Even a passing fit still requires the [independent quality review](../docs/arrangement-training.md#sectioned-worker-comparison). Evaluate both hands against the same authorized mixes, inspect MusicXML and PDFs, listen to playback and compare with pianists' reductions before a separate code review and worker release.

## Recover the active inputs

To get the current five inputs from AWS, choose an empty directory outside the repository. This is read-only in AWS. The project stores the scripts, bundled replay, lock file, Linux wheels, score sources and manifests, two control event lists and baseline. There are no customer uploads, ratings, raw audio or AWS credentials in the packages.

```sh
snapshot=$(mktemp -d)
python3 -B -m training.cloud --output "$snapshot" restore
```

For a local reproduction, start with a clean folder and the verified snapshot. Use Python 3.11 and Node 22. The bundled wheels target Linux x86-64. On other platforms install the matching Python package versions for the host in a separate virtual environment.

```sh
(
  cd "$snapshot" || exit 1
  python3.11 -m zipfile -e trainer.zip .
  python3.11 -m zipfile -e scores.zip scores
  python3.11 -m zipfile -e wheels.zip .
  python3.11 -m venv .venv
  .venv/bin/python -m pip install --no-index --find-links wheels --require-hashes --only-binary=:all: -r training/requirements.txt
  .venv/bin/python -B training/run.py
)
```

## Refresh a reviewed snapshot

Use this only for a reviewed change to the dataset, code, dependencies or reference. No refresh is needed for a routine run. Install the repository dependencies with `npm ci`. Use the [local trainer setup](../docs/backend.md#piano-cover-pilot) in a separate environment. Put the verified scores in `$cache/scores`. For the current dataset, reuse the S3 snapshot by extracting `scores.zip` there and `wheels.zip` into `$cache/aws-training`. The stager checks each source against this checkout.

```sh
cache="$HOME/.cache/maipiano-cover"
mkdir -p "$cache/aws-training"
python3 -m zipfile -e "$snapshot/scores.zip" "$cache/scores"
python3 -m zipfile -e "$snapshot/wheels.zip" "$cache/aws-training"
python3 -B -m unittest training.test_training
node --import tsx --test tests/cover.test.mjs tests/score-metrics.test.mjs tests/arrangement.test.mjs
python3 -B -m training.cloud deploy
```

The [packager](prepare.py) selects the exact source files, checks the benchmark digest and rebuilds the replay from the checkout. The [CLI](cloud.py) checks the bucket region, versioning and public access blocks. Conditional uploads preserve existing keys. It downloads and verifies each object before updating only the training project and its restricted role. Wait for any active build to finish before updating its input permissions. The update does not start a build.

When changing sources, review the encoding and edition rights, record provenance and hashes in the [source](../scripts/voice-sources.tsv) and [validation](../scripts/cover-validation.tsv) manifests, keep each complete work family in one group and update the expected counts in the packager and trainer. Review any changes to controls separately. A private rating or edited library score is never a source for this project.

If the dependency set changes, rebuild its hashes for the target wheels and use a clean wheel directory. The following uses pip with cross-platform download support.

```sh
python3 -m pip download --platform manylinux_2_28_x86_64 --platform manylinux_2_27_x86_64 \
  --platform manylinux2014_x86_64 --python-version 3.11 --implementation cp --abi cp311 \
  --only-binary=:all: --dest "$cache/aws-training/wheels" --require-hashes -r training/requirements.txt
```

## Local source and audio study

The [source review and results](../docs/arrangement-sources.md) cover a separate local experiment. The deployed input list does not include this study. Use Node with the repository dependencies, curl, Python 3.11 and the [trainer environment](../docs/backend.md#piano-cover-pilot) with NumPy 1.26.4, SciPy 1.17.1, mido 1.3.3 and scikit-learn 1.9.1. Start from the 104 original scores in the external cache. Run from the repo root. Omit `--fetch` if the additional 127 eligible encodings are already present.

```sh
umask 077
cache="$HOME/.cache/maipiano-cover"
study="$cache/research-dec31"
mkdir -p "$study"
python3 -B -m unittest training.test_training training.test_screen
node --import tsx --test tests/lower-staff.test.mjs
python3 -B -m training.screen "$cache/scores" "$study/scores" --fetch > "$study/comparison.json"
python3 -B -m training.lower_staff "$cache/scores" "$study/scores" "$study/lower.json"
cmp "$study/lower.json" training/lower-model.json
python3 -B -m training.keyboard "$study/scores" "$study/keyboard"
python3 -B -m training.keyboard "$study/scores" "$study/check" --check "$cache/scores"
python3 -B -m training.keyboard "$study/scores" "$study/tempos" --tempos "$cache/scores"
```

For new detections start the [loopback cover service with Beat This!](../inference/README.md#compare-piano-cover). Leave `PIANO_MODEL_ARN` unset. The detector reuses existing responses by audio digest. Use fresh directories after any inference or checkpoint change. If responses already exist, skip the detector command. Replay works offline. Use a new output directory for optional exports.

```sh
for group in keyboard check tempos; do
  node --import tsx training/detect-keyboard.mjs "$study/$group"
  node --import tsx training/keyboard-evidence.mjs "$study/$group/keyboard.json" "$study/lower.json" > "$study/$group-results.json"
done
render=$(mktemp -d "$study/render.XXXXXX")
node --import tsx training/keyboard-evidence.mjs "$study/tempos/keyboard.json" "$study/lower.json" \
  "$study/tempos" 4987626.pcm "$render" > "$render/report.json"
printf 'Listening files in %s\n' "$render"
```

Stop the local service after detection. The report includes eight variants, per-piece outcomes and pooled exact-pitch onset scores. Compare the actual pass, mode, empty hands, tempos, octave errors, rests and bar checks before interpreting F1. Fallback scores without a common clock are excluded from timing metrics for every method. The export command writes PDFs, MusicXML and full and individual-hand MP3s for the baseline and three timing variants. No script uploads a study or publishes a model.

## First installation only

The two stacks already exist in MaiPiano's Oregon account. For disaster recovery create the storage stack first. It retains the bucket on stack removal. Check retained data before recreating infrastructure.

```sh
aws --profile maipiano --region us-west-2 cloudformation deploy \
  --stack-name maipiano-training-data --template-file infra/training-data.yaml \
  --tags Application=MaiPiano Purpose=training --no-fail-on-empty-changeset
```

Allow [S3 versioning to propagate](https://docs.aws.amazon.com/AmazonS3/latest/userguide/manage-versioning-examples.html) before the initial writes. Prepare the manifest scores, pinned wheels and original synthetic controls. For the first upload only, use `python3 -B -m training.cloud deploy --bootstrap-controls` with the reviewed `controls.json` and two exact `verified/<pcm-digest>-2-cover.json` detector responses from the [local benchmark](../inference/README.md#compare-piano-cover) in the cache. A changed detector requires reviewing and updating the fixture hashes. Keep recordings, exports and the rest of the local cache out of S3.
