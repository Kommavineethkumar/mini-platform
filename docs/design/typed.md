# Keep what you type

A long reply, a review or an application is lost when a page reloads, a session ends, a tab closes or Mini quits. With this on, what a person types into larger text boxes is kept on this device, and offered back when they return to that page.

Labs switch: **Keep what you type** (the Browser's setting `labsTyped`, off by default). It works in the desktop app, on ordinary web pages.

## What a person gets

| Where | What |
|---|---|
| Beside the address | "Bring back what you typed", when words typed on this page are not in their box any more. One offer at a time: a saved login and Fill in your details go first. |
| Behind it | The words, the box they were in and when, with Put it back, Copy, Delete and Not now. A form with several boxes has a line for each, and Put all back. |
| The Browser menu | "Things you typed…": everything kept, newest first, with search, Copy, Open the page, Delete and Delete all |
| Site information | "Keep what you type here". Off deletes what was kept from the site |

Nothing is ever filled by itself. If the box is not on the page, the offer says so after a few looks and Copy still works. "Not now" puts those words aside for good; the list still has them.

"Things you typed" is a row in the menu and not part of Closed tabs: words outlive a tab, and most of them were typed in tabs that never closed.

## What is kept

A text area, a rich text editor or a one-line text field, once the person has typed about 30 characters in it. The whole box is kept then, as plain words: up to 50,000 characters for a box, 25 boxes for a site, 150 in all.

What counts is only what the browser itself vouches for as the person's (`isTrusted`). A script that fills a box, a template the page puts there or Fill in your details add nothing to the 30.

| What happened | How long |
|---|---|
| Nothing yet, or the page lost it | 14 days |
| The form was sent and the page moved on | One hour. Offered on that page in that hour, in case it failed, and the panel says until when |
| The page emptied the box itself, right after the person pressed its button or Enter | One hour, in the list only |
| The person took it out themselves | One hour, in the list only |
| The box went away with a press on a button, as a closed or sent pop-up does | 14 days, in the list only |

Words that the page itself shows by now, as a posted comment does, are not offered. To see that, the Browser sends a number made of the first 32 letters, never the words.

Everything goes with Clear history (here and in Settings, by the same time range), Clear browsing data with Site data, Forget this site, clearing a project profile, and the switch itself. The host deletes after 14 days too, also when no Browser is open (`retention` in the manifest).

## Never kept

- Passwords, cards, codes, bank, ID and tax numbers, birth dates: the words of `core/detailsFields.ts`, in its languages. Recovery phrases, private keys and API keys besides.
- Any box in a form that also has a password, a card, a bank account, a one-time code or a payment company's frame. Where there is no form, the page's other loose fields count as one.
- Anything on an address with a step named for a sign-in, a checkout or a payment.
- Searches, numbers, emails, phones and user names.
- Anything in a private tab, an Agent's tab, or a frame inside a page.

When a form turns into one of these while it is being filled, what was kept of it is deleted.

## How it works

1. With the switch on, `core/typedPage.page.js` listens in the page in front. Every 0.7 seconds the Browser asks what is new; also as another page starts to load and when another tab comes to the front.
2. The script first says how a box is marked, without its words. `core/typed.ts` decides. Only for a yes do the words leave the page.
3. They go into one key for each box in the Browser's own storage (`browser.typed.…`), in the workspace, at most one write in 1.5 seconds. Mini seals every value there on this device ([data-protection.md](data-protection.md)). In memory stays only which page and box each belongs to; the words are read when the person opens the offer or the list.
4. On a page with kept words the Browser asks which boxes there are and how full. A box is known by its name, id, label and hint, then by its place. Names made up anew by the page are not used.
5. Put it back sets a text area with the browser's own setter and sends `input` and `change`. An editor gets a paste of plain words first, which editors that hold their own copy understand, then typed lines. A moment later the Browser looks whether the page kept them, and says so if not. Words that are in the box already stay: the kept ones go after them, or only the part that is missing where the box holds their beginning.

The tab, its page and this very document are compared after every answer. Going back to a page the engine kept as it was goes on with the same boxes.

## What it can never do

- Send a form, press anything, or write into a box without a press.
- Give the words to an agent, another app, a widget or a model. No action was added or changed, and a test holds the key to one file. Once words are back in the page they are in the page, and an Agent let into that tab can read them there.
- Leave anything in the page or in the site's own storage.

## Not covered

- After Put it back in the built-in engine the person clicks into the box before typing on: Mini has no way to hand the keyboard to a page.
- The last second of typing before a crash can be missing.
- Bold, links and pictures: words only.
- Editors that live in a frame of their own (some older ones do), and pages that draw their text themselves, as large office sites do.
- A form sent so fast that the page is gone before the Browser hears of it counts as not sent: it stays 14 days, and is offered on that page.
- A site that names a password field nothing like one is caught only by its type.
- Tried in a running Mini on Linux (WebKitGTK) with the pages in `apps/browser/test-pages/typed`: reload, restart, a time-out, a sent form, an editor that redraws itself and a plain one. Not yet on a Mac or Windows, in the Chromium engine, or on real sites.
