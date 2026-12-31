# What a person can do, and what the agent can do

An app's **actions** are the agent's hands: what has no action, the agent cannot do. This page compares the two for every
Mini app, says what is being added, and holds the rules for a new action. It was made by reading each app's screens,
manifest and worker on 24 December 2026 (954 actions in 36 apps). When you add a control that people use every day, add or
extend an action in the same change, and correct the row here.

## Rules for an action

1. **One job, one action.** Extend an action with an optional input before you add a second one that does nearly the same.
2. **The title is what the person would ask for:** a verb and the thing, in everyday words ("Start a focus block", not
   "Session start"). It must make sense without the app's name next to it.
3. **The description says, in this order:** what it does, when to use it ("Use this when…"), and which action to use instead
   when two are close. Aim for under 300 characters; the agent sees at most 1,024 with its notes.
4. **Say what goes in:** give every input a type, an `enum` where only some words are allowed, and a description. Take a `name`
   beside the `id` where a person would say the name.
5. **Lists answer the ids** that the change actions ask for.
6. **The effect is honest.** `none` only reads. `local` changes the person's own data in Mini and can be taken back. `external`
   reaches somebody else: a teammate sees it, something is sent, a site is changed. `destructive` deletes, overwrites or
   publishes. A delete, a share or a send is never `local`. (Some older deletes are `local`; whether they change is an open
   choice, so leave them, and do not copy them.)
7. **An answer that is refused says so.** Never answer an empty list to a caller who may not look: the agent would tell the
   person they have nothing.
8. **Ids are kept.** A better name goes into the title and description. An action that is replaced keeps its id and still works.
9. **Actions that only Mini or another app may call** (a scheduled tick, a feed for Schedule, the launcher) say so first in
   their description, and name the action to use instead.
10. **Say it once where people look.** A new job that a person would ask for by name gets one line in `sdk/types/agentIdeas.ts`
   ([agent-ideas](../design/agent-ideas.md)). Without it only those who guess will ask.
11. **An undo never writes over what came after it.** When `undo` puts old values back, it holds only the fields that the change
   touched, and `expected` with what the change left in them. The action answers a `conflict` when they are not so any more
   (`isStill` and `leftAs` in `sdk/js/src/undo.ts`). Keep its input under 8 KB and five levels deep, with no key named like a
   secret (`token`, `pass`…): the Agent and the bar leave out an undo that is not. Add the app to `changed-since.test.ts`,
   `taken-back.test.ts` and `undo-offered.test.ts` in the Agent's score.
12. **Say what the answer holds.** The action's `output` in the manifest names its fields, ids and names first. A list of changes
    puts one app's answer into the next app's input (`{{1.trip.id}}`), and is refused when the manifest names some fields and not
    that one (`knownToLack` in `apps/agent/src/core/together.ts`). `test/harness-eval/tasks/taken-back.test.ts` holds each app's
    chain of changes to it.

## Changing what a team shares

An app's worker cannot open a team's room, so a change to something shared is handled by the view (`handler: "ui"`), and Mini starts
the view out of sight when the app is closed. Three rules keep it honest, as in `apps/chores/src/teamAction.ts` and
`apps/sharedcosts/src/teamAction.ts`:

- It is an action of its own with `external` as its effect, so the person is asked first. The action for the person's own things keeps
  its lighter effect, refuses what is shared, and names the other one.
- It goes through the same code as the buttons on screen, in a room opened for that one request. Without a connection it refuses,
  rather than leave a change waiting that the person was told is there.
- It speaks for the person alone: their turn, their note, their days away. It never writes in a teammate's name.

## The comparison

"Covered" means that the everyday buttons and form fields of the person's own data have an action, with ids in the lists.

| App | Covered | Missing for the agent (most needed first) | State |
| --- | --- | --- | --- |
| Notes | Write, find, tick, tags in the text, versions, Trash; write on a day of the journal and read the days back; an icon and a cover; show a note as it is, as slides, in the writing mode or read aloud | Rename or remove a tag everywhere; "Bring back" on a day; own templates. Recording a voice starts only with the person's press | open |
| Board | Create, change, comment, plan, import, read comments, any project here, milestone, risk, who has room; list request forms and send one | "Waits on"; make or change a request form | open |
| Schedule | List (with the person's own labels), create for one day with its reminders, list event templates and create from one, type a line, open times, put a label on an event | Change and remove (being added with the trip work); repeat; ids of private events; answer an invite; the reminders of an event that is there | open |
| People | Look one person up when asked | Everything else is refused on purpose ([the rule](../design/people.md)) | stays |
| Keep in touch | All of a person's page; the morning reminder on or off | Nothing people need daily | stays |
| Trips | A personal trip in full; the morning reminder on or off | Changes in a shared trip | open |
| Cookbook | Dishes, week, shopping list, what a shop came to (into Spending), the morning reminder | Shared week and shared shopping list | open |
| Bills | All of a person's bills, when they are paid and what is due before then, the morning reminder | The team's list (keep, cancel, look after) | open |
| Spending | Everything on screen | A list of deleted entries, to bring one back | open |
| Shared costs | Groups on this computer with their budget (in all, for each month or for each person), and where the money of any group went by time, kind and person, with how its budget stands; a cost or payment in a group shared with others, which asks first | Other changes in a shared group: a question, a confirmation, a delete, its budget | open |
| Belongings | Things, loans, warranties; the morning reminder on or off | Photos from a file; the team's things | open |
| Chores | A person's own chores and how often each was done in a year, the morning reminder; the team's shared chores, which asks first | Change what a shared chore is, or take it off the list | open |
| Habits | A person's own habits, how they go over time, one day that has been, days off, the evening reminder | Habits kept together | open |
| Check-ins | Draft, post, read earlier ones, change or delete one's own in a personal workspace; read highlights and thanks, mark one's own line; read goals, say where one's own goal is | Answer the team's questions. Thanks, marks and what is said of a goal in a team's project stay with the person, and so do adding, finishing and deleting a goal | open |
| Focus | Start, pause, extend, end, totals | Weekly goal | open |
| Capital | Plan, rename or move, tick off, backlog, agent tasks; keep a usual day and plan it on other days; repeat an hour, change the later ones or stop it; look back on a week and write its review; sum up a month or a year; make, change, finish and read projects, and put hours in them; put backlog items on the days of a week and move or swap hours; write the steps and notes of an hour (Focus has its timer) | Change a queued agent task's words | open |
| Flashcards | Decks and cards | Bring back cards it deleted itself. Reviewing stays the learner's | open |
| Recipes | Make, change, run, pause, delete a routine | What a routine waits for, and what it may do without asking, stay with the person ([the rule](../../apps/recipes/src/routineUpdate.ts)) | stays |
| Dashboard | See which widgets there are; add, take off, put back, resize and move them, on any of the person's dashboards; apply a layout | A widget's own settings, like the links in Quick links; make a dashboard | open |
| Files | Find, read, write, move, tidy, Trash, kept versions, compare two folders, copy a file to an exact place, and (Labs) list, read, make and add to collections | Rename many at once; zip and unzip. Office files are being added with the folder work | open |
| Tables | Open, ask, log rows | Change cells, rows and columns | open |
| Reader | Read, search, go to, cite | Bookmark a page. The list of recent PDFs is private on purpose | open |
| Editor | Open, read, guarded write | Nothing people need daily | stays |
| Terminal | Run, follow, show | Close a session that the agent opened | open |
| Tests | Watch | Running tests is refused on purpose for now | stays |
| Voice | Speak, listen | Speed, voice and language | open |
| Mini's settings | Theme, accent, density, motion, contrast, transparency, start page, reopening, Do Not Disturb with an end | Text size, which each device keeps: the agent opens its row in the launcher. Security, privacy, spending and what an agent may do stay with the person | stays |
| Portal | Admin steps stay with people | A project's status and dates; search the organisation's documents | open |
| Canvas | Draws on its own live board; asks the person to lay out a site, their open tabs, a project or pages it found (Labs, `canvas.pages.lay.v1`: it hears only that they were asked) | List boards, read one as text, add a note to one. Refused on purpose today | needs a decision |
| Creative | Once the person allows it in Creative's settings (`Let Mini's Agent work with my sessions`, off by default), and only in a personal workspace: find and read sessions, list decisions and what is open, start a session, add cards, move or label a card | Change a card's words; everything in a shared session. The worker cannot reach a team's room, and what a shared one may tell the Agent is still to be decided | open |
| Builder | Discover what Builder can make (kinds, presets, extension targets), find and use ready-made apps or own starters, inspect, rename, draft, build or change apps, and create add-ons, custom Agent setups and colour theme packs | Publishing, installing, sharing and applying themes stay with the person | stays |
| Apps made in Builder that keep records | Find, count, group and add up, add, change (many with one yes), remove, and take one's own changes back; a team's records as far as the person may ([how](../design/builder-agent-records.md)) | Make a table or change what one keeps: that is Builder's | stays |
| Moldable | Pages, search, scripts | Rename and delete a page; writing a page loses its pin | open |
| Browser | Tabs, pages, fill, watch, website data (look at a page, save, read again), website APIs (learn a page, save a call, read with it, do something with it) | Change bookmarks, save for later, collections (the Browser work owns these) | open |
| Articles | Reads what the person keeps, when they allow it | Follows Articles' own rule | stays |
| Remote | Status, and the button pages by name | Pairing stays with the person | stays |
| Vault | Status only | Passwords stay with the person | stays |

"Being added" is the plan of 24 December for this audit; other rows are free to take. Look at open pull requests for the app first.

## Actions that are easy to mix up

| Asked for | Use | Not |
| --- | --- | --- |
| "Remind me at five" | `platform.reminder.set.v1` | `<app>.remind.v1`, which only Mini's own timer may call |
| "What is the euro today", with such data saved | `browser.sitedata.list.v1`, then `browser.sitedata.read.v1` | opening the page again, or `browser.watch` which waits for a change |
| "Cancel order 1042 at that shop", with an API of it | `browser.siteapi.list.v1`, then `browser.siteapi.send.v1`, once | opening the site and clicking through it, or sending again after `done: unknown` |
| "Remind me each morning about my bills" | `bills.reminder.set.v1`, and the same in the other everyday apps | a reminder with fixed words |
| "What is due before payday", "can I cover the bills until I am paid" | `bills.payday.v1` | `bills.upcoming.v1`, which goes by a number of days |
| "Do that routine at nine instead" | `recipes.routine.update.v1`, which keeps its history | `recipes.routine.create.v1`, which makes a second one |
| "Put my notes on the Dashboard" | `dashboard.tile.add.v1`, for a widget an app has | `dashboard.widget.add.v1`, which makes a new one |
| "Make that widget bigger" | `dashboard.tile.update.v1` | `dashboard.layout.apply.v1`, which replaces the whole Dashboard |
| Write a file | `files.write.v1`, which keeps the version before | `editor.write.v1`, only for a write guarded by a checksum |
| Read a file | `files.read.v1` | `editor.read.v1`, only for the checksum before a guarded write |
| Find a file | `files.search.v1` | `files.find.open.v1`, which shows the person a search box and answers nothing |
| Keep a file before a risky change | `files.checkpoint.create.v1`, or `files.folder.checkpoint.create.v1` for a folder | a copy beside it |
| Run a command | `terminal.run.v1` in the person's shell, `terminal.task.run.v1` for one that takes long, `platform.command.run.v1` for one result | `terminal.input.v1`, only to answer a prompt |
| "Dark mode, please", "quiet for an hour" | `platform.settings.set.v1` | `platform.launcher.open.v1`, only for a setting that is not in it |
| "Quote Acorn 500 for a logo", "send an estimate" | `invoices.quote.create.v1`, a price the client still has to agree to | `invoices.create.v1`, which bills them |
| "Acorn said yes, bill them" | `invoices.quote.invoice.v1`, which makes the invoice once and links the two | `invoices.create.v1`, typed again |
| "How much does Acorn owe me", "a statement for Acorn" | `invoices.client.get.v1`, with a period for the statement | `invoices.list.v1`, for a list across clients |
| "Count what Acorn paid as income" | `invoices.spending.set.v1`, which adds a payment to Spending once | `spending.income.add.v1`, for money that no invoice is about |
| "Acorn moved" | `invoices.client.save.v1`, for what comes next | `invoices.update.v1`, which changes one invoice |
| "Mark the bins done", for a chore the team shares | `chores.team.change.v1` | `chores.done.v1`, for the person's own |
| "Half of that shop was a gift", for one payment in Spending | `spending.split.v1` | `spending.categories.set.v1`, which moves whole entries |
| "Add the pizza to Flat", a group shared with others | `sharedcosts.team.cost.add.v1` | `sharedcosts.cost.add.v1`, for the person's own group |
| "Make me an app for my stock" | `builder.starters.find.v1`, then `builder.starter.use.v1` when one fits | `builder.draft.create.v1`, which waits for a press and an AI model |
| "Make Mini look warm and dark" (custom colour theme pack) | `builder.theme.create.v1`, which saves a pack to preview in Builder | `platform.settings.set.v1`, which switches Mini's built-in theme and accent |
| "Add a command to Mini's command bar or Editor" | `builder.addon.create.v1`, which scaffolds an installable add-on | `builder.draft.create.v1`, which starts a standalone app |
| Add a to-do with no note named | `notes.todo.add.v1` | `notes.append.v1`, for text in a named note |
| "Every Monday at nine, write" for the hour plan | `capital.hour.repeat.v1` | `capital.hour.plan.v1` once for each week |
| "Spread my backlog over the week", "swap those two hours" | `capital.week.arrange.v1`, all of it or nothing, with one undo | `capital.hour.plan.v1` once for each, which leaves the items unaware of it |
| "Plan my usual day tomorrow" | `capital.usualday.plan.v1` | an hour at a time |
| "Read me my shopping note", "show that note as slides" | `notes.show.v1`, which puts it in front of the person | `notes.get.v1`, for the agent's own reading; `voice` for words that are no note |
| Add an event | `schedule.event.create.v1` | `schedule.event.type.v1`, for a line typed by the person |
| Ask a team with its request form | `teamboard.request.send.v1`, whose task the person follows | `teamboard.task.create.v1`, which skips the team's questions |
