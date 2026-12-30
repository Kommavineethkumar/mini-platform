# Live pieces of websites

Status: built 2026-12-24 behind the Labs switch **Live pieces of websites** (core setting `labs.pieces`, off). Covered by unit tests, and driven on 2026-12-30 in Mini's own window on Linux (WebKitGTK) with a local website: the small window, the sidebar, the strip over another website, and the results of a search.

Pick a part of a web page (a search bar, a player, a timer) and keep using the real thing in a small window, in the sidebar, or on another website. A live card ([live-cards.md](live-cards.md)) is a copy that can't be typed in. A piece is the site's page opened a second time with everything but the part hidden, so it works, updates and stays signed in.

## Using it

1. In the Browser: More, **Use part of this page…**, press the part. With the switch off the same row is Pop out part of page, as before.
2. Pick a place: **In a small window**, **In the sidebar**, or one of the websites open in a tab.
3. The piece's own menu opens its page, moves it, or removes it (with Undo).

## Decided (Pavi, 2026-12-24)

- All three places. Results of a search from a piece open in a new tab, for now.
- On another website a piece is a strip along the top or bottom edge, for which the page makes room. It shows on every page of that site, or on one page when the person says so.
- The sidebar may hold a working page, for pieces only (an exception to D23).
- Parts of sign-in, bank and payment pages can't be taken, nor a part with a password or card field. Mail and health pages may be in a window or the sidebar, never on another website (`mayBePiece`, `mayGoOnPage` in `piece.ts`).

## How

| Part | Way |
| --- | --- |
| The page | `host.webview` of a Browser view, always in the built-in engine, in the picked tab's profile. A tab in another engine has its cookies copied first. Not a tab: no history, not in the agent's reach. No new permission |
| Only the part | `pieces/pieceScript.ts`: hides by visibility, moves the part to the corner, shows what the part names in `aria-controls` and `aria-owns`, says its size when asked |
| Running it | `pieces/runPiece.ts`: opens the page over its place, asks its state, follows its size, puts it away under menus |
| Growing | `grown` in `piece.ts`: over what is below, or above near the end of the window. Only then does it lie over another page, so only then is `show` sent with `front: true` |
| Leaving | A followed link or a GET form is handed over as an address and opens in a tab. When a press made the page go somewhere by itself, that address opens in a tab and the piece goes back to its own page. What was sent by POST is not sent again: the tab opens the address only. A page that moves with no press opens nothing |
| Asking | A piece answers no to camera, location, file and sign-in questions, and says that its page can answer them |
| Sleep | Unused, unchanged and with nothing typed for 10 minutes it becomes a picture and its page closes. A press wakes it |
| Kept | `browser.pieces` in the Browser's storage, per workspace: at most 12, and 4 in one place. A window carries its own piece |

- **Window** (`native/piece.rs`, `ui/shell/src/frame/PieceWindow.tsx`): a pop-out window with no title bar of the system's, always on top. The shell draws a 24 px bar that is always there, because the page lies over everything below it. The window follows the piece's height (`{type:"window", op:"fit", h}`): its top stays, unless it would pass the end of the screen.
- **Sidebar** (`frame/sidebar/Pieces.tsx`): one Browser frame shows all of them. The shell knows only how many there are and how tall they are. Hiding the sidebar or folding the section closes their pages, so words not yet sent are lost then.
- **Another website** (`ui/PieceStrip.tsx`): Its menu, like the one in the sidebar, has Reload. the strip is the Browser's own, beside the page, and the piece's page lies over the strip. Never an iframe in the other page, and never the part's HTML copied into it: sites refuse frames, cookies are blocked there, and the page could cover a frame or read a copy. The other page is told nothing, so all it can notice is that its window became a little lower.

## Not seen yet

In a real engine other than WebKitGTK on Linux: the hiding on many sites, typing with an input method, zoom in a narrow place, the raise on macOS and Windows, and the window without a title bar. `spikes/live-pieces/stack.py` showed on Linux that a page made later takes presses meant for the piece until it is raised.

## Later

A free spot over the page, results inside the piece, and a page that becomes the tab when a piece leaves (so that a POST keeps its answer).
