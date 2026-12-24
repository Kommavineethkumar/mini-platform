# Pages to try Notes on a video with

Everything is beside them and was made with `ffmpeg` (a test picture with its second on it), so nothing is downloaded. Serve the folder above, and open the pages in the Browser of the desktop app, with Settings › Advanced › Labs › "Notes on a video" on:

    python3 -m http.server 8099 --bind 127.0.0.1 -d apps/browser/test-pages

| Page | What it is | What to look for |
|---|---|---|
| `video-notes/lesson.html` | A video of seven minutes, playing without sound | "Notes" beside the address, a note with its time, back again after a reload |
| `video-notes/captions.html` | The same with captions | "What was said" puts the sentence of that moment in the note |
| `video-notes/two.html` | Two videos, seven and four minutes | The choice between them, and each one's own notes |
| `video-notes/advert.html` | A short clip takes the video's place in the same player | A time isn't pressed on the clip, and the controls come back with the lesson |
| `video-notes/clip.html` | Two and a half minutes | Nothing beside the address |
| `video-notes/frame.html` | A YouTube player in a frame (needs a connection) | No chip; the menu's "Notes on this video" says why, and opens it on its own page |

`player/live.html` and `player/song.html` have nothing beside the address either.

`python3 -m http.server` can't send a part of a file, so an engine may not seek in what it has not loaded yet. Any server that can shows it as it is.
