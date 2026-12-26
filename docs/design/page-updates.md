# Page updates: one calm summary

Ten watched pages should not mean ten interruptions. The person marks the few that may tell them right away. Everything else waits for one
summary a day, at a time they choose, and nothing arrives in quiet hours.

It is built on the page watcher ([page-watch.md](page-watch.md)): the watcher finds what happened and keeps it as events; this decides when
the person hears of it. The rules are `apps/browser/src/core/updateSummary.ts` (pure, with a test for each line below), the worker's side is
`apps/browser/src/watch/updates.ts`, and the screen is `mini://updates`, "Page updates" (`src/ui/PageUpdates.tsx`).

## What a person meets

* **A summary** at 9:00, when something changed: "4 pages you watch changed: Tickets, Exam results and 2 more." Open shows Page updates.
  With one page it says what is new and opens that page at the words.
* **A page of its own** for one they marked "Tell me right away".
* **Page updates**: each page once, with its new words and the ones before. Opening a row or its check mark is having looked.
* **The way there**: the notice, and "Page updates" in the browser's menu while a page is watched.
* **When Mini tells you**, folded at the foot of that page: the time of the summary, and quiet hours. The same settings are in Settings.

## The defaults, and why

| Choice | Default | Why |
| --- | --- | --- |
| A new watch | In the summary | What interrupts is the person's to pick. Marking is in the row's "…" menu |
| Summary | On, 9:00 | After quiet hours, at the start of most working days |
| Quiet hours | On, 22:00 to 8:00 | A page that changes at night can wait until morning |
| "Right away" pages close together | One notice in 10 minutes | Ten changes in one minute are two notices: the first at once, the rest together |
| One "right away" page | At most 3 notices in 24 hours | A page that never stops changing goes on in the summary |

## The rules

1. **Nothing new, nothing sent.** A day without news has no summary.
2. **Seen anywhere is seen.** One time per watch (`browser.watch.seen`), written by whichever screen the person looked at. What was looked at
   leaves the summary. Every screen that shows page updates reads `browser.watch.updates.v1` and calls `browser.watch.seen.v1`.
3. **Told once.** The same words are not told of twice until the person has looked, so a page that goes back and forth is told of once. A page
   that is back to what the person last saw is no news.
4. **Quiet means quiet.** In quiet hours, and while Mini's own Do Not Disturb is on (`notify/dnd`, so also Seasons' quiet hours and Quiet
   hour), nothing goes out, a marked page included. What waited goes out as one notice when it ends.
5. **A summary time inside quiet hours** moves to their end, and the setting says so.
6. **Asleep or closed at the time.** The summary comes when Mini is back, 20 minutes later, so the pages can be looked at again first and one
   notice holds everything. Several missed days are one summary. When the next one is less than 3 hours away, only that one comes.
7. **Kept before sent.** What was told is stored first (`browser.watch.told`), with a compare-and-swap, so two runs at once never tell twice.

It looked for an inbox and a digest to join first. The inbox in the top band is the Portal's list of what teammates sent, and Focus' digest
is about focus time; neither takes an app's news. Quiet hours by the clock exist only as a Labs season that turns Do Not Disturb on, which
this follows. So these two times are the Browser's, and only about watched pages.

## On a lock screen

The notice goes through Mini's own delivery (CONTRACT § 3.11, "Native notifications"). Outside Mini it says only that the Browser has
something new, unless the person turned on Show details. While Mini is locked or Presenting is on it does not even name the Browser. Pages
in private tabs, and mail, bank, health and sign-in sites, are never watched.

On the paired phone: [page-updates-phone.md](page-updates-phone.md). Nothing goes to its lock screen.

## In the sidebar and on the Dashboard

The same news waits in sight until the person looks, whether or not a notice was sent. Nothing new, nothing shown; a count is only of what is
still new, so it goes down as the person looks.

| Place | What it shows |
| --- | --- |
| Sidebar, a tab that shows the page | The unread mark and the word "Changed". No words of the page: a tab's row is not a private one |
| Sidebar, a page with no tab | A private row with the page's name and what is new, over the tabs. At most three; past that two, and "4 more updates", which opens Page updates |
| New tab page | A row each under "New for you", three and then "Show all". Clearing a row is having looked |
| Dashboard | The "Page updates" widget, private too. It has no sidebar placement, since the rows are there already |

**Looked at**, besides a row or a check mark on Page updates:

* the page was shown in front of the person from a load that began after the change was found (`updatesView.ts`), however they got there;
* "Mark as seen" or "Mark all as seen" on a sidebar row or the widget, each with Undo (`browser.watch.seen.v1`). They send `upTo`, the newest change that was in front of the
  person, so one found since stays new.

**The way to a change** is the view parameter `{update: <watch id>}`: the tab that shows the page, else a new one, at the words that are
new. The address is not in it, nor anywhere in the widget's data, since it can hold a token. A tab that still shows the page from before
the change is not reloaded, because what was typed in it would be lost: Mini says what changed and offers "Reload to see it", once.

A page on a site the person has since put under "Never keep this site" is not spoken of anywhere, the summary included. Private tabs are
never watched, and none ever stands for a watched page.

While the sidebar shows only the tabs of the Browser in front, the rows stay over them. With no Browser view open the worker brings the sidebar in step (`updatesSidebar.ts`, after every change to the watches); an open view
publishes the same rows from the same storage.

## The schedule

One entry of the host's schedule, `watch.updates`, set to the minute something may be due and set again at every run. It names a minute and
not a day, so an entry the host skipped (it lets go of what is over 18 hours late) comes a day later at most. The watcher's own checks run
the same decision. With nothing watched there is no entry.

## For other features

* `tell` on a watch: `summary` (default), `notice` (right away) or `quiet` (a feature tells of it in its own way, and it is in no summary).
* **An app that tells of its own watches** (`tell: "quiet"`, as Trips and Bills do) is not held by the summary, so it keeps to the same times
  itself: `browser.watch.plan.v1` answers `quietUntil` (it holds nothing private, so a background run may ask), and `notify/dnd` says whether Do Not Disturb is on. What is news then waits, and goes
  out as one notice.
* **News that is worthless in the morning**, like a new gate for a flight at six, may come at any hour, only where the person said so for
  that one thing, in words that name the hours ("Tell me at any hour in the last 4 hours before it leaves"). The app raises it as a
  `notify/activity` with priority `urgent`, the one kind of notice that Do Not Disturb lets through. Off until they choose it.
* A log of a watched page that cannot be written ([page-watch.md](page-watch.md#a-log)) is not in the summary. It has one notice of its own,
  after quiet hours and Do Not Disturb.
* Pages that cannot be checked are not in the summary. "Say clearly when a watched page can't be checked" owns what is said of them.

**Tell me** on a page that says "sold out" waits for one moment, so it is told right away; the
same press on any other page goes in the summary. The one
notice about pages that cannot be checked goes out for them too, after quiet hours.
