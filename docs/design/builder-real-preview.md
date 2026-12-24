# Your own data in the preview (Builder, Labs)

Turned on with the Builder setting `labsRealPreview` (also in Settings › Labs, "Your own data in the preview"). Off by default.

An app made in Builder can read other apps ([builder-cross-app-data.md](builder-cross-app-data.md)), but the preview shows a sample:
the person sees their own notes only after they add the app. With this, one line under the app says "This is not your own data
yet." with the button **Use my data**. A press shows the real notes, tasks or files in the preview. **Back to sample data** undoes it.

## When it is offered

All of these, worked out again for every version (`realReads`, `core/app/realPreview.ts`):

- **The person made every version of it here.** Each kept turn from the person's own ask carries a mark, `Turn.mine`, and only when
  the turn before it has one too. A copy of a teammate's app, one carried on for a teammate, a suggested version that was taken in, a
  turn sent by a session (build together) and a published version put back carry none, and neither does anything built on them. Undo to before such
  a turn and it is offered again. A draft with `fromTeam` is refused as well.
- **The page is the one its turn kept.** A page changed by another way is not.
- **It names what it reads in plain text**, and the action is in the catalog (read-only, answers without a view). The page was
  kept, so the person has pressed Allow for each one.
- **The read stays on this computer.** Only apps that cannot fetch from a website count (a short list, held against their
  manifests by a test), so what a page writes in an input goes no further. Browser, Agent and Platform tools are out for this reason.
- **The page can be locked** (below).

Apps made before this have no mark, so they are not offered it. "Not known" is read as "not the person's own".

## The press

It holds for this app, on this stage, until something ends it: Back to sample data, another app, Start, a restart, a version that
reads an id that was not there when it was pressed, editing by hand (Select a part, Edit text, Style) and Compare. It never comes back by
itself. The button is Builder's own, outside the app's frame, so the app's script cannot press it.

## How it works

1. The stage makes a **new frame** for it, and a new one again on the way back, so nothing is left in the window.
2. The page asks with `{ type: "use", id, action, input }` over the preview's channel. Builder (`previewReader`) checks the id against the
   ids of the press and the input (a plain object, at most 20,000 characters), reads it with its own `actions.invoke`, and answers. At most
   300 reads a page, 6 at once, 16 million characters an answer (a 10 MB picture fits). A refusal shows Mini's words, as when it is installed.
3. In this mode Builder hears two things from the page: its reads, and which screen is open, by a name that is written in the page.
   Errors, messages, titles, pointing, edited words and noted parts are not heard.

## No way out

| Way | What stops it |
|---|---|
| fetch, sockets, beacons, `a[ping]` | the page's policy, `default-src 'none'` |
| pictures, CSS `url()`, `@import`, fonts, media | the same; pictures only `data:` and `blob:` |
| forms | `form-action 'none'` |
| new windows, the top window | the sandbox has no popups and no top navigation |
| files | this frame has no `allow-downloads` |
| the frame going to another address | Builder's page is served without `frame-src` for websites; on the press Builder adds `frame-src 'none'` to itself, so `data:` and `blob:` addresses are out too |
| markup in a note that is a script, a nested page, `eval` | the policy names Builder's scripts by hash, in place of `'unsafe-inline'` |
| WebRTC, voices that are read out online, `navigator.share` | taken off the page before the app's script runs (`bootLocked`) |
| `<link rel="preconnect">` and look-ups of a site's name | such elements cannot be made or written into the page; look-ups ahead of a press are off |
| `mini.fetch`, `mini.open`, `mini.send`, `mini.fs` | as in every preview: a sample, or a plain refusal |
| `mini.ask` | not answered in this mode, so nothing on the page is put to a model |
| what the app saves | a store inside the frame, gone with it |
| smoke run, screen pictures, sizes, Compare, versions, the team's preview | frames of their own that never get an answer, and that now ignore messages from any frame but Builder |
| publish, share, the project's files | made from the page's source, which never holds an answer |

## What is not covered

- **Another installed app that is in on it.** A page in a frame can always post a message to another frame. A hostile page and a
  hostile installed app, written for each other, could pass data on. Every installed app can do the same today.
- **A browser's own gaps.** The list above is what is known of WebKit and Chromium. It was read and tested without a browser: the
  scripts run in happy-dom, the policy is checked as text, and the reads were run on a real host. Nobody has looked at it in Mini's window.
- The person can copy or print what they see.

## Code

`core/app/realPreview.ts` (who may, the reads), `core/app/lockPage.ts` (the policy and the lock), `core/app/sha256.ts`, `ui/RealData.tsx`; small
additions in `core/preview.ts`, `ui/usePreview.ts`, `ui/PreviewPane.tsx`, `ui/App.tsx`, `main.tsx`, `core/app/history.ts`. Tests:
`app-real-preview.test.ts`, `app-real-preview.ui.test.tsx`, and one check in `tools/e2e/builder-reads-apps.api.e2e.mjs`.
