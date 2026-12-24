# Add from a page

A page says when the workshop is, what goes into the tart, or how to reach the baker. **Add from this page…** takes such a thing, already filled in, to the app that keeps it: straight to its form when the page holds one, else as a list in plain words, each with one button. That app shows its own form, and saves only when the person does.

**One row, two parts.** Dates (to Schedule, `pageDates.ts`) and a booking (to Trips, `pageBooking.ts`) are for everyone. Events, people, places, recipes, bills and tables come with the Labs switch **Add from a page: events, people, recipes, bills** (Browser setting `labsPageOffers`, off by default). All of it works on the device, with no model. Until December 2026 the first two were rows of their own, "Add dates from this page…" and "Add a booking to Trips…"; the command bar still finds the row by those words, and the ids `menu:dates` and `menu:booking` still do what they did.

**Not the same as "Save what's on this page"** (`labsCollect`, `collect/`). That one keeps the page's *files*: its documents, pictures and recordings, many at once, in a folder in Files. This one takes the *things a page tells about*, one at a time, into the app where such a thing belongs. With both on, the two rows stand side by side in the "…" menu.

## Ways in

The Browser's "…" menu, a page's right-click menu (under More…) and the command bar. The panel is `ui/PageOffersDialog.tsx`. The row is there while Schedule or Trips is here, or with the Labs switch. The page is read on the press and not before, so the row cannot say yet what it holds. With nothing here to take anything, the command bar's entry says what to add or turn on.

## One thing, or a list

`pageAdd.ts` reads the page once for each kind this Mini can take, and counts what is there (`core/pageAdd.ts` `heldOn`):

- *One thing* goes straight to its form. A table does not (it has two ways to go and a row of its own), nor an event that is over or called off, nor a thing no app here takes: those are shown in the list, where they can be copied.
- *Several* open the list, with what was read already. A booking stands first, then the dates.
- *Nothing* is said in one line, with what Mini looked for.

A page says the same thing in several ways, so the days of a booking, of an event or of a bill, the day a page was written and days that are over are no "dates" beside such a thing. With two or more events the dates row stays, because Schedule takes all that are ticked in one go. A page that only has words such as "bookings" or "admission" beside its dates holds no booking; its reservation data, a flight or a stay, or words such as "your booking" and "confirmation number" say that it does. Alone on a page, each is what it was as a row of its own.

## What it finds, and where it goes

| On the page | Button | Sent as |
|---|---|---|
| Dates, all at once (no switch needed) | Choose dates | `pick.dates` |
| A booking (no switch needed) | Add to a trip | `pick.booking` |
| An event | Add to schedule | `create.event` |
| A recipe | Save as a dish | `share.text`, with the headings Cookbook reads |
| A person or business | Add to People | `share.text`, one fact on a line, as People reads a signature |
| A business with an address, a place, an address | Add to a trip | `share.text`, with "Venue:", "Address:" and "Phone:" as Trips reads them |
| A subscription, its plans, or a bill to pay | Add to Bills | `create.bill`, what `shop/core/bill.ts` makes of the page: the service, the prices that come again or the sum that is due, the next day, a trial |
| A table | Open in Tables | `open.table`, as "Get a table from this page" sends it (`openInTables.ts`) |
| A table, as a second button | Save to Notes | Notes' own "Save to Notes" sheet |
| An event, as a second button | Add to a task… | `task.link`: the event's name and the page's address; Board asks which task |

Every row but the first two can also be copied. The page's main picture is left out: there is no safe way yet to hand a picture to an app the person picks.

- *The person picks who gets it.* Everything goes through the intents of CONTRACT § 3.8. Many apps take text, so for text Mini's chooser is always shown: an app chosen once with "Always use this for text" must not get a recipe without a word. Events, tables and links for a task open at once while one app takes them. An app cannot name the app it wants, so a recipe, a person and a place cost one more press.
- *A row has its button only when an app here takes it.* Mini tells an app which others are installed and their versions, not which intents they handle (`GET /intents` is the shell's), so `KEEPERS` in `pageOffers.ts` names the keeper of each kind and the first version that takes it. Where Mini answers that nothing takes it, the row has Copy from then on.
- *What was pressed shows on its row*: "Opened in Schedule", with a check, and the button rests. It names the app that got it, which may be another than the button had in mind, and says no more: whether the person saved there is not known here. Nothing of it is kept once the panel closes.
- *The way back.* `back` holds the page's address and, when the page shows the thing's name, that name, so the receiver can open the page at it.

## Where it comes from

`core/pageOffersScript.ts` runs once in the page and only reads. Best first:

1. schema.org as JSON-LD (in an `@graph`, a list, or under `mainEntity`, `subEvent` and the like) and as microdata.
2. What the page plainly shows: `<time datetime>` beside the main heading, mail and phone links with the heading of their part of the page, and `<address>`.
3. Tables, with the script "Get a table from this page" already has.

**A bill** comes from the words and data that the price reader takes from an open tab (`shop/core/shopScript.ts`), read by `shop/core/bill.ts`:

- *Prices that come again*, each with its plan and period, from `plansOn` ([shop-prices.md](shop-prices.md)). With several, all of them go along and the person picks theirs in Bills. Prices for the first months only are left out.
- *An order*: one total beside words such as "Renews every year".
- *A bill to pay once*: the sum called due, only when the page also says by when. A late sum, a minimum and an old balance are not it. A cart, a shop's price and an instalment are no bill.
- *The next day*: beside "Next payment", "Renews", "Due date" and the like, in the page's language, and only when it is still to come. 5/1/2027 is read when the page says which country it is from, or shows rupees. Else it goes along as written, and the person chooses the day.
- *A trial*: how long one lasts ("30 days free"), or the day the person's own ends.
- *Whose page*: only a page of prices that anybody sees is marked `open`, and only for such a page does Bills offer to say when the price changes.

No line of the page is handed on, so no card, account, customer or invoice number is either. Names and addresses lose long numbers in Bills once more.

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
