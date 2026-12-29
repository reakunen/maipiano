#!/usr/bin/env bash
# Run from the project root. Build privately, without uploading or changing AWS.
set -euo pipefail
: "${PIANO_CHECKPOINT:?Set PIANO_CHECKPOINT to the verified piano checkpoint}"
: "${TORCH_HOME:?Set TORCH_HOME to the populated torch cache}"
: "${1:?Supply a fresh output directory outside the checkout}"
mkdir "$1"
out=$(cd "$1" && pwd)
runtime="$out/runtime"
uv pip install --target "$runtime" --python-version 3.12 --python-platform aarch64-manylinux_2_34 \
  --no-compile-bytecode -r inference/requirements-lambda.txt
mkdir -p "$runtime/models/hub/checkpoints" dist/inference/lib
cp "$PIANO_CHECKPOINT" "$runtime/piano.pth"
cp "$TORCH_HOME/hub/checkpoints/5c90dfd2-34c22ccb.th" "$runtime/models/hub/checkpoints/"
# torchaudio expects the unversioned distribution name in the Lambda loader path.
cp "$runtime"/torch.libs/libgomp-*.so.1.0.0 dist/inference/lib/libgomp.so.1
cp inference/handler.py inference/server.py dist/inference/
COPYFILE_DISABLE=1 tar -C "$runtime" -cf - . | gzip -1 > "$out/model.tar.gz"
shasum -a 256 "$out/model.tar.gz" | cut -d' ' -f1 > "$out/digest"
