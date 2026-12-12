# Recording the homepage demo clip

The homepage shows a short looping clip of the real Mini shell. There are two ways to make it:

- **Regenerate it (automated, no permissions).** From the repo root, with a built Mini binary and Chrome installed:

  ```
  node tools/site-web/scripts/record-demo.mjs hero --bin target/debug/mini
  ```

  `--bin` defaults to `target/debug/mini`; set `CHROME=<path>` to use a different browser (see `tools/chrome-path.mjs`). The script starts `mini serve` on a throwaway profile, seeds three notes, drives the shell in headless Chrome (Notes, then Terminal with a real command, then back to Notes), trims the film and encodes it through `demo-clip.mjs`. **This footage is a browser-window capture of the real shell and apps served by the real binary. It is not the native desktop window**, and the page caption says so. Its argument parsing and trim arguments are covered by `scripts/record-demo.test.mjs`.
- **Record the native window by hand (manual).** Needs a Mac with Screen Recording permission for the recorder, so CI cannot do it. The signing identity note in `tools/make-signing-identity.sh` explains why macOS permission grants follow the app's signature. The steps below are for this route.

The clip is not regenerated on every build.

## Rules

- Record the real app, not a mock. `tools/shell-shots.mjs` and `record-demo.mjs` drive headless Chrome against the portal over HTTP, so they use the same data and environment but cannot drive or capture the native window; say which kind of footage a clip is.
- Scripted pacing must not fake speed Mini does not have. Wait for each real result before the next action. If you trim a wait, say so in the clip's caption on the page.
- No audio, no personal data, no real account in the seeded workspace.

## Steps

1. Start Mini with the seeded demo workspace and arrange the window on a plain desktop.
2. Record the window. Which recorder gives a steady 60 fps with reliable window targeting is still unverified: try `screencapture -v -l <windowid>` first, then ScreenCaptureKit or `ffmpeg -f avfoundation`, and keep whichever holds its frame rate.
3. Encode and publish:

   ```
   pnpm --filter @mini/site-web demo-clip encode ~/Desktop/recording.mov hero --crop 3344:2160:50:0
   ```

   This writes `hero.mp4` (H.264), `hero.webm` and `hero.jpg` (the poster) into `tools/site-web/public/vendor/demo/`, silent, 30 fps, 1600 px wide. `--crop width:height:x:y` removes wallpaper around the window at full resolution. The window's rounded corners are then clipped on the page with CSS `clip-path: inset(... round ...)` rather than baked into the video.
4. `pnpm --filter @mini/site-web check` fails if a clip is over 3 MiB or lacks its WebM or poster.
5. The homepage `<video>` already exists. It must keep `data-clip muted playsinline loop controls preload="none"`, `poster`, `width`, `height` and `aria-label`, and no `autoplay`: `site.js` plays it only while it is on screen and not for visitors who ask for less motion. The site check (`hero-claims.mjs`) requires exactly that.
