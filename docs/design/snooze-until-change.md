# Snooze a page until it changes

A person puts a page away and wants it back when something on it changes, not at a time they have to guess. It comes back loaded, and
says what changed while it was away.

This page says what was decided and where it is. The page watcher that reads the pages is [page-watch.md](page-watch.md).

## What the person meets

* **Choosing.** "When it changes" is one row in the snooze menu, beside Tonight and Tomorrow. One press is enough: the page has a month at
  most, and the notice says so ("snoozed until it changes, or Jan 23 9:00 AM at the latest"), with Undo. The picker has the same choice with
  a day of the person's own, or none. The row is there only for pages Mini may look at by itself.
* **Coming back.** One notice, with the page's own words ("Hall changed: “Buy tickets”"), also as a system notification. In quiet
  hours and while Do Not Disturb is on the page comes back without a word, and the notice waits for their end; a page opened or closed by
  then gets none. Over the page, one
  line says why it is back. **Show** marks the first change in the page, **Next** goes on. What went from the page is said in the line.
* **The latest day.** When nothing changed until then, the page is back and says that Mini saw no change.
* **The place on the page.** Every snoozed page opens where it was left, found by the passage that stood there. When that passage is gone, it
  opens at the top.

## One snooze, two ends

A tab that waits for a change is a snoozed tab like any other: `snoozedUntil` is the latest day, and `snoozeChange {since, latest}` says that
it may be back sooner. With no latest day, `snoozedUntil` is a year on and is not shown as a time. So lists, widgets, the sidebar and
closing many tabs treat it as they treat every snoozed tab, and no page is away for good.

A page that also repeats goes on repeating once it is back and closed.

## What counts as a change

`core/snoozeChange.ts`, pure. The watcher's reading is compared with the page **as it was when it was put away**, not with the look before.

1. Times, dates, counters and paragraphs that moved do not count (the filter of Look again). One short line in place of another does: "Sold
   out" is now "Buy tickets".
2. **Two looks in a row have to agree.** The second look at a new page, and the look that confirms a change, come a minute later and not an
   hour.
3. A place that says something else at each look moves by itself: a "related stories" block, a rotating quote. It is left out from then on, and
   the rest of the page still counts.
4. When more than half of the page moves by itself, there is nothing to wait for, and Mini says so within minutes.

## When Mini cannot tell

| | No latest day | With a latest day |
| --- | --- | --- |
| It needs a sign-in, or its site lets nobody look | Back, and the line says why | Stays away until its day; a notice says why |
| It is different at every look | Back, and the line says why | The same |
| There is no page at the address any more, or it leads to another page | Back: that is a change | Back |
| The site does not answer | Mini goes on trying; back after three days | Mini goes on trying until the day |
| The computer is offline | Mini goes on trying | The same |

A page Mini could never read is said at once, while the person is still there.

## Who does what

* **The worker**, once a minute with the wake-up of every snoozed tab (`browser.snooze.wake.v1`): `snoozeWatch.ts` keeps one watch for each tab
  that waits (`tell: "off"`: no notice, no event, in no list), judges each new look, and brings back all that changed in one write with one
  notice. A watch whose tab was opened, closed or snoozed anew goes, with what was kept of its page. It works with no Browser view open.
* **The page watcher** reads the pages, about once an hour each, within [what background pages may cost](../../apps/browser/src/core/backgroundLimits.ts).
* **An open Browser view** loads pages ahead (`loadAhead.ts`): a timed one a minute before its time, one that changed as soon as it is back.
  One at a time, silent, and three at most that nobody has looked at yet; the rest load when they are opened. `loadAhead(tabs)` is there for
  other things that open pages at a chosen time.

## A page that is also watched

The watch may be of the whole page, of one part or table of it, of a price, of stock, or for an answer.

* **One look for both.** Whoever loads the page, the watch and the snooze that are due go by that look (`shareLook` in `watch/worker.ts`). Each
  reads it in its own way (`fromLook` in `watch/load.ts`); a page that a script draws is opened once, with all that its watches need of it.
  A part further down such a page, a table a script draws and a site's new posts still take a look of their own.
* **One notice.** When the page is back, the watches of that page take the same look too (`catchUp`), and the notice that it is back counts
  as theirs, also for the daily summary (`tellBack` in `watch/updates.ts`). When the watch was first, or the person looked at its news, the
  page comes back without a notice.
* **What the person waits for is said.** A watch that asks for something of its own speaks in that notice: "Lamp costs ₹999 now. You asked for
  ₹1,000 or less." and not "Lamp changed". With several pages back at once two of these are said, and the other pages are named after them.
  What finds no room is told by the watch's own rules, and a page whose watch tells right away is then left out of this notice.
* **Only the same change.** A watch's news counts for the page that is back when it was found by the same look or later, or has the same
  words (`saidIn` in `core/snoozeChange.ts`). What it told of before, a count that the snooze leaves out for one, does not keep a later change quiet.
* An answer that is wanted every time keeps to its times and has no part in this.
* A watch that has to look for itself and cannot, because another page is open, holds the page back for five minutes at most.
* A page that is gone is said once: not again as a page that cannot be checked.

A page that is snoozed **to a time** has no look of its own. Its watches go on while it is away and tell by their own rules, in the summary or
right away, and it is back at its time.

## Not done, and known

* The page is read as a visitor who is not signed in sees it. The picker says so.
* A change right where a block moves by itself can be taken for that block, so it is missed there.
* With no Browser view open, a page that is back loads when it is opened. What changed is there all the same.
* A page that was already out of date in its tab when it was put away: what changed before that moment is not found.
