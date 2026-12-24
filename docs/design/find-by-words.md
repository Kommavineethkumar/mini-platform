# Find pages by what they said

People remember a phrase, not a title. With this on, History's search also looks inside the pages a person read, shows the sentence, and opens the page there.

Labs switch: **Find pages by what they said** (the Browser's own setting `labsPageWords`, off by default). It works in the desktop app, on ordinary web pages. Turning it off deletes everything it kept.

## What a person sees

| Where | What |
|---|---|
| History, under the search | "Search also finds words inside 128 pages you read. They take 1.2 MB on this device.", with **Forget all…** |
| History, while searching | The visits as before (the first eight), then **Pages that said this**: title, site, the day it was read, and the sentence with the words marked |
| Press one | The page opens in a new tab at that sentence |
| The sentence is gone, or the page is | **Mini's copy**, opened over the page: what it said, at the same place, with "This is Mini's copy of what coast.example said on Tuesday, 3 November 2026" at the top |
| A result's More menu | Show Mini's copy, Forget this page's words |
| Site information | Whether this page's words are kept, or why not, with **Forget this page** and **Never keep words from this site** |

Enter in the search opens the first visit, as always, or the first page that said it when no visit is named so.

## What finds what

- Several words, in any order, anywhere on the page. The start of a word is enough.
- Capitals, accents and full-width letters don't count: "konigstrasse" finds Königstraße.
- A simple English plural finds its singular, and back.
- Words in quotes stand in that order, whatever signs are between them. Quotes of any language work.
- Chinese, Japanese, Thai, Lao, Khmer and Burmese, which have no spaces between words, are found by any piece of two characters or more, or one.
- History's own choices (a day, a site, You) narrow the pages too.

Pages where the words stand in one sentence come first, then in one paragraph, then the ones read last.

## Which pages are kept

A page in front for ten seconds, or for four once it is scrolled. What is kept is its main text, as Reader takes it (60,000 characters at most), and its different words.

**Never:**

- a private tab or an Agent's tab
- banks, health, mail, sign-in and account pages (the lists of [Look again](mini-vision/LABS-BUILT.md)), and web apps for messages, files and plans
- a site the person signed in to, through Mini or on the page's own form. What was kept of it goes too
- a page that shows a box for a password, a one-time code or a card
- a page that may be about one person (a way to sign out, a box to write in, a count of unread mail, a work tool's address), unless it says itself that it is an article
- pages on this computer or the person's own network, search results, and addresses that hold a key
- a page whose site asks for no copies (`no-store`, `private`, `noarchive`)
- a site the person excluded. It is one list with Look again's "Never keep this site": a site left out of one is left out of both

When in doubt, a page is left out. Site information says which of these it was.

## Where it is, and how it goes

In the Browser's own storage: sealed on this device, for each workspace apart. At most 5,000 pages and 64 MB; the ones read longest ago go first.

| Then | The words go |
|---|---|
| A visit, a time or all of History is deleted in the Browser | At once |
| Delete browsing data in Settings | At once. All of history: the host deletes them in every workspace. A part of it: the Browser is told, and other workspaces catch up when their Browser next opens |
| History's own time limit, or a project's history cleared | With the visit (the host's daily sweep, and the Browser each time it comes back) |
| A page is so old that History's list let it go by itself | They stay, until the time limit or the 5,000 pages |

## How it works

1. `pageWordsLab.ts` is the small part that is always there. `pageWords.ts` loads with the switch.
2. The page in front is asked one thing first (`core/pageWords.page.js`): yes or no to what is on the list above, and whether it was scrolled. Never what it says or what is typed. Most pages that may not be kept are not even asked: their address says enough (`core/pageWordsKeep.ts`).
3. Then its text is read, the way Reader and Look again do, and kept (`core/pageWordsStore.ts`). The tab, its page, its load and the switch are checked again after every step.
4. A search loads the lists of words, not the texts, and looks through them in memory (`core/pageWords.ts`). Only the best pages' texts are then read for their sentences. 5,000 pages of 900 words take 30 to 60 ms of one processor. The words are brought in when History opens and leave memory when it closes; a search that has to wait for them says so.
5. A press opens the page through the same script that opens an answer's source at its passage (`passageOpen.ts`).

## What reads the kept words

Only the Browser's own page, to draw them on the person's screen: History, Site information and Mini's copy. No permission or action was added. The Browser's worker does not know them, so `browser.history.search.v1`, the launcher's search, the address bar's suggestions and every widget answer with titles and addresses, as before. A test holds that (`pageWords.test.ts`, "who can read them"). As with everything Mini keeps, they are in a backup or an export that the person makes.

## What it can't do yet

- **Pages signed in to before the switch was on** are not known as such. The page's own signs (a way to sign out) are what keeps them out.
- **An older copy.** One copy of a page is kept, the last one read. Opening a page for a sentence it no longer says keeps the old copy; reading the page again another time replaces it.
- **Text that comes in later.** A page is read once a visit. What a long page loads after that is not found.
- **Pages in Reader's own view, PDFs and frames of other sites** are not read.
- **Irregular plurals and other languages' endings.** "Mice" does not find "mouse". The start of a word helps.

## To try it

`tools/e2e/fixtures/pagewords/` has articles in three languages, a page that changes, a sign-in page and a mail-like page. Its README says what each should do.
