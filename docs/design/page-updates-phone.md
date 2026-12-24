# Page updates on your phone

What changed on the pages a person has Mini watch, on the phone they paired: the list, a way to open a page there, and one "seen" for all
of Mini. It builds on [page-updates.md](page-updates.md) and on what the paired phone already has.

## What a paired phone can do today

A paired phone has no app of Mini's. It has Remote's page open in its own browser (`apps/remote`), reached on the same network over plain
http, or through a portal over https. It stays paired for a set time, 4 hours unless the person picked another.

| Question | Answer today |
| --- | --- |
| Show a list | Yes. The computer publishes a small state and the phone draws it |
| Say something back | Yes, a phone paired with full access. One that may only read cannot |
| Hear of something while the page is open and in front | Yes, within a second or two |
| Hear of something while the phone is locked, or shows another page | **No.** The page lets go of its connection when it is hidden, so that a phone in a pocket costs nothing |
| Show a notice on its lock screen | **No.** See below |

So this is a list for when the phone is in the hand. It does not say "we will tell you on your phone", and the words in Mini do not either.

## What a person meets

* **Page updates** on Remote's first tab, only while something is new: the page's name, one line of what is new, the site and when. Three rows,
  then "Show more".
* **A press opens the page on the phone**, at the new words in browsers that can scroll to them. The page opens as a visitor sees it.
* **Having opened it is having seen it.** The check mark says so without opening, with Undo. Either way it is quiet on the computer and on
  every other paired phone, and what is seen on the computer leaves the phone.
* **An address that could let somebody in** (a sign-in page, a key or a code in it) stays on the computer. That row says "opens on your
  computer" and does so.
* **On your paired phone**, a switch under "When Mini tells you" on Page updates, and in the Browser's settings. On from the start: a phone
  with full access already shows the names of open pages.

## Rules

1. **Less than the computer shows.** One line for a page, never what it said before nor what the person asked Mini to look for. At most 20
   pages, and a number for the rest. The Browser decides what leaves (`apps/browser/src/watch/phone.ts`).
2. **Never a page watched with the person's sign-in** ([watch-signed-in.md](watch-signed-in.md)). Those stay in the tab they are read in; the
   phone's list is of the pages Mini looks at as a visitor.
3. **Asked for only when somebody can read it.** With no phone paired at full or read-only access, the shell does not even ask the Browser.
4. **Locked means nothing.** While Mini is locked the phone hears that something is new and no more.
5. **"Seen" is the watcher's one time per page.** It counts up to the news that was in front of the person: a page that changed again stays
   new. The phone's own clock is never trusted for it.
6. **Quiet means quiet.** While the page is in front, one the person marked "Tell me right away" is named once at the foot of the screen, with
   a short buzz at most every ten minutes. Nothing of that in the Browser's quiet hours or in Do Not Disturb, nor for what waits for the
   daily summary. Then it is only in the list. The computer's own notices are as before.
7. **The workspace in front**, as everything on the phone.

## When things go wrong

| | |
| --- | --- |
| No connection | The last list stays and a page still opens. "Seen" waits on the phone and goes when the link is back, also when the phone's page was closed meanwhile. It is kept as an id and a time, never a page's words, for four days at most |
| The computer does not answer | "Seen" is said again every 15 seconds, until the computer's own list is without the page |
| Two phones | Both show the same list. Seen on one goes from the other within a second or two. Both saying it is the same as one |
| Read-only access | The list, and pages open. No check marks, since that phone may not say anything back |
| Approvals only, or some apps only | Never gets it (`restrict_snapshot`, as every item of the shell's own) |
| Not paired any more | The page goes back to asking for a code. Nothing of the list was stored on the phone |

## The lock screen

Nothing goes there. That is a property of the way a phone is paired, not a promise of care, so it is written down for whoever changes it:

* **If notices ever reach a phone that is locked**, they say "Mini has something new" and nothing else: no page's name, no site, no count.
  More only where the person chose it for that phone, in words that name what will show, as Show details does on the computer.
* Quiet hours and Do Not Disturb hold them back on the computer, before anything is sent, so that a phone's own settings are never what
  privacy or a night's sleep hangs on.
* The tab's name is "Remote" whatever is new, since phones show it in their list of open pages.

### What it would take, and why it is not here

| Way | What Mini would need |
| --- | --- |
| Web Push to the phone's browser | Remote's page on https (a phone paired on the same network is on http, where browsers have neither service workers nor notifications), a service worker, a key pair, and **a push service run by the phone's browser maker**, which sees when a notice is sent and to which phone. On an iPhone the person also adds the page to the Home Screen first |
| An app of Mini's own | An app in the stores, with **Apple's and Google's developer accounts** and their push services, and a server that holds the keys |
| A message (e-mail, SMS, a chat app) | **An account with a service that sends it**, and the page's name in somebody else's hands |

Each needs a service or an account Mini does not have, and the first two need pairing to last longer than 4 hours to be worth anything. That
is a decision for the person who owns Mini, so nothing of it is started here.

## The wire

No new endpoint, capability or scope, as Remote's other cards. Model and every check: `apps/remote/src/pageupdates.ts`; the computer:
`ui/shell/src/state/phoneUpdates.ts`; the phone: `apps/remote/src/ui/PageUpdates.tsx`.

* **To the phone:** the status item `core.pageupdates`, `updates: {v: 1, place, items, more, quietUntil?, locked?, last}`. An item is
  `{id, title, what, site, at, rightAway?, link?}`: `id` is the watch's, `place` a mark for the workspace that does not name it.
* **From the phone:** `focus_app {appId: "core", viewId: "pageupdates", openIfClosed: false, params}`, counted only with the host's
  `via: "paired"`. `{updates: 1, kind: "look"}`, `{…, kind: "seen", place, marks: [{id, upTo}]}` and `{…, kind: "open", place, id, cmd}`.
* **Read again** when the Browser's rows in the sidebar change, when a phone looks, and every minute while one is paired.
* It is as private as the rest of Remote: plain http on the same network, or readable by the portal it goes through while paired.
