# Live pieces of a page

Status: a design with proofs, 2026-12-24. Nothing in Mini uses it. Pick a part of a web page (a search bar, a player, a timer) and keep using the real thing in a window of its own, in the sidebar, or over another site's page.

A live card (live-cards.md) is a copy that can't be typed in. A piece is the site's page opened a second time with everything but the part hidden, so it works, updates and stays signed in.

## Decided

- Results of a search from a piece open in a new tab, for now. Opening them in the piece may come later.
- Open: where a piece sits in another page (pick: a strip at an edge, for which the page makes room), on which pages it shows (pick: that site), whether the sidebar may hold a working page (pick: yes, for pieces only; it bends D23), and which pages stay out (pick: `onNeverList` sites; mail and health only over other pages).

## How

| Part | Way |
| --- | --- |
| The page | `host.webview` of the Browser's own view, in the picked tab's profile. Not a tab: no history, no owner record, not in the agent's reach. No new permission |
| Only the part | `apps/browser/src/pieces/pieceScript.ts`: hides by visibility, shows what the part names in `aria-controls` and `aria-owns`, says its size |
| Growing | `grown` in `piece.ts`: over the page below, or above near the bottom |
| Leaving | A link or a GET form the browser would follow is handed over as an address for a tab. Anything else that leaves (a script, a POST) keeps going: the page itself becomes the tab (`adopt` where the view differs), and the piece opens afresh |
| Over a page | A second native page above the first. Order follows creation on every desktop, so it needs a `raise` after a page is made or woken: `reorder_overlay` (GTK), `sortSubviews` as in `lift.rs` (macOS), `SetWindowPos` (Windows). An off-screen engine draws in the Browser's own HTML, so there it is CSS |
| Which engine | The one of the page it lies on: a page drawn in HTML would be under a native one |

Never an iframe in the other page, and never the part's HTML copied into it: sites refuse frames, cookies are blocked there, and the page could cover a frame or read a copy.

## Proofs

- `apps/browser/src/pieces/pieces.proof.test.ts`: a stand-in with the shape of Google's home page on that day (584 x 52, and 584 x 459 with suggestions). Also shows that today's Pop out part of page hides the suggestions of a bar picked by itself.
- `spikes/live-pieces/stack.py`: real presses on two boxes in a GtkOverlay. A page made after the piece takes the presses meant for it, until the piece is raised.

## Not proved

In a real engine: the hiding, typing with an input method, scrolling the part to the corner of its view, zoom in a narrow place, the raise on macOS and Windows, how far a piece trails a scrolling page, and handing a page over to a tab.
