# Homebrew (your own tap)

`mini.rb` is a **formula** for a tap you own. It installs the prebuilt release (nothing is compiled): on macOS the
signed `Mini.app` goes into the keg and `mini` on the PATH is a wrapper around the binary inside it; on Linux x64 it
installs `bin/mini`. Status: written against Homebrew's documented formula API and syntax-checked (`ruby -c`); it has
never run under `brew` (no Mac or Homebrew here).

## Publish

1. Make a public GitHub repository named `homebrew-mini` (the `homebrew-` prefix is what makes `brew tap OWNER/mini` work).
2. After you publish a release, from the Mini repository:
   `packaging/render.sh --repo OWNER/REPO --version 0.2.0 --sums dist/SHA256SUMS`
   (use the release's `SHA256SUMS`), and copy `packaging/out/homebrew/Formula/mini.rb` to `Formula/mini.rb` in the tap.
3. Commit and push. Users run:
   ```sh
   brew install OWNER/mini/mini
   open "$(brew --prefix)/opt/mini/Mini.app"
   ```
4. Try it yourself first: after `brew install`, run `brew audit --strict --online OWNER/mini/mini` and
   `brew test OWNER/mini/mini`.

## Why a formula and not a cask

Homebrew announced in 5.0.0 (12 Nov 2025) that it deprecates `--no-quarantine` and, from 1 September 2026, disables
casks in `homebrew/cask` that fail Gatekeeper; a Homebrew admin said that is final and that affected software belongs
in its own tap. A cask in your tap would still be quarantined on install (and so blocked as unnotarized) unless it
cleared the flag itself in a `postflight`, which is exactly the bypass Homebrew is removing from its own tooling.
A formula downloads with curl, which does not set the quarantine attribute, so the bundle starts unflagged. If you
get an Apple Developer ID and notarize, switch to a cask (`brew install --cask`), which is also what puts Mini in
`/Applications` properly.

Honest limits: the app lives in the Homebrew Cellar, not in `/Applications` (the caveats text tells users how to link
it into `~/Applications`), and Homebrew can change what it allows in third-party taps. Sources and dates are in
docs/DISTRIBUTION.md.
