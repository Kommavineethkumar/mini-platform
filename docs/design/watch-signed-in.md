# Watching a page you are signed in to

Status: written 2026-12-24. The page watcher ([page-watch.md](page-watch.md)) reads pages as a visitor, so an order, a booking or an
application behind a sign-in cannot be watched by it. This is the other way: Mini reads the page in the person's own open tab, after a yes
for that site.

Code: `apps/browser/src/watch/core/signed.ts` (what is allowed and what a reading comes to, pure), `signedWatch.ts` (the list and the
presses), `signedWatchRun.ts` (reading the tab, loaded only while something is watched), `ui/SignedWatch.tsx` (the form and the rows).

## What a person sees

1. **Watch this page** on a page that asks for a sign-in no longer ends there. It says that Mini checks pages without the person's
   sign-in, and offers **Use my sign-in**. The same is under More options, for a page that shows a visitor something else.
2. A form with what to look for, one tick (**Refresh the tab every hour**, off), what Mini will do there in three lines, and one button:
   **Allow and watch**. That press is the yes for the site. A second page of the same site does not ask again.
3. The page is in **Watched pages**, under "With your sign-in". A row says how it goes. When the page's tab is closed,
   asleep or snoozed it says "Not being checked: its tab is closed", beside news too, and its button is Open page.
4. **Taking the yes back** is one press on that row: Stop watching. The yes goes with the last page of the site, and so does everything
   kept. There is no list of old permissions to clean up.

## Which way of reading

| Way | Why, or why not |
| --- | --- |
| A page opened out of sight in the person's own session, on a schedule | **No.** Opening a page runs its scripts as the person, and the host cannot stop those from sending anything (`setBlocked` leaves a page's own site alone). It would go on for weeks with nobody looking, keep a session alive that the site means to end, and could mark messages as read or use up a one-time page. Nothing on the screen would show it |
| A request from Mini with the person's cookies | **No.** Mini would have to hold the cookies outside the browser engine |
| Reading the tab the person has open | **Yes.** No request, no script of the page's that was not running already, and the tab is there to see and to close |
| Refreshing that tab | **Only when ticked**, and off to begin with. It is what the person does with the Reload button, with the limits below |

So Mini cannot tell of a change while the page is not open. The form and the row say so. That is the price of the rest of this page.

**The refresh.** At most once an hour, so a site that signs people out after a quarter of an hour without use still does. Only for 24
hours after the person last had the page in front of them, so Mini never keeps anybody signed in for longer than that. Only a tab behind others, that plays
nothing, with nothing typed in it (the page is asked right before; if something is typed, Mini tries again a minute later), and with background work not paused and the battery not being saved. It asks for the address anew (a
GET), so a form that was sent is never sent again. Not for an address that may do something when it is opened (cancel, confirm, sign out),
nor for one with a `#` in it, which engines do not load again. A page can still do on a refresh what it does on any visit; the form says
that the page opens again as the person.

## What is never done

* **Mini never acts there.** It asks the tab for its text (`READ_SCRIPT`, which writes nothing) and, when ticked, loads the same address
  again. It presses nothing, types nothing, signs in nowhere, and does not follow links.
* **Nothing goes to an AI service.** Only words in quotes and "anything new" can be looked for, and both are compared on the computer. A
  sentence that needs a reader is refused with those two in its place, and so are prices and stock.
* **Not in private tabs, nor in an agent's.** A watch belongs to the profile of its tab.
* **Never shared.** "Watch with the team" looks as a visitor and knows nothing of these.
* **Not where the organisation blocks the site,** asked again at every look.
* **Not for mail, sign-in, bank, payment, insurance and health pages,** nor for sites on the person's own "Never keep this site" list. The list is the
  one Look again uses, with more words for a site's name and more parts of an address (billing, payments, statements, medical records). No list
  knows every bank or clinic, so the form also says that this is not for banking or health.

## Apart from every other watch

These watches are not in the watcher's list. They have a key of their own in `storage.kv`, no action reads or changes them, and the worker
does not know them. So an agent, another app, a recipe, a log in Tables, the daily summary, the Dashboard and the team cannot get at them, and
neither can what is built on `readWatches` next year. A flag on the ordinary watch would have needed every reader to remember it.

## What is kept

| Kept, on this device | Until |
| --- | --- |
| The address, the tab's name, the person's own words, the site and the day of the yes | The watch is stopped |
| When it was last read, whether the words were there, whether something is new | The same |
| For "anything new" and "is gone": a mark for each line, to compare with | The same. Also gone 30 days after the last reading, when it is finished, and when the site may no longer be read |

A mark is 32 bits of the line, mixed with a secret number of that watch. The line cannot be read from it, though somebody with the
storage could test a guess. **None of the page's words are kept**, and none stand in a notice: it names the site and the person's own words
("shop.example says “Shipped” now"), and opens the page. That is also why it cannot say what changed.

A watch ends after 90 days, and at most 20 are kept.

## When the session ends

A tab that shows a password box and little else, that was led to a sign-in address by a refresh, or that lost most of itself and shows "Sign in", is signed
out. That is never a change. Refreshing stops, the row says "You are signed out there", and Mini goes on after the person has signed in and has the page
open again. Mini does not sign in, offers no saved password and sends no notice about it: signing out can be what the person wanted.

Most of a page suddenly gone is looked at a second time before it counts.

## Telling

Right away, or when quiet hours or Do Not Disturb end ([page-updates.md](page-updates.md)). What the page
said when the person came to the tab, or loaded it, is taken as seen. What comes after that is told even with the tab in front, since they may
have left the computer. "Anything new" is told once, and again only after they looked. More than two pages at once are one notice. **Open**
goes to the tab that has the page, in the profile it was watched in. The new tab page lists it too. Nothing is told while no Browser view
is open, since no tab is either.

## Tried

`tools/e2e/watch-signed-in.e2e.mjs` signs in at a made-up shop in the real host with Chromium and goes through all of it: the yes, that a
reading makes no request, the notice, one GET an hour later, and what happens when the site signs the person out. The yes, the notice and
the way back to the tab were also tried by hand in Mini's own window on Linux (WebKitGTK). Not tried: the hourly refresh in the built-in
engine, macOS and Windows, real sites, and two Browser views at once.

## Not done

* One part of a page, prices and the daily summary for these pages.
* A tab that is in front of the Browser while the person is in another app is read but not refreshed.
* Tabs put to sleep to free memory are not read until they are opened. The ten used last stay awake, unless memory runs short.
