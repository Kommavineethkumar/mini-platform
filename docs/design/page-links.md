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

## Which things answer

| App | What is counted | Kept from |
|---|---|---|
| Notes | the person's notes; in a team workspace or project also the team's | the copy of the team's notes on this device, without opening their room |
| Board, Schedule, Canvas, Cookbook, Recipes | tasks, events, boards, recipes | what each app reads for its own list |
| Agent | the person's chats: an address they typed, a page they attached, a page a run read | the chats themselves |
| Reader | PDFs downloaded from the web, by the address they came from | the Reader's record of where a PDF is from |

**The Agent** keeps no list of the pages in a chat, and a worker keeps nothing between calls, so it reads the chats: at most 150, for
at most 2.5 seconds. Chats that hold an address, by the index Mini keeps for search, come first, and the newest first among them. Left
out: archived and deleted chats, a bot's, mail and task chats, a chat filed under another project than the one in front, and a whole
chat when any run in it used a private tab, ran Incognito, is walled in a Room or can no longer be checked (`shareRefusal`, the rule
for `@chat`). A page a run only found in a search or saw as a link is not counted (`apps/agent/src/core/page-links.ts`).

**Not here, and why.** The Portal's documents: finding the link entries takes 6 to 40 requests to the portal for one answer, and the
app keeps none of them on this device. It needs one read at the portal that answers all link entries at once. The Terminal: a
session keeps no address, an address in a saved command can carry a key, and no link opens a saved command. A session saved as a
note is in Notes and counts there.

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

## A link goes to the page you already have open

You press a link in a note, a task, an event, a chat or a terminal, and it opens in Mini's Browser. If that page is open already, the
Browser shows that tab instead of opening one more. A link that goes to the computer's own browser still goes there: a plain link in a
note does, unless **Related tabs** is on and the note is pinned. One line says **This page was already open**, with **Open another copy**.

Labs switch: **A link goes to the page you already have open** (Browser setting `labsSameTab`, off by default). Off, a link opens as before.

**Which tab.** The same page is `samePage` above. Only tabs in the profile the link would open in count. A private, agent or snoozed tab, a
preview, or a tab being closed never does. A sleeping tab counts and wakes. Among several, first a tab at the link's own address, then the
one the same thing opened before, then the one used last (`openPageOf` in `apps/browser/src/core/sameTab.ts`). If another pane shows the
tab, that pane comes forward and keeps it.

**When the link points somewhere else on the page.** The person may have typed something there, or be watching something, so a page is
never loaded over the one that is open:

| The link differs in | The Browser |
|---|---|
| nothing that matters ("www.", tracking parameters), or it names no section | shows the tab where it is |
| its `#section` only | shows the tab and goes to the section, if that is safe |
| a query, a sub page such as `/files`, a short link | shows the tab as it is |

When the tab is not where the link points, the line says **This page was already open, at another address**, with **Open the link itself**,
which opens a tab of its own. That is said even when the tab was already in front, or the press would seem to do nothing.

Going to a section keeps the page, but some sites read `#` as "show something else" and throw away a half-written form. So the Browser
first asks the page if its form fields are as they loaded. It is the same question it asks before it puts a tab to sleep (`formIsClean` in
`pages.ts`). A changed field, no answer within 0.8 seconds, or a page that plays sound means "do not move". A tab that was asleep
is not asked, because its page is made new. A video that plays without sound is not noticed, but a section does not stop it.

**What stays as it was.** Previews (`peek`), `fresh`, a single element (`popElement`), a live card, the Browser's own links ("Open beside",
its history) and a tab named by its id. The tab keeps its history and does not say it was opened from the thing you pressed. No app is
told whether a page was open.
