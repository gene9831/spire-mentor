#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
npm ci --prefix ../sts2-pycli/web
cargo fetch --locked --manifest-path engine/Cargo.toml
python3 prepare-display.py
./build-engine.sh
./build-ui.sh
