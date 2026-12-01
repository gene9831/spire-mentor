#!/bin/sh
set -eu
cd "$(dirname "$0")/engine"
cargo build --locked --offline --release --target wasm32-unknown-unknown
wasm-bindgen --target nodejs --out-dir pkg --out-name party "${CARGO_TARGET_DIR:-target}/wasm32-unknown-unknown/release/spire_lan_run.wasm"
