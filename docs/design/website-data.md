# Website data

A person takes a table, a list or one value from a website, once, and from then on Mini can read it again with the page closed: for a widget, for
the top bar, for the Agent, for an app made in Builder and for any other app the person says yes to. All of them share one read.

The code: `apps/browser/src/siteData/` (what a source is, reading it, checking it, finding it again), `crates/mini-host/src/webdata.rs` (the
`web.data` capability, CONTRACT § 3.19), `sdk/js/src/webData.ts` (`mini.webData`), `apps/browser/src/websiteData.ts` with `ui/DataDialog.tsx`
and `ui/WebsiteData.tsx` (the screens). For apps: [developer/website-data.md](../../developer/website-data.md). In Builder:
[builder-app-website-data.md](builder-app-website-data.md).

## What it grew out of

The idea was looked at in Pomerado, an open source tool that turns a website into functions a program can call (MIT, read at commit `066eefd`,
Dec 2026; read, not run, and none of its code is here). There a model explores the site with a browser, writes a small Node program for it, and a
second model reviews the program. After that the program is called without a model. The good part is that split: **work out a site once, then
read it many times with no model.** Mini keeps the split and changes what is around it.

| | Pomerado (open source, as read) | Mini |
| --- | --- | --- |
| What is learned | A program (JavaScript) that a model wrote | A description, as data: which address, where the rows stand, what they looked like. Nothing in it can run |
| Working it out | A model with a browser, up to 20 minutes; needs a model account | Rules, in the time the page takes to load; no model at all. The Agent can also do it |
| Each read | Starts a browser, loads the site's front page, then the page | The lightest way that has the data: the JSON behind the page, JSON written into it, the feed, the page's text; only if none has it, the page opened out of sight |
| The same thing asked twice | Read twice | Read once: kept, and shared by everyone who asks, for as long as the source says |
| Wrong data | The output's shape is checked while building | Every read is held against what the data looked like (how many rows, which columns had values, the kinds, the currency) |
| The site changes | The function fails or answers with something else; build it again | The data is looked for anew by its own rows and headings; found, it goes on, says so and can be taken back; not found, the last good rows with the reason |
| Who may read what | Read or write is written on the function, and is not enforced when it runs | A yes for each app and each source, asked by Mini and enforced by the host; an agent never raises the question |
| How hard it asks the site | No limit of its own, robots.txt is not read | robots.txt, a least time between reads, a pause between requests, back-off, a day's limit of data |
| Changes over time | Not there | Watching: the app hears when the site says something else |
| What it is better at | Sites behind a sign-in, and doing things on a site (posting, ordering), by its program | Reads only what any visitor can see, and changes nothing on a site |

That last row is on purpose, see "Not done".

## How fast

Measured on Dec 26, 2026 on a Linux computer with four cores, on a made-up site whose every answer takes 40 ms, with a page of 22 requests and
792 kB. `node tools/perf/website-data/run.mjs --release` does it again. Middle values:

| How the same rows are read | Time | Requests |
| --- | --- | --- |
| A new browser for each read, front page first and then the page | 1.12 s (1.38 s with the browser's own start) | 44 |
| A browser that is already open, only the page | 0.26 s | 22 |
| Mini, from the page's text | 0.084 s | 1 |
| Mini, from the JSON that the page's own script asks for | 0.069 s | 1 |
| Mini, asked again while it is new enough (200 times) | 0.0007 s, at most 0.0017 s | 0 |

So a read is about 13 to 16 times as fast as with a new browser, and 3 to 4 times as fast as in an open one. The first row does the steps that Pomerado's
code does; **Pomerado itself was not run**, so this is no measurement of it. A site further away adds the same to each request, and so more to the rows
with more requests. A page that only a browser can draw is opened out of sight, and then takes as long as in an open browser, and a moment more for its
text to hold still.

Each ask starts the small worker afresh. Two thirds of a read went to that at first, on lists of words for shops and times in every language that it
never uses here. `siteData/dataWorker.test.ts` keeps them out.

## A source

`siteData/core/types.ts`. A source has a name, the page a person opens to see it, its fields (each with a kind: text, number, money, percent, date,
link, flag), one or more **ways** in the order they are tried, a **look**, and at most four **inputs**.

* **Ways**, the lightest first: `json` (an address that the page's own script asks for), `inside` (JSON written into the page), `feed`, `table`,
  `list` (things of one kind on the page), `part` (one value a person pointed at). The last three can be `drawn`: the page has to be opened.
* **Look**: the fewest and the most rows of good reads, how often each field had a value, and the first field's values. It is what every
  read is compared with (`core/check.ts`).
* **Inputs** go into one step of the path or one value of the query and can be nothing else there. The site's name never has one.
* **It is data.** `readSource` and `readRecipe` (`core/source.ts`) read it as strictly from Mini's own storage as from another app: unknown
  ways, private addresses, addresses with a key or a sign-in in them, and too much of anything are refused.

## Finding it (`core/find.ts`)

The page is fetched as a visitor who is not signed in. Its JSON, feed, tables and lists of like things are collected; each set of rows gets fields
with a kind by what the values are, and names from the headings, the JSON or the site's own words. Two ways that hold the same rows are put
together under one source, so that the lighter one is used and the other is there when it fails. When nothing is found, or when the person says "Look
again, with the page open", the page is opened out of sight and what its script asks the site for is looked at too. No model takes part.

## Reading it again (`read.ts`, `service.ts`)

1. What is kept and new enough is the answer. "New enough" is the source's own time, or less if the asker says so, but never less than the way allows:
   1 minute for JSON, 2 for JSON in a page, 5 for a feed or a page, 15 for one that has to be opened.
2. Else the ways are tried in order. With an `ETag` or a date from last time, the site can answer "nothing new" in a few bytes.
3. The rows are checked against the look. Too few rows, a column that lost its values, another kind of value or another currency is no answer.
4. When no way passes: the page is searched anew for a set that has the **same rows by name, or the same headings** (`core/mend.ts`). If one
   fits, the source goes on with it. The old way is kept, the page says "The site moved this data and Mini found it again. Is it still right?", and one
   press goes back.
5. When that fails too, the last good rows are given with `stale`: a code, a sentence and since when. Wrong rows are never given.

### Being a polite visitor (`bring.ts`)

In one read at most six requests in one go, then one a second; `Retry-After` and a growing wait after errors; `robots.txt`, kept for a day.
Where it asks programs to stay away the source is `only_you`: read when the person presses Refresh, never by itself. A person who presses
Refresh is a visitor who loads the page again, so that press may come sooner than the least time, though not twice in ten seconds. No cookies and no sign-in, ever. A
sign-in page, a paywall, a check for robots or a block is a reason to stop and say so, not something to get round. Pages the person never wants kept,
private tabs and an organisation's blocked sites are refused as everywhere in the Browser. A source may be asked with at most 60 different inputs in an
hour, so it is no way to copy a site. Pages opened out of sight share the day's limit of data with watched pages.

## Who may read it

* **An app** declares `web.data` and is then asked about once for each source, by its name and by the site its rows come from. The yes is for that app,
  that source and those sites. If its rows come from another site one day, the person is asked again. A no is not asked again for ten minutes.
* **An app cannot see what there is.** `list` gives an app only what it may read; a guessed id answers "not found". Mini's own apps see the names,
  so that Builder and a widget can offer them.
* **An agent** gets what the app it works through was allowed, and never raises the question. Mini's Agent reads the person's sources by its own actions,
  unless the person turned that off on the source. It may save one only when the person asked, and the rows it gets are marked as a site's words, looked
  through for text aimed at an AI.
* **The person** sees on the source's page who may read it, and stops any of them there or in Settings. What the app was watching ends at once.
* **An organisation** decides which apps may have `web.data` as it does for any capability, and its blocked sites hold here too.
* Nothing the person is signed in to takes part, so no app can get at an account this way, and there is no cookie, token or key to leak: an address that
  carries one is not kept.

## The host (`webdata.rs`)

The Browser knows how; the host decides who and when. It holds what was read last (at most 128 answers, 32 MB, in memory), makes ten who ask at once one
request, and reads for all watchers of a source at the pace of the one who wants it newest. A watch lasts 90 seconds and is renewed by the SDK while
the view is on screen, so nothing is read for a window that is closed or an app that was removed. The Browser's part runs in a small worker of its own
(`data-worker.js`), as itself and not as the app that asks, so no app needs access to any site.

## The screens

* **More, Save from this page, "Use data from this page…"**: the sets Mini found with their first rows. Choose one, name it, Save. Columns to leave out and the
  part of the address that may change each time are under "More choices".
* **More, Your lists, "Website data"** (`mini://data`), once there is one: the list, and one source with its rows, how old they are, Refresh, and below that:
  in the top bar, on your Dashboard, in an app of your own, who can read it, how often. The command bar has both.
* **The top bar** (`live.ts`): one value of one row, kept up to date by a schedule of the Browser, with no page and no Browser window open. It says when it
  is out of date. At most four; its card can refresh or stop it, and a press on it opens the source.
* **The widget** "Website data" for the sidebar and the Dashboard: a list, or one figure. Which source is chosen on the widget.

## Where else it helps

One source feeds all of them, so each new use costs the site nothing: the Agent answering "what is the euro today" without opening a tab; a Recipe that
runs when a price changes (it calls the Browser's action); an app made in Builder on the person's own data; the Dashboard; the top bar; and any app from
the Library that would otherwise carry its own scraper and the right to reach any site.

## Not done

* **Pages behind a sign-in, for apps.** "Watch with your sign-in" (page-watch.md) reads such a page for the person. Handing its rows to other apps is
  another promise to the person and is left out until they ask for it.
* **Doing something on a site** (sending a form, ordering). Reading only.
* **Sharing a source with a workspace.** An app can carry how a source is read (`describe`), and the other person is asked on their own Mini.
* **Real sites are not tried** from the computer this was built on, which cannot reach them. The tests run on made-up sites with the shapes real ones
  have. Expect sites where nothing is found or a name is odd.
* A page that shows its data only after a press or a scroll is not found.
