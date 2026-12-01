#!/bin/sh
set -eu
cd "$(dirname "$0")"
node ui/build.mjs
