# The Activity page

Activity is the log of what people, agents and apps did. The list was always there; this page is about the part above it, "how
your time with Mini went", and about finding the same rows again. Code: `ui/shell/src/pages/activity/`.

## Three summaries, one at a time

One switch in the page's head picks what stands above the list. The summary never grows into a wall of cards.

| Summary | What it shows |
| --- | --- |
| Overview | The 20 weeks, the most active apps, your decisions, as before. A day in the grid can be pressed. |
| Week by week | The last 7 days beside the 7 before, by who and by app. A row narrows the list to it. |
| One day | 24 hours with who acted in each, and the day in a few sentences. An hour and a sentence narrow the list to just those events. |

* **Nothing is made up.** Every sentence (`dayStory.ts`) is built from counts and times the host tallied, and carries the filter that
  shows its events. No model writes any of it.
* **Look-ups** (reads made in your own name, such as a search asking each app) are left out of the hours, the sentences and the
  weeks, as the list leaves them out. The day says how many there were.
* **Too short to compare.** A log that does not hold the whole week before says since when it goes, and shows this week alone.
* **Colour is never alone.** You are plain, agents striped, apps dotted, Mini grey; the legend, the labels and the sentences say it
  in words. An hour with something not allowed or failed has a mark.
* **An older host** that does not answer with `local` days leaves the switch, the day and the weeks away, and the page is as it was.

## Where the numbers come from

`GET /api/v1/activity/stats?tz=&windows=&by=hour` ([HOST_API](../HOST_API.md)). The host counts; the page never reads the log to
draw a summary. The list of one day is read with `since` and `before`, so what lies between it and today is not read. `who`,
`result` and `kind` go to the host too, so "Not allowed" over 90 days reads only those rows.

`tz` is this computer's distance from UTC and each change of the clock (`clockParam` in `day.ts`), since the host has no table of time zones.

## Quick filters and saved views

Under the filters stand quick filters, each only while there is something in it (Did not work, Not allowed, Your answers, Went
outside Mini, Changes by agents), and your own saved views: a search and its filters under a name, one day included. They are in
`localStorage["mini.activity.saved"]`, on this device only. What is stored and cannot be read, damaged or from a newer Mini, is never
written over. Removing one has Undo (`views.ts`, `QuickFilters.tsx`).

## Export

"Export list" saves the rows the list has read: a spreadsheet (CSV, as the list shows them, so what is masked there is masked in the
file, and with words that would run as a formula kept as words) or JSON (each event as the log holds it, without secrets).

## Links

`navigate("activity", …)` and `POST /views/open {appId: "core", viewId: "activity", params}` take `id` (one event), `day`
(`2026-12-24`, `today` or `yesterday`), `week: true`, `who`, `app`, `result` (`failed`, `denied`, `answered`, `outside`, `changes`),
`range` (`today`, `7d`, `30d`, `90d`), `view` (`list` or `tasks`) and `saved` (the id of a saved view). The command bar has "Your day
in Mini", "This week against last week", "What was not allowed", "What did not work", "Changes by agents" and every saved view
(`frame/activityPageCommands.ts`).
