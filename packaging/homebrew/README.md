# Homebrew (your own tap)

`mini.rb` is a **formula** for a tap you own. It installs the prebuilt release (nothing is compiled): on macOS the
signed `Mini Platform.app` goes into the keg and `mini` on the PATH is a wrapper around the binary inside it; on Linux x64 it
installs `bin/mini`. Test the rendered formula against the published assets before announcing a tap.

## Publish

1. Make a public GitHub repository named `homebrew-mini` (the `homebrew-` prefix is what makes `brew tap OWNER/mini` work).
2. After you publish a release, from the Mini repository:
   `packaging/render.sh --repo OWNER/REPO --version 0.2.0 --sums dist/SHA256SUMS`
   (use the release's `SHA256SUMS`), and copy `packaging/out/homebrew/Formula/mini.rb` to `Formula/mini.rb` in the tap.
3. Commit and push. Users run:
   ```sh
   brew install OWNER/mini/mini
   open "$(brew --prefix)/opt/mini/Mini Platform.app"
   ```
4. Try it yourself first: after `brew install`, run `brew audit --strict --online OWNER/mini/mini` and
   `brew test OWNER/mini/mini`.

## macOS installation

The formula installs the app in the Homebrew Cellar. Its caveats show how to link it into your Applications folder.
For a Finder installation, download the versioned disk image from the [Mini download page](https://mini-platform-downloads.web.app/).
The direct beta is signed with the project's certificate and macOS may block it. Follow the policy on your Mac.
