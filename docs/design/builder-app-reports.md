# Builder: charts and reports on an app's records

A made app shows its records one by one, the way its owner asked for. "How much this month, by whom, and is it more than last month?"
is a different question, and until now the answer was to ask Builder for a chart, one at a time, or to copy the records into a
spreadsheet. So Mini draws a **Reports** window, next to **Records**, the same in every app that keeps records. Apps published
before this get it when they are published again; no line of the app is about it.

| Part | Where |
| --- | --- |
| What a report comes to: figures, splits, time, the words, the file | `apps/builder/src/core/app/reports.ts` (no screen, no saving) |
| The window, the charts, printing | `core/app/reportsPanel.ts` |
| The button, the private reports, what the page hands over | `core/app/recordsPanel.ts`, `core/app/records.ts` |
| The shared reports | `sdk/js/src/teamReports.ts`, opened by `teamRecords.ts` |

## On the screen

- **Overview** is there without asking: up to four figures and six charts, picked from the fields the app declares. A table with a
  number (hours, a cost) is counted by it, a day field gives the chart over time, the first choice field ("Status") the split, a link
  ("Client", also one kept in another app) and, where people share, who added it, the others.
- **Time**: all, the last 7 or 30 days, this month, quarter or year, the last one of each, or two days of one's own under **Other dates…**, of which one may
  stay open. A day that is typed counts once the person is done with it. A figure then says how it compares with the same stretch
  before. A day field of the app decides when a record was ("Day" of a visit), else the day it was added. A moment kept as words
  ("When it came", so that Schedule leaves it out) counts as such a day when every record has one; a day on which something is still to happen does not.
- **New report**: a name, the time it starts with, and up to 12 parts. A part is one sentence made of choices: about *visits*, count
  *total cost*, split by *day*, one step is *a month*, shown as *bars*, only those with *status* that is *done*. The picture under the choices
  is the real one, from the real records. **Several of them…** ticks more than one: "Deals by owner, New or Talking" is the open work. A part about several values is kept as
  `only: { field, in }`. A Mini from before that leaves the part out, and says nothing wrong; whoever changes that report there saves it without the part.
- **A part shows as** one figure, bars, a line, shares of the whole, or a table. Offered are only those that say something true:
  shares only for what adds up, a line only over time. After 8 names (6 in shares) the rest is one "Other", with how many there are.
- **Split twice** ("Split by" owner, "And by" stage) is the table people make with a pivot in a spreadsheet: a row for each of the first,
  a column for each of the second, what every row and column comes to, and a light tint of the accent that is deeper the more a cell holds. A
  cell with nothing in it is empty. More than 8 columns: the largest ones and one "Other". Time goes down, never across. An average is that of
  all its records, not of the other averages. Amounts in two currencies come to nothing together, so where one split is by currency that total
  is left out. A Mini from before this shows the same report split once.
- **Archived records count**, unlike in the app's own lists and totals. Where there are some, a choice beside the time says how many, and
  leaves them out. A report keeps it, and paper and the file say it.
- What is left out is said under the figure or chart ("7 of 64 visits have no cost", "5 without a day are left out"), because a total that
  quietly skips records is worse than none.
- **Which ones are those?** Every number is a press: a figure, a bar, a share, a step of a line (Enter on it by keyboard) and a cell of a table, "Other" and
  the totals too. It opens the records behind it: their names, the day each is about, and what each adds to the number, the largest first, with those that
  have none last. A press on one opens it in the app, and **Reports** then opens on the same list. **Select several** takes them to the Records table,
  to change, hand over or print them together. The list keeps the records it began with while they change. It works out nothing of its own: `behind` and
  `inside` in `reports.ts` give what `result` counted. While a report is made, and on paper, the numbers are only numbers.
- **Show the numbers** gives any chart as a table, and **Copy the numbers** beside it puts that table on the clipboard, as cells for a sheet or a mail. A chart takes the keyboard as one stop: the arrows go along it, and it says each step.
- **Print or save as PDF** puts the report on white paper with the app's name, the report's, the time it covers and when it was printed, in either
  look of Mini. A chart is never cut between two pages. **Save the numbers** is one spreadsheet file (CSV) of all parts. No text in it runs as a
  formula.

Records that change while the window is open change the report, for everyone who has it open.

A field or a word of a choice that got another name is found by the one it had, so a report that was saved keeps its figures.
Money is never added up across currencies: where records are in several, each has its own figure. A total of a list goes by the same rule (`recordTools` `apart`): under the table of many, on a record's page, on paper and in `table.total()`, whose `sum` is then null and whose `text` says each.

## Shared

A report is only *what to show*, never a number out of a record. What anyone reads in it is worked out on their own Mini from the
records they may see.

- While the records are private, so are the reports: `rp:<id>` in the app's own storage. While they are shared, whoever makes one says who sees it,
  the workspace or only them. One that was private can be shared later, and taken back.
- Shared ones are entries of one more room, `<key>.reports`. The Portal holds it to the app's levels like every other room of the app
  (`builder-team-data.md`, "Who can do what"): who may only look reads them all, and still makes their own.
- **Two people change the same one**: the later save is refused and says so, with what they made still in front of them.
- **Offline** shared reports are there to look at and not to change. One that was being saved as the connection went says that only
  this person sees it until it is back.
- "Stop and delete them" takes the shared reports with the records. "Stop sharing" keeps them out of sight with the records.

## Charts

One colour, the accent, because a split by name has the names beside it: colour would only repeat them. Shares are up to six steps of that
one hue with the name, the number and the percentage in a list under them. Bars start at 0. Numbers over 10,000 on the scale are short (10K), in the
tables whole. Sizes follow the window's width; there is no picture to load and no library.

## Size

Its own file beside the page (`ui/reports.js`), fetched when somebody opens Reports. The app's page grows by the button.

## Limits

- 40 shared reports and 40 private ones an app, 12 parts each.
- Reports count and add up what is in one table. There is no total over two tables and no formula ("cost per hour").
- A report is not sent by itself every Monday. It can be printed, saved, or opened by anyone who has the shared app.
