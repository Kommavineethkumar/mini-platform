# Web pages on a board

Labs "Web pages on a board" (`labsPages` in Canvas, off by default). Paste or drop web addresses, or drag a tab onto a board, and each is
the page: its picture from far away, the page itself once the person is close. Code: `apps/canvas/src/pages/`.

The idea came from a board of 300 working pages laid out in rows. What Mini adds: the page is the one the person is signed in to, a board
other people can open shows nobody else's, the picture always says where the page was left, and stepping back lands exactly where the
person stood.

## What it is like

- **From far away** every page is a picture with its name above it. Hundreds are laid out and moved like any other shapes: frames, arrows,
  notes, Undo and Tidy work on them.
- **Up close** the page nearest the middle gets a thin outline and a bar above it: its name, its address, Open in the Browser, and Go into
  this page. If all of it is in view and the board is still, it works: the wheel scrolls it, links and fields work.
- **In a page** (double-click, or Enter on the selected card): the page fills the view under its bar, and the board's floating tools make way.
  The arrows go to the page beside it in the row while the keyboard is on the board. Escape, or the bar, goes back to where the person stood.
- **Out by hand**: a pinch, or a swipe sideways that the page has no use for, moves the board as if the page were not there.
- **A link that wants its own window** becomes a page under this one, joined to nothing and one step of Undo. On a board other people can open
  it opens in the Browser, since a link pressed there is nobody else's business.
- **A page that went somewhere else** stays there on this device. "Keep this page" writes the new address on the card.

## How a picture becomes the page

A page is a view of the system's over Mini's window (`host.webview`, the built-in engine). It can't be cut at the board's edge, turned, or moved
in step with the board between two frames. So it is never moved while it is seen:

1. The board comes to rest (170 ms) with all of the page in view and nothing of Canvas's over it.
2. The page is set, at its final size and zoom, beside the window. Its scroll place is put back.
3. A picture of it is taken there and drawn on the card, the old one giving way over 160 ms (at once with reduced motion).
4. The page is put over that same picture. Nothing changes on the screen.
5. When the board moves, the page is hidden at once: the picture under it, never older than a moment, is what moves.

A page is laid out 1280 pixels wide whatever its card's size, by the page's own zoom, so it reads the same as its picture.

| | |
|---|---|
| Works at a time | 1 |
| Kept ready, out of sight | 2 more; up to 6 in all while something typed is in them |
| Let go | the one used longest ago, and any after 10 minutes unused |
| Pictures in memory | 160 × 100 for every page, 640 × 400 for up to 40 in sight, and 4 as sharp as the page |
| Pictures on the device | 160 × 100 and 640 × 400 for the last 600 pages |

## Laid out in rows

"Lay out pages…" (More, the command menu, or by asking the Agent) puts many pages down at once. A small dialog says what: the open tabs, a
site, or a project. It shows the rows that come of it, each with a tick and its count, and nothing is on a board until the person presses
"Lay out". Then the rows slide out of one pile to their places beside what is there, the view goes to them, and one Undo takes them all off.

- **Rows are frames with names**, so they move, fold, present and export like any frame, and a name is still read from far away.
- **Open tabs** (`tabRows`): a row for each tab group, then for each site with two tabs or more, then "Other tabs". The Browser never lists a
  private tab; the Agent's own tabs and snoozed ones are left out.
- **A site** (`siteMap.ts`, `siteRows`): Mini opens it once in a private page, signed in to nothing, that can reach nothing on the person's own
  network, and reads the links of that page and the site's own list of pages. Rows go by the first part of the address, "Start here" first.
- **A project**: the window does what "Lay out on a board" in the project's menu does; Canvas says which and hears only whether it could. With
  pages on boards, the project's tabs are pages in a frame under the rest.
- **All of it in view.** The board's smallest zoom is a tenth, so many pages come in with smaller cards, and the names of the rows are drawn
  from that far too, which other frames' are not.
- **At most 300 pages at a time.** When there are more, every row keeps its share, and the dialog says how many are left out.
- **On a board other people can open** the pages go on a new board of the person's own, and the dialog says so.

**The Agent** has one action for it, `canvas.pages.lay.v1`. It says what the person asked for: `tabs`, `site`, `project`, or `pages` with rows
it found itself. Canvas reads the tabs, the site or the project itself, after the person sees the dialog, and the answer is only "asked": no
title, no address, no count, and not whether they pressed. The dialog names who asked. It gives the Agent nothing to read that it could not
read before, and no way to put a page on a board without the person.

## What stays private

- **On the board**: the address (cleaned as every address on a board is, `parseSource`), a title, and `page: { v: 1 }`. Nothing about how the page looked, where it was
  scrolled to, or who was signed in. An export, a teammate and an agent get a card with its name and site.
- **On this device**: pictures, titles, the scroll place, where a board was left. In Canvas's own store, never sent. "Remove page pictures from
  this device" in the command menu takes them away.
- **A page that asks for a password or a card** leaves no picture on the device.
- **The first picture** is taken in a private page, signed in to nothing, that can reach nothing on the person's own network, three at a time, and only while the board is
  in view.
- **Only the person's own pages are opened by themselves**: the ones they put down on this device or stepped into. One that came another way (a teammate's, a file's,
  another device's) waits until they go into it, or choose "Get pictures of the pages here". Otherwise a card would be a way to make someone else's Mini ask an address.
- **A private tab** never gets here: its drag names no address (`linkCards.ts`).
- **The Agent** gets no way to read a page from this. What Canvas runs in a page reads its title, address and scroll place and no words of it (`pageScript.ts`).
- The page's asks (camera, a file, a download, a sign-in window of the server's) are told no, and the bar says to open it in the Browser.

## What it can't do

- Without the desktop app there are no pages: cards show their name and open in the Browser.
- It is the built-in engine. A person who browses with another engine in Mini is signed out here until they sign in once.
- A page partly out of view is its picture. On a Mac pages have a container that could cut them; that has not been tried.

Tests: `apps/canvas/test/pages.test.ts`, `pages.ui.test.tsx`, `layPages.test.ts`, `layPages.ui.test.tsx`; the window's part of a project in
`ui/shell/src/frame/projectBoardFrames.ui.test.ts`.
