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

The direct beta has no Authenticode publisher. If Windows blocks it, report the version and warning through the [Mini support page](https://mini-platform-downloads.web.app/#support).
