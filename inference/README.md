# Local piano inference pilot

This CPU service is for evaluation. It runs one request at a time on loopback. No audio is stored by this process. The direct benchmark needs neither AWS nor Stripe nor an OpenAI key. Keep private recordings, manifests, model files and credentials outside the checkout.

## Install

Use Python 3.11 with a dedicated virtual environment. Linux can use the matching CPU wheels for torch and torchaudio. The model files are large. The server verifies the expected SHA-256 digests before loading the piano model and before the first separation. Full-song arrangements also verify the CREPE tiny weights bundled with torchcrepe. Install the new requirements in both local and packaged runtimes. No inference-time model download is needed for the vocal tracker.

```sh
export PIANO_TMP="$HOME/.cache/maipiano-inference"
mkdir -p "$PIANO_TMP"
python3.11 -m venv "$PIANO_TMP/env"
export PY="$PIANO_TMP/env/bin/python"
export TORCH_HOME="$PIANO_TMP/torch"
export PIANO_CHECKPOINT="$PIANO_TMP/piano.pth"
"$PY" -m pip install -r inference/requirements.txt
curl --fail --location --output "$PIANO_CHECKPOINT" \
  'https://zenodo.org/api/records/4034264/files/CRNN_note_F1=0.9677_pedal_F1=0.9186.pth/content'
"$PY" -c "from demucs.pretrained import get_model; get_model('htdemucs_6s')"
```

The note detector uses Qiuqiang Kong et al., [High-resolution Piano Transcription with Pedals by Regressing Onsets and Offsets Times](https://arxiv.org/abs/2010.01815), [inference implementation](https://github.com/qiuqiangkong/piano_transcription_inference) and [unmodified checkpoint](https://zenodo.org/records/4034264). Separation uses Meta's [Demucs](https://github.com/facebookresearch/demucs) six-source experimental model. Review code, checkpoint, attribution, training data and commercial use separately before rollout. Isolated piano quality can be weak. A detector's activation is a heuristic confidence signal.

## Run the local benchmark

From the same shell with the variables above set, run the following commands. Keep the token private. Stop the service after the evaluation.

```sh
export PIANO_INFERENCE_TOKEN="$(openssl rand -hex 32)"
export PIANO_INFERENCE_URL=http://127.0.0.1:8793
"$PY" inference/server.py &
piano_pid=$!
# Wait for startup, then run either command
npm run benchmark:transcription -- --synthetic
# npm run benchmark:transcription -- /private/path/manifest.json
kill "$piano_pid"
```

The synthetic smoke test uses three isolated decaying tones. Each manifest entry for real evaluation needs explicit authorization, a path relative to the manifest for headerless signed little-endian 16-bit PCM at 44,100 Hz, channel count (1 or 2, interleaved), a route (`piano`, `arrange` or `isolate`) and time-aligned reference notes. A minimal example for one calibration pulse follows.

```json
[{"authorized":true,"file":"pulse.pcm","channels":1,"route":"piano","level":"Adaptive","scoreOffsetSeconds":0.25,"notes":[{"pitch":60,"start":0.25,"duration":1,"staff":1}]}]
```

Use seconds from the start of the trimmed audio for all note starts and durations. The optional `scoreOffsetSeconds` places beat zero of the printed score on that clock. It defaults to zero. If a reference MIDI starts on beat zero after an audio lead-in, add that lead-in to each reference start and use it as the offset for all methods. Keep the same alignment throughout the clip. Choose `Beginner`, `Intermediate` or `Advanced` to compare a fixed level with a matching reference. The default `Adaptive` evaluates each result independently.

Both detectors receive the same selection. The Node baseline uses a simple downsample in place of Web Audio. The specialist uses the AWS section boundaries and overlap. For mixes, `arrange-raw` and `arrange` reuse one inference and report its time in both totals. The first bypasses cleanup and the second follows the worker’s level rules. The runner excludes GPT, queueing and export time.

Top-level metrics compare detector events. The nested `score` metrics compare the final arranged notes at the output tempo. Exact MIDI pitch and onset within 50 ms match once per reference. Offset F1 also requires release within 50 ms or 20% of reference duration, whichever is greater. Missing output counts as misses. Set `staff` on every reference note (1 for right, 2 for left) to measure the highest right-hand and lowest left-hand attacks separately. `melodyPitchClass` also accepts octave differences. A role absent on both sides returns null. Treat these outer voices as estimates and include a blind listening and editing review as described in the [pilot plan](../docs/transcription-architecture.md).

## Optional integration

For a local sandbox with the existing test storage, sign-in and checkout setup, run Next.js with the same endpoint and token plus `TRANSCRIPTION_V2=1` and no queue URL. A separate OpenAI key is needed only if enabling GPT. Use authorized clips. The web flow uses temporary S3 storage even in loopback mode. Direct benchmarks stay local.

The service accepts authenticated POST requests to the three route paths. Required headers are a bearer token, `X-Sample-Rate` (44100 or 22050) and `X-Channels` (1 or 2). The body is PCM. The response contract is in [performance.ts](../lib/performance.ts). The worker imposes a four-minute service deadline. Before exposing this beyond a workstation, provide private authenticated HTTPS ingress, request limits, supervised processes, resource limits and capacity tests. Keep payloads out of access logs. For AWS, use the private Lambda instead of exposing this HTTP server.

## Private AWS runtime

The AWS path runs this detector on demand in a separate ARM64 Python 3.12 Lambda. It has no public URL. Only the queue worker needs invoke permission. The worker sends the validated temporary object key, route, channel count and byte size. The model reads the selection from S3 and returns timed events synchronously. Only packaged libraries and weights are cached in local storage. A new execution environment downloads the pinned archive, verifies its SHA-256 digest before extraction and loads the model. No OpenAI key is present in the model function.

To reproduce the package, populate the verified model cache above and install uv. From the repository root use a fresh directory outside the checkout. Set `PRIVATE_BUCKET` to the existing private bucket. Keep the published archive for rollback while the corresponding model revision can be invoked.

```sh
out="$(mktemp -d)/inference"
bash scripts/package-inference.sh "$out"
digest="$(cat "$out/digest")"
aws --profile maipiano --region us-west-2 s3 cp "$out/model.tar.gz" \
  "s3://$PRIVATE_BUCKET/infra/maipiano-inference/$digest.tar.gz" --sse AES256
aws --profile maipiano --region us-west-2 cloudformation package \
  --template-file infra/inference.yaml --output-template-file "$out/template.yaml" \
  --s3-bucket "$PRIVATE_BUCKET" --s3-prefix infra/maipiano-inference
aws --profile maipiano --region us-west-2 cloudformation deploy \
  --stack-name maipiano-inference --template-file "$out/template.yaml" \
  --parameter-overrides PrivateBucket="$PRIVATE_BUCKET" RuntimeDigest="$digest" \
  --capabilities CAPABILITY_IAM
```

Pass the stack's `ModelArn` output as `PianoModelArn` when deploying the background stack. The worker invokes this function only when the user selects a specialist. It reads aligned PCM byte ranges of up to 30 seconds. The worker merges overlapping sections before optional review. Disable the Vercel web flags and redeploy the web app to stop accepting new jobs before reverting the worker. Keep active jobs and their artifacts until they finish. Monitor the latency, memory and failure rates of both functions, especially on the longest permitted clips.
