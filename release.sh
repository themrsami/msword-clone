#!/usr/bin/env bash
# Builds foolscap.exe for release, without the paths of the computer it is built on.
set -e
cd "$(dirname "$0")"
home=$(cygpath -w "$HOME"); here=$(cygpath -w "$PWD")
export RUSTFLAGS="--remap-path-prefix=$home\\.cargo=cargo --remap-path-prefix=$home\\.rustup=rustup --remap-path-prefix=$here=foolscap"
CARGO_TARGET_DIR=target/public cargo build --release
