# Open links together

A note about a trip holds eight links; so does a meeting's agenda. One press opens them all in the Browser as one tab group named after the note. The group offers the way back, and the same press later brings that group forward instead of making a second one.

Labs switch: **Open links together** (core setting `labs.openlinks`, off by default). While it is off, no app shows a new row and the Browser offers no way back.

## What the person sees

- **Notes:** "Open 8 links together" in the More menu of a saved note with two links or more.
- **Schedule:** "Open 3 links together" in an event with two links or more in its notes. A single link, the Join link and an event not saved yet work as before.
- **Browser:** the first page is in front and the others are asleep until visited. A short message says how many opened, with Undo; for a new group it also says that the “…” menu takes you back. "Back to Trip plan" is in the group's menu, in a tab's own menu (the plain list of tabs has no group headings), in the "…" menu (in sight before "More…") and in the command bar.
- **Again from the same note:** its group comes forward, with only the links it lacks. A page that sent you on to another address still counts as open. Tabs open elsewhere are left alone.
- **More than 20 links:** the first 20 open and the message says how many were left out.
- **The app is gone or turned off:** the way back says so in one sentence. The group stays.

## Beside other groups

- **A group shared with the team** keeps its way back for the person who has it. Teammates get the group's name and its pages' addresses and titles from the dialog that lists them, never `from`: not which app or note the links came from, nor which tab was opened for which.
- **"Have ready" in Schedule** is the person's own list of notes, files and pages for a meeting, with its own "Open all 3". The button for the links in the event's notes is one button: with the switch on it reads "Open 3 links together", with it off "Open 3 links in a new group".

## What crosses

`open.links` with `{ title, links: [{ url, title? }], back?: { view, params } }` (CONTRACT § 3.8). It is what the sending app already shows, sent on the person's press.

The Browser treats it as text from outside. `parseOpenLinks` keeps only `http(s)` addresses without a user name or password, each page once, and cuts every text. It never throws. The app to go back to is the one Mini names as the sender, never something in the data. The group keeps that app, `back`, the title and which tab was opened for which link (`apps/browser/src/core/groupFrom.ts`). Only the words "Back to Trip plan" reach Mini's sidebar, and nothing about the tabs goes back to the sender.

Nothing opens in a private tab, and private tabs and an agent's tabs are never counted, moved or offered the way back.

## How another app adds its button

1. In `main.tsx`, before the first render: `watchOpenLinks(mini)` from `@mini/kit`. This follows the switch, which no app can read for itself.
2. If the app is not in `OPEN_LINKS_APPS` (`ui/shell/src/frame/openLinksApps.ts`), add its id. Tables, Board, Canvas, Agent, Articles, Reader and Trips are there already.
3. Where the thing is shown:

```tsx
const on = openLinksLab.use();                                  // @mini/kit
const links = useMemo(() => (on ? webLinksIn(text) : []), [on, text]);  // @mini/sdk; Markdown or plain text
if (links.length >= 2) {
  // the row's words: openLinksLabel(Math.min(links.length, OPEN_LINKS_MAX))
  void openLinks(mini, { title, links, back: { view: "main", params: { rowId } } }).catch(() => mini.ui.toastError("The Browser didn't answer. Try again."));
}
```

An app that has its links as a list already can skip `webLinksIn` and pass `[{ url, title }]`.

`back` holds ids, never content, in at most 4096 bytes. Use the params the app's view already takes to open that thing, and always the same ones for the same thing: the Browser finds the group again by app, `view` and `params`. The title may change.

The Browser says what it opened and Mini says why it could not, so the app shows no message of its own except when no answer comes at all. No permission and no manifest change is needed to send.

## Where it lives

`sdk/js/src/openLinks.ts` (read, find, send), `ui/kit/src/openLinksLab.ts` and `ui/shell/src/frame/openLinksApps.ts` (the switch), `apps/browser/src/openLinksIntent.ts` and `groupBack.ts` (open, go back), `apps/notes/src/openTogether.ts` and `apps/schedule/src/openTogether.ts` (the two senders).

Seen running in `tools/e2e/labs-openlinks.e2e.mjs`.
