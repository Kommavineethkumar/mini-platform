# __TITLE__

A Mini __KIND__ (`__ID__`) written as one plain script: `manifest.json`, `icon.svg` and `worker.js`. There is no build step and nothing to install.

- Change what it does in `worker.js`. Every action in `manifest.json` with `"handler": "worker"` needs a function of the same id there, and the file may have no `import` lines.
- Check it with `mini app check .`, pack it with `mini app pack .`, install the `.minipkg` it writes.

## Store listing (optional)

To give this package a page in the Library, add a `listing/` folder next to `manifest.json`:

- `listing/listing.json`: summary (up to 140 characters), keywords, homepage, support, license, what's new, and a `screenshots` list with alt text for each image.
- `listing/screenshots/*.png` or `*.webp`: up to 6 screenshots, up to 2 MB each. Add your own real screenshots here; this template ships none on purpose.
