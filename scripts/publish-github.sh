#!/usr/bin/env bash
# Publish this repository to a new GitHub repository and show the first CI run.
#
#   scripts/publish-github.sh [name] [--public]      (default: private repo named "mini-platform")
#   or double-click "Publish to GitHub.command" in Finder
#
# Uses your own GitHub login through the GitHub CLI (`gh`). Nothing is stored by this script.
set -euo pipefail
cd "$(dirname "$0")/.."

name="mini-platform"
visibility="--private"
for a in "$@"; do
  case "$a" in
    --public) visibility="--public" ;;
    --private) visibility="--private" ;;
    -*) echo "unknown option $a" >&2; exit 2 ;;
    *) name="$a" ;;
  esac
done

if ! command -v gh >/dev/null 2>&1; then
  for d in /opt/homebrew/bin /usr/local/bin; do [ -x "$d/gh" ] && export PATH="$d:$PATH"; done
fi
if ! command -v gh >/dev/null 2>&1; then
  echo "The GitHub CLI (gh) is not installed. Install it with:  brew install gh   then run this again." >&2
  exit 1
fi
if ! gh auth status >/dev/null 2>&1; then
  echo "==> Sign in to GitHub (a browser window opens)"
  gh auth login --web --git-protocol https
fi
gh auth setup-git >/dev/null 2>&1 || true

owner=$(gh api user --jq .login)
if git remote get-url origin >/dev/null 2>&1; then
  echo "==> origin already set to $(git remote get-url origin); pushing there"
else
  if gh repo view "$owner/$name" >/dev/null 2>&1; then
    echo "==> $owner/$name already exists; adding it as origin"
    git remote add origin "https://github.com/$owner/$name.git"
  else
    echo "==> Creating $owner/$name ($visibility)"
    gh repo create "$owner/$name" $visibility --description "Mini: one lightweight native binary, a calm shell and mini apps" --source . --remote origin
  fi
fi

branch=$(git rev-parse --abbrev-ref HEAD)
echo "==> Pushing $branch"
git push -u origin "$branch"

echo "==> Waiting for the first CI run"
for _ in $(seq 1 30); do
  run=$(gh run list --branch "$branch" --limit 1 --json databaseId --jq '.[0].databaseId' 2>/dev/null || true)
  [ -n "$run" ] && break
  sleep 2
done
if [ -n "${run:-}" ]; then
  echo "CI run: https://github.com/$owner/$name/actions/runs/$run"
  gh run watch "$run" --exit-status || echo "CI did not pass yet: open the link above for details."
else
  echo "No CI run found yet: see https://github.com/$owner/$name/actions"
fi
