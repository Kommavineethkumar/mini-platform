# Fill in your details

People type their name, address, phone and email into forms every week. With this on they keep those once, as one set or a few ("Home", "Work"), and fill in a form with one press, after seeing exactly what goes where.

Labs switch: **Fill in your details** (the Browser's setting `labsDetails`, off by default). It works in the desktop app, on https pages and on pages this computer serves itself.

## What a person gets

| Where | What |
|---|---|
| Beside the address | "Fill in your details", while a field that asks for one has focus. One offer at a time: a saved login goes first. |
| Behind it | A line for each field with its exact value and a tick. With several sets, the choice between them. "For the delivery address" where the form has two. |
| After the press | "Filled in 9 fields.", with Undo filling, and what the page didn't take by name |
| The Browser menu | "Fill in your details…" on any page, a private tab too; "Your details…" where there is no page to fill |

A line is unticked when the person typed something there already. Fields that are not in sight until they scroll stand under "Further down the page". "Not now" ends the offer on that page. Before there are any details it ends it everywhere; the menu still has it.

The details are added in one short form: name, email, phone, country, address. The rest is under More details. If the person has typed into the page's form already, "Start from what I typed here" begins with that, for them to check and save. That is the only time Mini reads what is in a field, and only after the press.

Mini doesn't offer to keep an address after a form was sent. To do that it would have to read what was typed before the person said yes.

## Where the details are kept

In one key of the Browser's own storage (`browser.details`), in the workspace they were made in. Mini seals every value there on this device (XChaCha20-Poly1305 with the profile's key, [data-protection.md](data-protection.md)), and only the Browser can ask for it. A backup the person makes holds them, as it holds all app data.

Vault was the other choice, with a new kind of item. It would have been the weaker one here. The person has to see each value before the press, so the Browser would need a new way to read values out of Vault, and Vault has none today: it fills a page or says a login's name, and never hands an app a password. Vault also asks before each use, which is right for a password and two extra questions for a street name. In the Browser's own storage nothing new can be read by anyone. The cost is that a Vault passphrase, if the person set one, does not cover their details; Mini's own lock does.

The Browser reads them when the list or the details open, and lets go of them when that closes. In between it remembers only whether there are any.

Turning the switch off keeps the details and says so once, with a button to delete them.

## Knowing the fields

`core/detailsFields.ts` turns a field's marks into one of 25 kinds, "never", or nothing.

1. Any hint of a password, a card, an account, a birth date, a sex or gender, a nationality, or an ID or tax number, in the mark, the label, the name or the hint: never. This goes first, so a page can't get past it by marking a card field as a name.
2. The page's `autocomplete` mark.
3. A numbered address line in the field's own name.
4. The label, then the name and id, then the hint, in English, German, French, Spanish, Italian, Portuguese, Dutch, Polish, Turkish, Russian, Japanese, Chinese and Korean, with the common words in Swedish, Danish and Norwegian.

Then `core/pageDetails.ts` writes one set into the form: street and house number apart, a phone behind its country code or in three boxes, a Japanese postcode in two, "Nom" beside "Prénom" as the family name, a region by its code or its name. A value that doesn't fit a field is left out, not cut. Delivery and billing are told apart by the page's marks, the field's name or the caption above it, else by a second name or address beginning. One press fills one of them.

## How it works

1. With the switch on, the Browser asks the page in front every 0.7 seconds how the field with focus is marked. The answer never holds what is typed, and nothing stays in the page.
2. The press on the offer looks at the form once (`core/detailsPage.page.js`): up to 120 fields, their marks, whether something is in them, a list's choices.
3. The Browser checks the answer, plans, and draws the list. Page words are drawn as text, and only a list's own choice is ever shown.
4. The second press sends the ticked values, by field. The script looks again whether each field can be seen, sets it with the browser's own setter, and sends `input` and `change`, so React, Vue and the like notice. The country goes first.
5. A moment later it checks. What the page put back or drew anew is put in once more. A state list that comes only after the country is filled when it is there, for up to two seconds. Whatever still isn't there is named.
6. What stood in the fields before stays in the page's own script for a minute, for Undo. A field the person has changed since is left as it is.

The tab, its page and its load are compared after every answer. If any changed, the answer is dropped.

## Fields nobody can see

A page can hide fields to collect more than it shows. A field is neither listed nor filled when it, or something it is in, is not drawn, see-through, cut to nothing, clipped away, under 12 by 8 pixels, off the side or the top of the page, marked as hidden from screen readers, unusable, or covered by something solid that would not scroll away. This is checked at the look and again at the press.

A field further down a long form can be reached by scrolling, so it counts, and the list says it is further down. A page's scripts could lie about what is seen. That is why the list, in Mini's own words, is the last word: only a line that was shown and ticked is sent.

## What it can never do

- Keep or fill a birth date, a card, bank, ID or tax number, a password, a sex or a gender. There is no field for them in a set, and a stored set with one loses it when read.
- Send a form, press anything or move focus.
- Fill a frame from another site. Only the page itself is asked.
- Run on an Agent's tab, on plain http, in a form that sends to plain http, or on an address Mini warns about, also after Open anyway.
- Look at a private tab by itself. There it runs only from the menu, and keeps nothing from the page.
- Hand the details to an agent, another app, a widget or a model. No action was added or changed, and a test holds the key to one file.

Once a page has the details, they are in the page. An Agent the person has let use that tab can read them there, as it could if they had been typed.

## Not covered

- Lists drawn by the page itself instead of a real `<select>` are not filled.
- Colour tricks, like white words on a white field, are not seen as hiding. The list still names the field.
- Regions have a table for the US, Canada, Australia, India, Germany, Brazil and Japan. Elsewhere the region must be written the way the site's list writes it.
- Tried in a running Mini on Linux (WebKitGTK) with the pages in `apps/browser/test-pages/details`. Not yet on a Mac or Windows, in the Chromium engine, or on real shops.
