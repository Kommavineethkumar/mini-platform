# Compare open pages

Three laptops, five flats or four hotel rooms are open in tabs. Tick two to six of them and Mini lays them out as one table: a column per page, a row per fact. Press a value and its tab comes forward, scrolled to the place that says it.

Labs switch: **Compare pages** (Browser setting `labsComparePages`, off by default). It works on ordinary web tabs, on the device, at once, and with no model.

## Ways in

- **Compare pages…** in the page menu, and **Compare pages** in the command bar. Both open `mini://compare`, where the tabs are ticked. Tabs that look alike come first (the same kind of thing, then the same site) and are ticked when there are two to six of them.
- **Compare these pages** in a tab group's menu, and **Compare 3 pages** with several tabs picked in the sidebar. The table opens straight away; with more than six, the person ticks which.

A comparison is one of the Browser's own pages (`mini://compare/<id>`), so its tab can be kept, renamed, pinned and found again. `mini://compare` lists the earlier ones.

## Where the facts come from

`core/compareScript.ts` runs once in the page and only reads:

1. The page's own words: tables with two columns, tables with a row or column of headings (also with `rowspan`), definition lists, and "Label: value" lines.
2. Prices the page shows, those under its main heading first.
3. What it says for search engines: schema.org (JSON-LD and microdata) and Open Graph.

`core/compareFacts.ts` turns the answer into facts. Labels are matched without case, punctuation and units in brackets, and through a short list of other names ("Screen", "Display"). A value gets a type: price, number with a unit, rating, date, yes or no, or text.

**What the page shows wins.** When its data for search engines says something else, the cell says both: "The page shows €1,279.00. Its data for search engines says €1,349.00."

## What the table says, and what it doesn't

- Rows that differ come first. The rest fold into **Same on all (7)** and **Only on one page (3)**.
- A fact a page doesn't state reads **Not stated**. Nothing is guessed.
- In a row of plain numbers in one unit and one currency, the smallest and largest say "lowest" and "highest", in words. There is no winner. Different currencies are never compared, and a bare "$" is compared only when the page says which dollar it is.
- 1,240 g and 1.24 kg are the same weight. Only exact conversions count: 512 GB and 0.5 TB stay as they are written.

## Staying true

While the table is in front, its open pages are read again after each load, every 15 seconds, and once a minute when nothing changes. A value that changed says "changed from €499". Asleep and closed tabs keep their last values, with their age under the page's name. **Read the pages again** opens sleeping tabs one at a time, without sound, and puts them back to sleep; so does making the table, once for a page never read.

## Back to the page

The page is read again when a value is pressed, so a place in it is never stored. The Browser finds the element with the same script as live cards, checks that it still says the value, and lights it with the light of "Go back to where you were" (`light` in `core/place.ts`). If the place is gone, is in a closed part of the page, or was only in the data for search engines, the tab still opens and a line says which.

## Making it yours

- Remove a page or a row, add a page, and move rows by dragging the label, from its menu, or with Alt and the arrow keys on the row's button. Removed rows can be shown again.
- **Add a row** takes a name, then a note for each page, or **Pick it on the page**, the same pointing as live cards. The row says "Your row".
- **Ask the Agent about these**, in More, opens the Agent with the question filled in, the table and the pages as chips: each page's address, and its first 4,000 characters while it is open. Nothing is asked before the person sends it.
- **Save to Notes** opens the same sheet as "Save page to Notes". **Copy for a spreadsheet** is tab-separated text, with cells that would start a formula made harmless; **Copy as Markdown** is a table. Each page's address goes with its name.

At 320 px the table scrolls sideways with the labels in place, so one page stands beside its labels. A page at a time would hide the very thing the table is for: the value next door.

## Limits

| What | At most |
|---|---|
| Pages in a table | 6 |
| Comparisons kept | 12, and 600 KB; the one used longest ago goes first |
| A page's data for search engines | Read up to a set size, depth and count; broken data is skipped |
| Time in a page | 600 ms |

## What it can never do

- Read a private tab, an agent's tab, or a page that is not on the web.
- Press, fill in or change anything on a page, or follow a link. It opens a page again only when the person presses a value of a closed tab.
- Send anything anywhere, or ask a model by itself. The one way out to a model is the person's own "Ask the Agent about these".
- Be read by an agent or another app: the one action it added opens the picker, only for the person, and answers `ok`. Its tab's title says "Compare 3 products" and never what a page says.
- Draw a page's words as anything but text.

Comparisons are kept in the Browser's storage on this device, per workspace. **Clear browsing data** with "Site data" ticked, **Forget this site** and **Delete this comparison** remove them. Turning the switch off stops all reading and hides them; they are there again when it is turned back on.

## Not checked

It has not been seen in a running Mini. Open: how the table looks in light, dark and narrow panes, dragging a row in the desktop app, waking sleeping tabs without a sound, and how well the facts line up on real shops. The fixtures in `apps/browser/src/test-support/compare` are plain HTML files that can be served and opened for that.
