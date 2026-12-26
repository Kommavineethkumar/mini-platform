# Pages to try Controls for what's playing with

They make their own sound (the film is a small file beside them), so nothing is downloaded. Serve this folder and open the pages in the Browser of the desktop app, with
Settings › Advanced › Labs › "Controls for what's playing" on:

    python3 -m http.server 8099 --bind 127.0.0.1 -d apps/browser/test-pages/player

| Page | What it is | What to look for |
|---|---|---|
| `tone.html` | A quiet 32 minute tone with a title and artist (`mediaSession`) | The title in the top bar, back, forward, the slider, speed, mute |
| `tone.html?at=960` | The same, beginning 16 minutes in the first time | Wait 20 seconds and reload: "Continue at 16:20" or so, once |
| `song.html` | A three minute tone, no title of its own | The tab's title, no speed (a short sound) |
| `film.html` | A video of two and a half minutes | Position, speed, and Picture in picture where the engine can |
| `live.html` | A video with no end, drawn on a canvas, with sound | "Live", no slider, Picture in picture where the engine can |
| `keeps-speed.html` | A long tone that puts its speed back | "This page keeps its own speed." |
| `webaudio.html` | Web Audio only, no player | Mute and go to the tab, on an engine that reports sound (Chromium); nothing on the built-in engine |
| `ding.html` | A half-second ding every eight seconds | Nothing in the top bar |
