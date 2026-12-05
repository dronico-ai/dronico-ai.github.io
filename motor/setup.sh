#!/usr/bin/env bash
# Prepare a fresh workspace to build presentations: Python packages, the Kokoro voice model
# (~350 MB, downloaded once into motor/.cache, which git ignores) and a check for ffmpeg.
set -euo pipefail
cd "$(dirname "$0")"

python3 -m pip install -q --break-system-packages kokoro-onnx pillow numpy 2>/dev/null \
  || python3 -m pip install -q kokoro-onnx pillow numpy

mkdir -p .cache/models
for f in kokoro-v1.0.onnx voices-v1.0.bin; do
  if [ ! -s ".cache/models/$f" ]; then
    echo "Downloading $f"
    curl -sSfL -o ".cache/models/$f" "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/$f"
  fi
done

command -v ffmpeg >/dev/null || { echo "ffmpeg is required (for example: apt-get install ffmpeg)"; exit 1; }

# Only for shows that use a real recording: `bash motor/setup.sh --align` also installs the speech
# recogniser that motor/align.py uses to find when each word is spoken (~490 MB download).
if [ "${1:-}" = "--align" ]; then
  python3 -m pip install -q --break-system-packages sherpa-onnx 2>/dev/null || python3 -m pip install -q sherpa-onnx
  m=sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8
  if [ ! -s ".cache/models/$m/encoder.int8.onnx" ]; then
    echo "Downloading $m"
    curl -sSfL -o ".cache/models/$m.tar.bz2" "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/$m.tar.bz2"
    tar -xjf ".cache/models/$m.tar.bz2" -C .cache/models && rm ".cache/models/$m.tar.bz2"
  fi
  python3 -c "import sherpa_onnx" && echo "Aligner ready."
fi

python3 -c "import kokoro_onnx, PIL, numpy" && echo "Ready."
