# Recording the homepage demo clip

The homepage may show a short looping clip of the real native Mini window. Recording it is a **manual, local release step**: it needs a Mac with Screen Recording permission for the recorder, so CI cannot do it, and the clip is not regenerated on every build. The signing identity note in `tools/make-signing-identity.sh` explains why macOS permission grants follow the app's signature.

## Rules

- Record the real app, not a mock. `tools/shell-shots.mjs` drives headless Chrome against the portal over HTTP, so it can seed the same data and environment but cannot drive or capture the native window.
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
5. Add the `<video>` to the homepage with `muted playsinline loop preload="metadata"`, `poster`, `width` and `height`, and a reduced-motion fallback to the poster. The site check already requires those attributes.
