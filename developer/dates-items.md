# Showing your app's dates in Schedule (`dates.items`)

If your app knows days, a trip, a renewal, a birthday, a due date, Schedule can show them beside the person's events. Your app keeps **owning and storing** its things. Schedule asks, shows a quiet item on the day, and opens it in **your** app when it is pressed. It never keeps, copies or shares them.

Apps that provide today: Trips, Bills, Chores, Keep in touch, Cookbook, Belongings, Car and bike, Shared costs, Countdowns, Portal, Canvas (what stands on a timeline of a board, in Labs) and Reader (the dates a person circles in PDFs, a Labs switch). The person picks which apps show under **More > Dates from your apps…** in Schedule (in Labs for now). An app they did not pick is never asked.

An app made in Builder with shared records provides them too, without anything to write. Its dates can stand on the team's Schedule for everyone, and are moved from there: see [A team's records](#a-teams-records).

It works like [`kept.items`](kept-items.md): you answer one read-only worker action, so your app does not need to be open. The shapes, limits and helpers are in `@mini/sdk/dates` (also exported from `@mini/sdk`).

## What a provider does

### 1. Declare it

```json
"provides": [ { "id": "dates.items", "version": "1.0.0" } ]
```

### 2. Answer one action

Its id is your app's own action namespace followed by `.dates.list.v1`, with `"sideEffect": "none"` and `"handler": "worker"`. Schedule finds it by exactly that.

```ts
import { datesInRange, datesRefused, mayReadDates, parseDatesInput } from "@mini/sdk/dates";

async "plants.dates.list.v1"(input, ctx) {
  if (!mayReadDates(ctx.actor, ctx.task)) throw datesRefused();   // only Schedule and the person
  const range = parseDatesInput(input);                           // { from, to }: local days, both included, at most 400
  return { icon: "sun", dates: datesInRange(await waterings(ctx), range) };
}
```

`icon` is optional: a name from the kit's icons, for all of your dates.

A date is:

| Field | What it is |
| --- | --- |
| `id` | Yours, stable, at most 128 characters. One id for one date: the payment in May is another than the one in June. Keep it when that date moves to another day (so leave the day out of it): Schedule can then offer to move the time a person set aside for it. |
| `title` | One line, at most 120 characters. |
| `day` | The local day, `YYYY-MM-DD`; the first one if it runs over several. |
| `until?` | The last day, included. Not together with `time`. |
| `time?`, `minutes?` | Local time, `HH:mm`, and how long it lasts (5 to 1440; 30 when left out). |
| `detail?` | A few more words, at most 120 characters. |
| `open` | `{ view, params? }` in your own app, as for `kept.items`: where a press goes. |
| `yours?` | `true` when it is the asking person's own to do: their name is on it. Leave it out otherwise. See "On Home". |
| `done?` | `{ label, said, action, input? }`: how a person ticks it off without opening your app. See below. |
| `move?` | `{ action, input?, day, until?, timed? }`: how a person puts it on another day without opening your app. See below. |

At most 300 dates are read from one answer.

## What to give, and what to leave out

* **Think of a shared screen.** People show their calendar to others. Give a name and a day, never an amount, a code, an address, a phone number or a note.
* **Only days that matter still.** A paid bill or a finished chore is not a date any more. What is late belongs on today, with words that say so.
* **Keep the check.** `mayReadDates` lets in Schedule and the person, and nobody else: no other app, and no assistant. What an assistant may read of your app is what your other actions give it. For "What's coming up?" Mini's Agent asks such an action of each app it knows, and names yours as shown only in Schedule.

## What Schedule does

It drops a date it cannot trust (a day that does not exist, an end before its start, an `open` with no view) and never guesses another day for it. It waits 4 seconds for an answer; after that, or when the answer is not one, what was read before stays. An app with many dates on one day shows two in a week or a month, and one line with how many more.

The launcher shows the same dates when the person asks it about a day or a week. It gets them from Schedule, so it asks no app that was not picked, and it opens your first view with the `params` of `open` when that names the view `main`.

A date over several days (`until`) is what Schedule reads as being away: an event on one of those days says so to the person, and its menu lists their events on them. One with a `time` is named when an event falls on the same hour.

The person can also ask for one note in the morning with that day's dates, by `title` alone: a date over several days is named the day before it starts and on its first day. If your app has a morning reminder of its own, leave it off until it is asked for.

## On Home

A person in several workspaces can turn on "Your work across workspaces" (a Labs switch): one list on Home of what is theirs in each of them. Home asks apps that did not come with Mini for the next seven days, as the person, in each workspace, four apps a workspace at most, and only while that page is in front. It keeps nothing.

In a personal workspace all your dates are shown. In a team's workspace only those with `yours: true` are, so a team's whole plan does not fill one person's list. Set it when the record names the person who asks by their id, never by guessing from a name in the text.

## Ticking a date off

A chore that is done or a bill that is paid can be marked from Schedule (its Labs switch "Tick off from Schedule"). Say how on the date:

```ts
done: { label: "Mark done", said: "Marked done", action: "plants.watered.v1", input: { id: plant.id } }
```

`action` is one of your own actions, declared `"sideEffect": "local"` and answered by your worker. Schedule runs no other, whatever the date names: never one that deletes, sends or spends, and never another app's. It runs only when the person presses. If the answer has `undo: { action, input }`, one of the same kind, they can take it back. Leave `done` out when something still has to be typed, or when it is not time yet.

## Moving a date

With `move`, a person drags the date to another day in Schedule's week, moves it with Alt and an arrow key, or presses it and picks **Move to…**. Without it, the date stays where your app put it.

```ts
move: { action: "plants.update.v1", input: { id: plant.id }, day: "waterOn" }
```

| Field | What it is |
| --- | --- |
| `action`, `input?` | One of your own actions, on the same terms as for `done`. |
| `day` | The name of the input that takes the first day, `YYYY-MM-DD`. |
| `until?` | The name of the one that takes the last day, or the end of a date with a time. It moves along: the length stays. |
| `timed?` | `true` when both hold a day and a time, `YYYY-MM-DDTHH:mm`. |
| `clock?` | `true` beside `timed` when `until` holds a time alone, `HH:mm`, on the same day. |

Your action gets `input` with those names filled in, and Undo runs it once more with what they said before. When it throws, the date goes back to where it was and the person reads your message, so say why in a plain sentence.

`movedTo(date, { day, time? })` in `@mini/sdk/dates` gives the fields for a new place, and `standsAt(date)` those for where it is now. A date with a time and an end stays within its day.

## A team's records

An app made in Builder names a date for what it is about: the record, the record it is linked to where it has one such link, and which date it is where a record has several ("Ben, ThinkPad 14: due back"). One that shares its records answers `dates.list` with two more differences.

* **It may be asked for the workspace's records**, `{ from, to, shared: true }`: also for a person who has not opened the app. Schedule asks no other app that way.
* **`move` and `done` name the record, not an action**: `move: { record, day, until?, timed?, clock? }` and `done: { label, said, record, set }`, where `record` is the shared item's key (`record:<table>:<id>`) and `set` is one field and its value. Mini changes the record as the person who pressed, only while the field still says what they saw, and says why when it does not. Schedule takes a `record` only from an app the team made, and only for a table that app shares.

On the team's Schedule, anyone who may change it can turn such an app on **for everyone** under **More > Dates from your team's apps…**. That needs no Labs switch, and nothing shows until somebody does it. The list says who put an app there, and each person can put it away for themselves. Who may only look sees the dates and cannot move them. Schedule reads the app again when Mini tells it that one of its records changed.

## Time set aside for a date

While the Labs switch "Time for your dates" is on, a person can set aside an hour in Schedule for one of your dates. Show it where the date is, with the kit's `AsideTime`:

```tsx
<AsideTime host={mini} date={{ id: plant.id, title: "Water the fern", day: plant.next, open: { view: "main", params: { plant: plant.id } } }} />
```

It is one button: "Set aside time" opens Schedule with the event filled in, and afterwards it says when that time is. It is nothing at all without Schedule or while the switch is off, so you need no switch of your own. Give it the same `id` as in your list, without spaces, and declare `schedule.about.list.v1` under `actions.invoke`, and `shell.views`. Only you can ask about your dates, and the answer holds ids and times alone.

## Testing it

Hold your answer to the parser Schedule uses: nothing should be dropped or cut.

```ts
const out = await host.run(worker, "plants.dates.list.v1", { from: "2027-01-01", to: "2027-12-31" }, { actor: { kind: "app", appId: "dev.mini.schedule" } });
expect(parseDatesList(out)).toEqual(out);
```
