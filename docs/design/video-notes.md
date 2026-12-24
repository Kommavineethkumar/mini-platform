# Notes on a video

People learn from long videos. They pause, switch to a note, type, go back, and lose their place. With this on, a video gets a small panel beside it: write a note and it carries the time, press the time and the video goes there.

Labs switch: **Notes on a video** (the Browser's setting `labsVideoNotes`, off by default). It works in the desktop app, on ordinary web pages.

## What a person gets

| Where | What |
|---|---|
| Beside the address | "Video notes", with how many there are, while the page in front has a video of three minutes or more |
| The Browser menu, the command bar | "Notes on this video" |
| The panel | A box, the list of notes, one quiet row for the video, and "Put in Notes" |

The page makes room for the panel, so nothing covers the video. In a pane narrower than 640 px it stands under the page.

- **Writing.** The first letter takes the time, three seconds back, because people begin to write a moment after they heard it. Enter keeps the note, Shift and Enter begins a line. "Pause the video while I write" is in the panel's menu, off to start; the video then goes on after Enter, if it was playing.
- **Going back.** Each note's time is a button. The note the video is at is lit, and the thin line above the list shows where the video is, the notes in it and the part that repeats.
- **The quiet row.** Pause, back 10 seconds, speed (0.75 to 2, with the voice's pitch kept) and Repeat a part. Repeat is one button pressed three times: where the part begins, where it ends, and no more. A speed is remembered for the site and set once when its next long video is found.
- **Picture** keeps the video's picture of this moment with the note. **What was said** puts the sentence from the captions there, and is only offered when the video has captions Mini can read.

A page with two or more long videos has a choice of "Video 1", "Video 2", each with its own notes. The one that plays is the one that is meant.

A note half written is not lost: it waits while another tab is in front, and when the page goes on to another video it is saved with the one it was about.

## Where the notes are

In the Browser's own storage on this device, in the workspace they were written in: one key for each page with a video, one for each picture, and one list. They are there again on the next visit, whatever the address said about the time or who sent the person. "Other videos with notes…" in the panel's menu lists the rest. Nothing takes them away but the person's own Delete, which has an Undo. Clearing a site's data doesn't either: these are the person's words, not the site's.

**Put in Notes** makes one note: the title, a link to the video, and a line for each note with its time as a link back. Pictures go to Files first, as with a how-to guide. Later the button reads "Add 2 new to Notes", and only those lines are added at the end of the same note. A note changed or deleted in the panel after that stays in Notes as it was. If the note was deleted in Notes, a new one is made of all of them.

## A link to a moment

| Site | The link |
|---|---|
| YouTube, Vimeo, Twitch videos, Dailymotion | The site's own (`t=`, `#t=`, `start=`), and Mini's mark |
| Any other | The page's address and Mini's mark, `#:~:mini-t=250` |

What follows `:~:` stays in the engine and is never shown to the page or sent to the site. The Browser reads it as the tab opens and moves the video once it is there. In another browser the mark does nothing: there a site with no way of its own opens at the beginning.

Notes opens a link with that mark, and "Watch the video" at the top, in Mini's Browser (`isMoment` in `apps/notes/src/kinLinks.ts`), where other links in a note open in the system's browser. If the video is open in a tab already, Mini goes there and moves it, instead of opening the page twice.

## How it works

1. With the switch on, the Browser asks the page in front which long videos it has: every 2.5 seconds at first, every 8 seconds after, and every second while the panel is open. Nothing is asked while the Browser is out of sight.
2. One script of the Browser's own answers (`core/videoNotes.page.js`). It looks at the page's `video` elements, and those in frames of the same site, picks the one the person would mean, does at most one thing to it, and says how it stands.
3. The answer is checked field by field (`core/videoNotesPage.ts`), and dropped when the tab, its web view or its load changed meanwhile.
4. What is asked for one video is never done to another. The script compares its place on the page and its length first, because an advert often plays in the same player.

The repeated part is the one thing left in a page: a listener on the video, under a name made new each time. It moves the video only when it plays past the end of the part, so the person can go elsewhere. It goes on behind other tabs and apps. It ends with the button, the video, the switch, and by itself when Mini has not asked for 90 seconds.

The captions are read once, when the panel is open. The page fetches the file from its own site, as its captions button would (`core/transcript.ts`, the same reading the Agent has).

## When it can't

| The page | What the person sees |
|---|---|
| Has a clip under three minutes, a song, or a live stream | Nothing |
| Plays an advert in the video's place | "Something shorter is playing there now, maybe an advert." The controls wait, writing still works. |
| Has the video in a frame of another site | No chip. The menu row says that notes, speed and repeat don't work there, and opens the video's own page where the player is YouTube's, Vimeo's, Dailymotion's or Twitch's. |
| Puts its speed back | "This page keeps its own speed." |
| Protects its video | "This video is protected, so Mini takes no picture of it." |
| Doesn't let its video be copied by a script | The picture is cut out of Mini's own picture of the page, so what the site draws over the video is in it |

## What it can never do

- Look at an Agent's tab, or let an Agent, a widget or another app read the notes. No action hands them out, and the one in the command bar answers only the person and says nothing about the page.
- Keep anything from a private tab. The panel works there, its notes are in memory only, go with the tab, and can be copied but not put in Notes. A site's speed is neither read nor kept.
- Run what a page says. Titles and captions are drawn as text, and made harmless before they go into a note.
- Send anything to a site, or start a video by itself, except the one Mini paused for the person's note.

No permission was added: the Browser could already save to Notes and Files when the person asks.

## To try it

`apps/browser/test-pages/video-notes/` has a long lesson, one with captions, two on a page, one with an advert, a short clip and a frame.
