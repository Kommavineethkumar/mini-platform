# What links to this page

You open a page and a small count beside the address says **2 in Notes**. Press it and the two notes that link to this page are
there, each a press away.

Labs switch: **What links to this page** (Browser setting `labsPageLinks`, off by default). Off, no app is asked and nothing shows.

## What a person sees

- A chip beside the address, only when something links here: "2 in Notes", "5 in Mini" when several apps do. No count, no chip.
- Its list, **Links to this page**: the things by app, newest first, with what each is and when it changed. Eight at rest, then
  **Show all 23**. Each app shows two before any shows more. A press opens the thing in its own app.

## Finding a page by what links to it

People remember where they wrote about a page better than the page's own title. The same switch covers all of this.

- **Address field.** Type words from a thing's title ("harbor walk") and the pages it links to are offered: "Linked in Harbor walk ·
  Note". Three letters or more, every word at the start of a word in the title, at most two rows, and at most the first two pages of
  one thing. They come after the search row, so nothing above them moves and Enter does what it did. The Browser gives the page the
  title it knows from an open tab, a bookmark or a visit, else its address. A page that is already offered keeps its row, which adds
  the same words when there is room.
- **History and Bookmarks.** A row whose page is linked shows the count in faint text, and its menu has **Links to this page**. The
  search there finds pages by the title of a thing too; such a row shows that title in place of the count. Only the rows that are
  drawn are looked up.
- **You came from here.** When the tab was opened from one of the things in the list, that thing comes first and says so. A tab keeps
  the sidebar row it was opened from (`Tab.openedBy`). It is matched only when the app and the id are both the same.

Every part reads what the Browser already has in memory: no app is asked anything more, and nothing is kept. In a private tab or the
Agent's tab there are no such rows, no counts and no such search. The pure parts are in `core/pageLinks.ts` and
`core/pageLinksSuggest.ts`; the two lists share `ui/RowLinks.tsx`.

## The Browser never says which page is open

It could ask each app "what do you have about this address?". Then every app would learn every page a person visits. So it asks the
other way round: "which of your things name web pages, and which pages?". It keeps the answers in memory and compares there. A call
carries the action's name and nothing else, and a test reads every call to make sure (`apps/browser/src/pageLinks.test.ts`).

## When two addresses are the same page

`pageIdentity` in `apps/browser/src/core/pageLinks.ts`: http or https, "www." and tracking parameters make no difference. A query
counts only when both addresses have one. A fragment counts only when it is a route (`#/inbox`). A site's bare address is only
itself. A short table knows Google documents, YouTube videos, and GitHub and GitLab requests and issues. To add a site, add a row.

## How an app joins

1. Answer one read-only worker action, `<your actions' first word>.page.links.v1`, with side effect `none`.
2. Answer only the Browser acting for the person: `isPageLinksActor` in `@mini/sdk/page-links`. Everyone else gets no items.
3. Gather with `pageLinksCollector()`. Use `pagesIn(text)` for addresses in text. Name only what the person can see in your app:
   nothing from the trash. Where a thing also has a row in Mini's sidebar, give it the same id, so a tab opened from it can say so.
4. Give each thing an `open`: one of your own views, with params it already takes.

The Browser finds the action in Mini's list of actions, and reads the answer with `parsePageLinks`, which drops what it can't trust.
It opens a thing in the app it asked, never in an app the answer names. The limits are in `PAGE_LINKS_LIMITS`: 1,000 things,
40 pages for one thing, 5,000 pages in all. Past that, the most recently changed stay.

## What stays out

- **Private tabs** and **the Agent's tabs**: no look and no chip. With only private tabs open, no app is asked.
- **Agents**: an agent's run gets no answer from an app, and the Browser has no action that gives the list away.
- **Storage**: the answers are never saved, logged or sent. They go when the view closes, the switch goes off, or the account,
  workspace or project changes.

## How fresh it is

There is no timer. The Browser looks about a second and a half after it is up, then only when the person does something:

| When | Looks again if the last look is older than |
|---|---|
| The Browser comes back on screen | 30 seconds |
| Another tab comes to the front | 2 minutes |
| Back in the Browser after opening a thing from the list | always |

It asks four apps at a time and waits at most four seconds for each. If a call fails for a passing reason, that app's last answer
stays. An app that is gone or refuses is dropped. If a rule says to ask first, Mini asks once and that app is then left alone until
the Browser is opened again.
