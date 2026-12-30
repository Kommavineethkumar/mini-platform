# Builder: work an app does by itself

A person describes something recurring ("sum up my tasks every morning", "check the price every two hours"). Until now an
app Builder made could only show a reminder while it was closed. This page describes **scheduled jobs**: code of the app's
own that Mini runs at set times, also while the app is closed. The code is `apps/builder/src/core/app/jobs.ts`; the models
read about it from `platform.ts` (the planner) and `prompt.ts` (the builder).

## What the app writes

One block per job, before the page's script. A browser never runs a script of this type.

```html
<script type="text/mini-job" id="digest" data-title="Write the morning digest" data-daily="08:30">
const open = mini.table("tasks").all().filter((t) => !t.done);
const text = await mini.ask("Sum up: " + open.map((t) => t.name).join(", "));
mini.table("digests").add({ text, day: new Date() });
await mini.notify("Your digest is ready");
return "Summed up " + open.length + " tasks";
</script>
```

| Attribute | Meaning |
| --- | --- |
| `id` | lowercase letters, digits and dashes, at most 24 |
| `data-title` | what it does, in the words the person reads |
| `data-daily` | a time of day, 24-hour; `data-days="mon wed"`, `"weekdays"` or `"weekend"` narrows it |
| `data-date` | with `data-daily`: once a month, on day `1` to `28` or the `last` day. The last day is a `cron` trigger on the 28th to the 31st; the job does nothing on the days that are not it. Its time cannot be moved in the panel |
| `data-every` | `"15m"` to `"7d"`; at least an hour for a job that calls `mini.ask` |
| `data-between` | with `data-every`: two whole hours, `"9-18"`; `data-days` works with it too. It becomes a `cron` trigger, so the step is 15, 20 or 30 minutes or whole hours up to 12 |

A job has no page. It gets `localStorage`, `mini.table` (records.ts), `mini.fetch`, `mini.ask`, `mini.use` and `mini.notify`, works in
strict mode, and returns one short sentence about what it did. What it saves is written together when it has finished, so a
job that fails half-way changes nothing, and its notifications are shown only after that. A run may take minutes: what it changed of a record
goes over the record as it is by then, field by field, so what a person or the Agent did meanwhile stays, also in the same field, and a
record that was removed meanwhile does not come back (`jobTables` `onto`). `mini.due` is the time the run is
for: its own time, also when it is made up later, and now when a person asked for it. The checks (`app.job`) refuse what cannot work without a page, and `Intl` options
the worker's `Intl` lacks, each with words the model can act on. The smoke run runs every job once, with a stand-in for the AI
model's answer, so a mistake in one starts a repair turn. At most 4 jobs an app.

## Where it runs

The same text goes to two places, over the same calls (`jobKit`, `jobTables`), so what works in one works in the other.

- **The worker.** Each job is a worker action `<app id>.job-<id>.v1`, titled in the person's words, so Mini's agent can do it
  on request too. The `background` block gets a `schedule` trigger at its times and a `startup` trigger that catches up one
  run Mini was closed for. A time before the background work was first turned on is never made up.
- **The page.** `mini.runJob(id)` runs it now and `mini.onJobRun(fn)` hears after each run. An open app also does a job that is
  more than two minutes overdue, because background work is off. Two open windows do it once: the one that notes first that it
  began (`compareExchange` on the job's note) is the one that runs it. Switching a job on again makes up nothing from while it was off.

## What the person sees

Mini draws a **Runs by itself** panel at the foot of the app: each job's times, how the last run went in the job's own
words (or why it did not work), **Run now** and an On switch, with the runs before it (seven are kept) under "Earlier runs". It says so when Mini
does not run a job by itself, because the background work was never turned on or has been turned off or paused since. An app that may show notifications also shows one when a job
stops working while nobody has it open: once, not at every try until it works again. Settings, Background tasks shows the same work with everything
the host knows. Builder says what will run before "Add to my Mini", and Mini's install review and its offer to turn
background work on come after it, as for any package from outside Mini.

## Permissions

Nothing is loosened. What a job uses is read from its code together with the page's, so the person is asked about its sites
and the AI model before the app is kept, and again at install. `background.capabilities` holds only what the jobs' code
uses. A job whose `mini.fetch` names a method is an `external` action; the others are `local`.

**A job may read another app's data while its app is closed**, with the read-only actions its code names and the person
allowed at install; `background.capabilities` then lists `actions.invoke`. The other app answers with its own permissions
(CONTRACT § 3.15 "Reading another app"). It cannot change anything there.

## Times

`data-daily` is this computer's own time. The host read a `background` schedule without `tzOffsetMinutes` as UTC; a manifest
is the same file on every computer and cannot know the offset, so it now means local time, daylight saving included
(`bgwork.rs` `next_local`).

**The person can move a daily job's time** in the panel, with no new version of the app. The page asks Mini to move the
trigger (`POST /api/v1/running/{app}/time`, CONTRACT § 3.15; an app may only move its own daily triggers, and the days stay)
and keeps `{ at, was }` under `mb:jobat:<id>`, so what it works out itself (`mini.due`, a missed run) uses the same time. `was`
is the app's own time then: when a new version names another one, because the person asked Builder for it, that one counts. A
time that has already passed today is not made up.

Mini may start a trigger up to a second early (`DUE_SLACK_MS`); the job counts such a run as the one for its time.

## Checked in a running Mini

An app with tables, a digest job (AI, table, widget, notification), a job that reads Notes and one that reads a website was
installed in `mini serve` on a computer set to India's time, turned on and left closed. The digest ran at its minute
(07:23 there, 01:53 UTC), its record, widget and Activity row were there with no page open, and an open page showed a later
run at once. The AI model was a stand-in on the same computer.
