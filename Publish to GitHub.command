#!/bin/bash
# Double-click in Finder: publish Mini to a new private GitHub repository and watch the first CI run.
cd "$(dirname "$0")" && exec scripts/publish-github.sh "$@"
