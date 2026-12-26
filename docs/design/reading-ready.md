# A few pages ready to read

Read later fills up faster than anybody reads. A long list asks "which one?" every time, and its number grows into a reproach. So Mini can
choose a few pages at a time the person sets, have their words on the device by then, and show one short list.

## What was there already, and is used as it is

| Part | What it does | Used for |
| --- | --- | --- |
| Read later (`core/readLater.ts`) | The list, the minutes a page takes, where the person stopped | What to choose from. No second list |
| Saved copies (`core/laterCopy.ts`, `laterCopies.ts`) | A page's words, kept beside its row | Offline reading. A page fetched for this is the same kind of copy, in the same place, under the same limit of 300 |
| Reading a saved copy (`ui/LaterReading.tsx`) | Reader's view over a copy, at the place the person stopped | What a page on the short list opens in |
| Page watch (`watch/load.ts`, `core/backgroundLimits.ts`) | Reads a page out of sight, one at a time, within a budget | Fetching the words of pages saved without them |
| The Articles app's reader (`core/extract.ts`, `pageDom.ts`) | Finds the article without a DOM, so the worker can | Turning a fetched page into a copy |
| The snooze picker's time fields, quiet hours, New for you | Days and a time; when a notice may go out; news on New Tab | The question, the notice, the row |

New are only the choosing, its reasons, and the short list.

## What a person sees

- **Have a few ready each morning…** on Read later, once four pages wait. With fewer, a line says how many more it takes. One dialog: a time (every day at 8:00 to start with), two, three
  or five pages, and whether to be told. It is in the command bar too.
- **Ready to read**, on top of Read later: each page with its time to read, its site, one or two lines from the page itself, and why it is
  there. A press opens its words at once, with the network off too.
- **Swap** puts another page in its place. **Not today**, in the row's menu, takes one off. Both have Undo, and neither removes anything from Read later.
- One notice, "Your reading is ready: 3 pages, about 14 min", and one row under New for you until the list was seen.

## Which pages, and why

Each place on the list has a reason, and the reason is said on the row.

| Reason | Which page | What the row says |
| --- | --- | --- |
| Started | The last one they began and did not finish | You started this one |
| New | Saved in the last seven days | You saved it yesterday |
| Short | Five minutes or less | A short one |
| Earlier | From further down, another place each day | From your list in September |

No two pages of one site and one page over 20 minutes at most, while there are others. The same day and the same list give the same pages,
so nothing changes by looking again. There is no guess at what somebody likes: that could not be said in a line they can check.

## Never a debt

- Nothing says how many pages wait. While this is on, Read later and New Tab leave their count out too.
- An old page says which month it is from, not for how many days it has waited.
- What was left goes back to the list by itself. It is not offered again for three days, or for fourteen after Swap or Not today.
- Yesterday's list is replaced, never added to. No streak, no "missed", no badge.
- After three lists in a row that nobody opened, Mini still makes one but fetches nothing and says nothing, until somebody looks.
- When all are read it says "That's all for now." More comes only on a press.

## The rules

| When | What happens |
| --- | --- |
| Before the time | From 12 minutes before, the words of chosen pages without a copy are fetched: one at a time, without the person's sign-in or cookies, silent, 30 seconds and 10 MB each at most. Low memory, battery saving and "Pause background work" hold it back |
| A page cannot be read: behind a sign-in, a video, a robot check | Another one is chosen. It is left alone for 30 days and stays on Read later |
| A page is gone from its site | With a copy it is offered like any other. Without one it is passed over, and its site is not asked again |
| No network | The list is made of pages whose words are here. Nothing is held against the others. With none here Mini tries again every 15 minutes for three hours, then lets the day go |
| Asleep or closed at the time | The list comes when Mini is back, that day or within three hours. Several missed days are one list |
| Quiet hours, Do Not Disturb | The list is there at its time and the notice waits for their end. Whoever looked before then gets none. The dialog says so when the time is inside quiet hours |
| A very long list | 500 pages are the most Read later keeps. Choosing reads the list only, and fetches no more pages than it shows, and those that fail |
| The clocks change, or the person travels | 8:00 is 8:00 on the clock on the wall |

## What each page is about

The line is the page's own: the first sentence or two of its article that say something (`core/laterAbout.ts`). Credits, dates, consent and
sign-up lines are passed over. A page with no such line shows none. Nothing is summarized, so nothing can be wrong about the page.

**An AI service is optional.** The choice shows only where one is set up, and is off until it is ticked. The service then gets the title and
up to 24 numbered sentences of a chosen page, without its address, and can answer only with a number. So it picks the line, and what is
shown is still the page's own sentence, whatever a page tells the service to say. An answer that is not a number gives the first lines.

## How it works

`core/laterReady.ts` is pure and has every rule above. The worker's run is `laterReadyRun.ts`, one action (`browser.readLater.ready.v1`) and
one entry of the host's schedule, set to the next minute something is due, so it works with no Browser open and costs nothing in between.
Agents and other apps are refused, as they are for Read later itself. The state is one key, `browser.laterReady`, with the ids of the
chosen pages and their lines. The view's side is `laterReady.ts`, `ui/LaterReady.tsx` and `ui/LaterReadyDialog.tsx`.
