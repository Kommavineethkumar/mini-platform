# Sources: the way back to where words came from

Browser, Reader, Notes, Canvas and the Agent all keep words that started somewhere else. A quote that cannot be opened again
at its passage has to be searched for by hand, so the apps share one shape for the place, `SourceRef` in `sdk/js/src/source.ts`:

| Kind | Fields | Opens |
|---|---|---|
| `page` | `url`, `title?`, `quote?` | the Browser at the page; at the passage when `quote` is given (`{ url, quote }`) |
| `document` | `path` (in the workspace), `page?`, `title?`, `quote?` | the Reader at the page, with the words lit (`{ path, page, quote }`) |
| `note` | `id`, `title?` | the note |
| `chat` | `id`, `title?` | the chat |

* **Read it with `parseSource`, always.** It is the boundary between apps: only these fields, cut to size, and an address loses
  its user name, password, fragment, and the query fields that can carry a session or a campaign.
* **Open it with `sourceView`**, on the person's own press, and name it with `sourceLabel` and `sourceOpenLabel`.
* **A private tab has no source.** The Browser refuses before it reads the tab (cross-app-flow.md).
* **A PDF's path is about this computer.** It never goes onto a board, a session or a page other people can see. A page's
  address may.
* **A quote is a hint, not a promise.** The page may have changed. The app that opens it looks for the words, and when they
  are not there it says so and shows the page anyway.

## Where each app keeps one

* **Canvas** (`apps/canvas/src/shapeSource.ts`): the optional field `source` on a shape. On a board other people can open only a page
  is written there; every other kind is taken off each edit before it is written and kept on this device, by board and shape
  (`mini.canvas.sources.v1`, the newest 500). Reading follows the same rule, so a path another build wrote on a shared board is never
  offered. A shape whose source does not read stands without one.
