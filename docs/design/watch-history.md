# How a watched page changed over time

A watched page tells the person when something happens. This is the other half: going back to see what happened. It opens from the page's
row in **Watched pages**, as **Changes over time**, and from **Page updates** for a page that changed more than once since
the person looked. The watching itself is [page-watch.md](page-watch.md).

## What a person sees

* **A timeline**, newest first. The day stands on the left, each change on the right. One line that changed is there to read, the old words
  struck through beside the new ones, and there is nothing to open. Only a change of several things opens, to each of them. The newest is
  open already. A filled dot is a change Mini told of.
* **Words, not a diff.** “Sold out” became “Buy tickets”. The price went down to €49, from €59. New: “There is now a second evening”. No
  line numbers, no plus and minus, no counts of paragraphs. What was and what is stand in the same line, struck through and marked.
* **Compare two versions**: two lists of dates, and what is different between them in the same words. It starts with the first and the
  newest. The earlier one always stands first.
* **Copy this change**, beside each one: the page's name, its address, the time and every line of the change, as plain text.
* **The price line** of a watched price stands above its timeline.
* **Delete history** at the foot, beside the sentence that says what is kept. It can be undone. The watch goes on, from how the page is now.

The shape follows the changelog pages collected on vibrant.design (Vercel's and Cursor's): a quiet date column, one hairline, one sentence
for each entry, and everything else a press away.

## What is kept

| | |
| --- | --- |
| When | Only when a check finds a change worth showing, or another price. A page that stands still costs nothing, and dates, counters and clocks are no change |
| What | The lines the watch looks at: the page's own text, only the picked part when it watches one, or the answer when it brings one. Never a picture, a form or a menu. With a price, the price and whether it could be bought |
| The first change | Keeps two versions: how the page was, from what the watcher remembers between checks, and how it is now |
| How many | 100 versions of a page (`VERSIONS_KEPT`), 500 KB together (`HISTORY_BYTES`), a year (`HISTORY_DAYS`). At most 50 MB for all 100 watches, and far less in practice, because a line that stands in many versions is stored once |
| What goes first | The newest 20 stay whole. Of the older ones, the version closest to its neighbours for its age goes, so a page that changes every hour keeps every step of today and still what it said in spring. The next version then says "3 changes in one" |
| Where | On this device, in the Browser's own storage (`browser.watch.history.<id>`). No action hands it out, so no app and no agent reads it |

**It goes** when the person deletes it, when they stop watching the page (Undo brings it back), when the watch is pointed at another page
or another part of it, and at the next check after its site was put on the list of sites Mini never keeps. It **stays** when only the words
of the watch change, and when a page is followed to the address it moved to.

A history that would not fit in storage is not written, and the check is saved without it: watching comes first.

## What was there already, and is used

* What counts as a change: the watcher's own comparison (`diffLines`, `partDiff`, `diffDetails`). The timeline never shows what Mini would
  not have told of, and never leaves out what it did.
* Lining up lines and words: `diffParagraphs` and `noiseKey` of the changes since the last visit (`core/lookAgain.ts`). That feature keeps
  pages the person visits, for 30 days and only two versions, so its store is not used here.
* The price line: `ui/WatchPrice.tsx`.
* A board of departures is one line many times over, with other times in it. `core/pageDetails.ts` pairs each line with itself: first the
  ones that stand there as before, then the ones with the same time and place and another status, then by what they still have in common.
  A line that left the board moves nothing else.
* The last 40 checks stay in Edit watch. They say how the checking went; the timeline says how the page did.

## Code

| Part | File |
| --- | --- |
| Which versions stay, and how they are packed. Pure | `apps/browser/src/watch/core/history.ts` |
| What is different, in words. Pure | `apps/browser/src/watch/core/changes.ts` |
| Written in the same write as the check; delete and Undo | `apps/browser/src/watch/store.ts` |
| The screen | `apps/browser/src/ui/WatchHistory.tsx` |

## Not done, and known

* A page that is read in another way than before (opened, when it was only fetched) starts anew on the timeline, and says so. Comparing
  across that line can show lines that only the reading makes different.
* What the page looked like is not kept, only what it said.
* A change that comes and goes between two checks was never seen.
