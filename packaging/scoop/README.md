# Scoop (your own bucket)

`mini.json` is a Scoop manifest for the portable zip. Scoop unpacks it under `~\scoop\apps\mini`, puts `mini` on your
PATH, makes a Start menu shortcut, and installs per user without administrator rights. `checkver` follows your GitHub
releases and `autoupdate` rebuilds the URL and takes the hash from the release's `SHA256SUMS`, so Scoop's own tooling
(`checkver.ps1 -Update`, or the Excavator GitHub Action) can keep the bucket current. Status: JSON-validated; it has
never run under Scoop.

## Publish

1. Make a public GitHub repository, for example `scoop-mini`, with a `bucket` folder.
2. After a release: `packaging/render.sh --repo OWNER/REPO --version 0.2.0 --sums dist/SHA256SUMS`, and copy
   `packaging/out/scoop/bucket/mini.json` into `bucket/` in that repository. (Next time Scoop's `checkver` can bump it
   itself; render again only if the file layout changes.)
3. Users run:
   ```powershell
   scoop bucket add mini https://github.com/OWNER/scoop-mini
   scoop install mini/mini
   ```

Scoop downloads with its own downloader, which does not add the Mark of the Web (the flag browsers add and SmartScreen
reads), so SmartScreen's page does not appear. That is how command-line downloaders work in general (Microsoft's own
Edge security team describes it), not a Scoop promise; I have not run Scoop. Smart App Control is separate and may still
block an unsigned program (docs/DISTRIBUTION.md).
