# Pages that open at a set time

Some pages are a routine: the dashboards of the morning, the timetable on Fridays. A person picks them once, says when, and finds them
loaded and waiting as one tab group when they sit down.

## What a person sees

- **Open at a set time…** in a tab group's menu. One dialog: the time (weekdays at 9:00 to start with) and the group's pages, each with a
  tick. **Set time** keeps it, and a notice says when it opens next.
- The group can be closed. At the time it is there again, loaded, with one notice: "Morning is ready: 5 pages", and **Show them**. The page
  in front stays in front, and nothing makes a sound. For a person who was away, the new tab page has it under New for you until one of
  the pages is opened.
- **Comes back by itself** in the Browser's More menu lists every set with its next time. A press opens the same dialog, now with **Skip this
  time** (a holiday, a day off), **Open now** and **Stop opening these**.
- **Open pages at a set time** in the command bar, and in More, does the same for the group in front, or for tabs outside any group.

## The rules

| When | What happens |
| --- | --- |
| The computer was asleep, or Mini was closed | The set opens as soon as Mini is back, if that is the same day or within three hours. Once, however many times were missed. Friday's pages do not open on Saturday |
| The last set is still open, unread | The same tabs, loaded again. Never a second pile |
| Three times in a row nobody looked at it | It still opens, but loads nothing and says nothing, until somebody does. So a holiday nobody told Mini about costs nothing |
| One of its pages is in front, pinned, snoozed, or in another group | It is left where it is, and no copy is opened |
| One of its pages is open by itself | It joins the group, at the time and not before |
| A tab of the set went on to another website | That tab is the person's now. The page opens in a tab beside it |
| Something is typed in one of its pages | The page is not loaded again |
| A slow page, or no network | It is let go after 30 seconds and tried once more at the time. After that it loads when it is opened |
| A page that needs a sign-in | It is the person's own page with their own sign-in. One that has run out shows the site's sign-in page |
| The clocks change, or the person travels | 9:00 is 9:00 on the clock on the wall |
| The computer's clock was ahead and is put right | The set opens again at its next time by the right clock |
| Private tabs | Cannot be in a set: a set is kept, and a private tab leaves nothing behind |

## How it works

A set is a tab group with a time. It is kept with the tabs (`TabsState.sets`) under the id of its group, and its pages under the ids of
their tabs, so the same tabs come back each time. The rules are in `apps/browser/src/core/pageSets.ts`, which is pure.

**The time is Snooze's.** The rule is `SnoozeRepeat`, the fields are the snooze picker's (`WhenFields` in the kit), and `wakeDue`, the step
that brings snoozed tabs back, runs the sets too. So one entry of the host's schedule serves both, with a Browser open or not. Five
minutes before the time the set's tabs are made and snoozed until it; at the time they come back like any snoozed tab.

**The pages are the person's own.** A [page watch](page-watch.md) reads a page in a store of its own and always closes it. That is right for
reading and no use here: a dashboard must be signed in, and must still be there. So the Browser makes each tab's ordinary page early
(`loadUnseen` in `pages.ts`), and keeps to these limits:

- one page at a time, 30 seconds each, as for every page loaded in the background (`core/backgroundLimits.ts`);
- only places the page budget has free (`freePageSlots`), so no page the person has open is put to sleep for it, and fewer when the
  computer is short of memory or busy. It asks again every 15 seconds, so a computer that just woke gets to them when it is calm;
- silent, and no visit in History, until the person opens the tab (`unseen.ts`).

With no Browser open at the time, the tabs are in the group unloaded, and load once a Browser is there.
