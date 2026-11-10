#!/bin/bash
# Double-click to build the desktop release; the output is target/release/mini.
cd "$(dirname "$0")" || exit 1
exec ./scripts/build.sh "$@"
