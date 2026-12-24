# Use what's on a page

A page says when the workshop is, what goes into the tart, or how to reach the baker. **Use what's on this page…** lists those things in plain words, each with one button that hands it, already filled in, to the app that keeps such things. That app shows its own form, and saves only when the person does.

Labs switch: **Use what's on a page** (Browser setting `labsPageOffers`, off by default). It works on the device, with no model.

## Ways in

The Browser's "…" menu, a page's right-click menu (under More…) and the command bar. The panel is `ui/PageOffersDialog.tsx`. Nothing is read until it opens. With the switch off, the command bar's entry says where to turn it on; nothing else is there.

## What it finds, and where it goes

| On the page | Button | Sent as |
|---|---|---|
| An event | Add to schedule | `create.event` |
| A recipe | Save as a dish | `share.text`, with the headings Cookbook reads |
| A person or business | Add to People | `share.text`, one fact on a line, as People reads a signature |
| A business with an address, a place, an address | Add to a trip | `share.text`, with "Venue:", "Address:" and "Phone:" as Trips reads them |
| A table | Save to Notes | Notes' own "Save to Notes" sheet |

Every row can also be copied. The page's main picture is left out: there is no safe way yet to hand a picture to an app the person picks.

- *The person picks who gets it.* Everything goes through the intents of CONTRACT § 3.8 and Mini's chooser. Many apps take text, so for text the chooser is always shown: an app chosen once with "Always use this for text" must not get a recipe without a word.
- *A row has its button only when an app here takes it.* Mini tells an app which others are installed and their versions, not which intents they handle, so `KEEPERS` in `pageOffers.ts` names the keeper of each kind and the first version that takes it. **Schedule takes no `create.event` yet**: it is written there as 0.19.0. If the version that takes it is another one, change that line. Until then an event has Copy, and so has any row once Mini answers that nothing takes it.
- *The way back.* `back` holds the page's address and, when the page shows the thing's name, that name, so the receiver can open the page at it.

## Where it comes from

`core/pageOffersScript.ts` runs once in the page and only reads. Best first:

1. schema.org as JSON-LD (in an `@graph`, a list, or under `mainEntity`, `subEvent` and the like) and as microdata.
2. What the page plainly shows: `<time datetime>` beside the main heading, mail and phone links with the heading of their part of the page, and `<address>`.
3. Tables, with the script "Get a table from this page" already has.

`core/pageOffers.ts` checks the answer and builds the rows and what is sent. It is pure.

- **What the page shows wins.** When the time beside the heading is plainly another one than the hidden data says, the shown one is used and the row says so. The same holds for a mail address, a phone number and an address.
- **Nothing is guessed.** "Next Saturday" and 28/3 are not read. A missing date, time or name stays empty and the receiving app asks. Midnight to midnight is read as a day.
- **Times.** With a zone, a moment (unix ms). Without one, or a day alone, the local time as the page writes it.
- **Left out on purpose:** authors of articles, the company behind a site when the page does not show it, links in menus, and what stands at the foot of a page that has something of its own.
- A page of events lists at most 20, the next one first. What is over is folded. Past 8 rows there is a field to find one. A cancelled event says so and can only be copied.

## What it can never do

- Hand on anything from a private tab: there the panel only copies, and says so. Read an agent's tab, where it is not offered.
- Send more than the one thing pressed, or anything before the press. Send an address with a session or sign-in in it (`sourceUrl`).
- Be asked by an agent or another app: its one action opens the panel for a person and answers `ok`.
- Draw or send a page's markup. Tags are taken out, entities become letters, invisible characters go, and all of it is only ever text.
- Take long: 1.5 seconds in the page, 30 blocks of data of at most 1 MB each, and an answer of at most 240,000 characters.

## Not checked

Real sites, and the engines of a Mac or Windows. The words that say a heading is no name ("Contact us") are a short list in a few European languages; elsewhere a contact may arrive with such a heading as its name, to be corrected in the form.
