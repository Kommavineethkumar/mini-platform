# Hide parts of a site

A bar that follows you down the page, a chat bubble, a wall of "Recommended for you". With this on, the person points at a part of a page and it goes away, and stays away on that site.

Labs switch: **Hide parts of a site** (the Browser's own setting `labsHideParts`, off by default). It works in the desktop app, on web pages.

## What a person does

1. Browser menu, **Hide parts of this page…**. A bar appears above the page.
2. The part under the pointer is outlined. A press hides it, and it folds away. Then the next one, as many as they like.
3. **Undo** brings the last one back, **Wider** hides the part around it too, **Narrower** goes back. ↑ and ↓ do the same to the outline before a press, ← and → go to the parts beside it, Enter hides, Esc is done.
4. The bar says where it holds: **Every page of news.example**, or **Only this page**.

After that a quiet mark by the address says "3 hidden". It opens the list: each part by its own words, with a small drawing of where it stood, and **Show again**. **Pause for now** shows them all until it is turned back or Mini is opened again. **Show everything** forgets them, with Undo. The same list is in Site information.

## Knowing a part again

The Browser keeps a description, not a place in the page's code (`PartMark` in `core/hideParts.ts`):

- the names the site gave it: id, class names, `data-testid`, role, spoken name, the site an embed comes from
- its heading and its first 60 characters, with every number read as any number
- up to four parts around it, and whether it lies over the page or sticks to an edge

Class names made by build tools (`css-1ab2cd`, `sc-bdVaJa`) are left out, and of `Promo_bar__x7Ks2` only `Promo_bar__` is kept. On a visit every part of the same kind gets points for what fits. It is hidden when at least 60% fits, when something of its own proves it (not only its place, or a name it shares with its neighbours), and when no other part comes close. Otherwise **nothing is hidden**, and the list says "Not on this page" or "Several parts look like it". A part that can't be told apart to begin with is refused at the press.

## What always stays

| Part | Mini says |
|---|---|
| The page itself: `main`, or what holds most of the text | This is the page itself, so it stays |
| A drawn password box, or a card form | This part has a password box, so it stays |
| A cookie notice with a no, or a way to its settings | This is a cookie notice. Answer it, so the site knows your choice |
| A wall that asks to subscribe, pay or sign in, and the dimmed ground behind it | This part asks you to subscribe or sign in, so it stays |
| An embed over most of the window that Mini can't read | Mini can't read what this part asks, so it stays |

The same is asked on every visit, and again when something inside a hidden part changes: a hidden box that turns into a sign-in shows again. A newsletter box is not such a wall and can be hidden.

This is not an ad blocker: there are no lists, and nothing is hidden that the person did not point at. Nothing is kept from loading either.

## When a page is held still

A box over the whole page often stops the page from scrolling. Scrolling comes back only when the part that was hidden is the one that covered the page, and no wall that asks for something is left.

## How it works

1. `hidePartsLab.ts` is the small part that is always there. `hideParts.ts` (pages and what is kept) and `hidePartsPick.ts` (pointing) load when they are needed.
2. Pointing is the picker of live cards (`core/partsPicker.ts`), with one new way to use it: `each`, which hands over each part at once. It lies over the page while it is on, so an embed can't keep the pointer to itself.
3. In the page, `core/hideParts.page.js` puts one mark on a hidden part, and one style sheet hides marked parts. A widget that insists on being shown in its own `style` gets the answer there, and its old `style` back later. Sound and video in a hidden part are paused.
4. It looks again when the page changes. In the first seconds that happens before the change is drawn. Later, or when looking takes long, at most four times a second.

### Without a jump

The Browser hears of a new page about a tenth of a second after its first paint. So a tab opened while a site has hidden parts is told which sites those are (`host.webview create {startHold}`, CONTRACT § 3.1): the engine leaves a new page of them blank until the parts are put away, half a second at most.

A tab keeps the list it was opened with. On a site where something was hidden for the first time in that very tab, the part can show for about 0.1 s when the page loads again, until the tab is opened anew. The same goes for the tabs that open with Mini, before the list has been read.

## Paper, agents and other readers

- **Print and Save as PDF** have the whole page: the style sheet is for the screen only.
- **An agent reading the person's tab** reads the whole page too. While `browser.read`, `browser.snapshot` or a wait for words runs, hidden parts are laid out of sight instead of taken away, so they are read and the person sees no change (`readWhole`). A picture of the tab shows what the person sees. An agent can't press a hidden part. No action was added, so no agent or app can hide or show anything.
- **An Agent's own tabs** are never touched.
- What the person sends themselves, like "Save page to Notes", has what they see.

## What is kept

`browser.hiddenParts`, on this device and per workspace: for each site the descriptions above, where each part stood, and when it was hidden. For "Only this page" also the page's path and a short mark of its question, never the question itself. At most 40 parts for a site and 400 in all; the oldest go first.

A **private tab** keeps nothing: what is hidden there holds until the tab closes. What was hidden in other tabs is not used there, since it would tell the site something about the person.

## What it can never do

- Send anything, or ask a site for anything.
- Remove or change what a page says. Switched off, every part is back at once.
- Hide a part of a page inside the page (an embed): only the whole embed.

## The layout editor

"Change this site's layout" can also hide a region. It is for arranging Mini and its apps, goes by the place in the page alone, and belongs to the shell. This feature is for one press on somebody else's page, so it has its own way of finding a part again and its own rules for what stays.

## What is not covered

- A site can see that a part is not drawn, as with any browser setting that changes a page, and may object.
- Words for walls are known in 14 languages. One that says it differently, and covers less than the whole window, can be hidden.
- Tried in a running Mini on Linux (WebKitGTK) on the pages in `apps/browser/test-pages/hide-parts`. Not yet on a Mac or Windows, nor on real sites. The downloadable engines ignore `startHold`, so parts may show for a moment there.
