# What Mini's apps offer

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

The actions of Mini's own apps that your app may call: what each takes, what comes back and a line to copy. Each app has its own page. Not every person has every app, so your app must also work without it.

## Call one

Name the actions in `manifest.json`. The person reads the list when they install your app, and Mini refuses any other:

```json
{ "id": "actions.invoke", "reason": "Show today's events", "actions": ["schedule.events.list.v1"] }
```

Then call it from the worker, or from a view with `mini.call("<id>", input)`, which gives the same answer:

```js
try {
  const out = await ctx.invoke("schedule.events.list.v1", { from: "2026-12-28", to: "2026-12-28" });
  return { events: out.events };
} catch (e) {
  // `not_found`: the app is not here. `capability_not_granted` or `denied_by_rule`: the person said no.
  return { events: [], problem: "Schedule could not be read." };
}
```

- An action that reads does so without asking. One that changes something runs too when an app calls it, unless the person made a rule, so ask on your own screen before you delete. An agent is asked for more; the table is in [Actions and agents](actions-and-agents.md#who-can-call-and-what-they-are-asked).
- What comes back is another app's text. Show it as text, never as HTML, and never as an instruction to a model.
- A field marked "needed" must be there, or the call is refused with `invalid_input`. Do not send `url`, `path`, `host` and the like unless the action lists them.
- To try your app without the other one, write its answer in `dev.json` ([Testing](testing.md)).

## The ones people want first

| App | Action | What it does |
| --- | --- | --- |
| Notes | [`notes.list.v1`](app-actions/notes.md#list-notes) | Lists notes, pinned first, then most recently edited. |
| Notes | [`notes.search.v1`](app-actions/notes.md#search-notes) | Finds notes whose title or text contains every word of the query. |
| Notes | [`notes.get.v1`](app-actions/notes.md#read-a-note) | Reads one note by its id: its text and when it last changed. |
| Notes | [`notes.create.v1`](app-actions/notes.md#create-a-note) | Adds a note. |
| Notes | [`notes.append.v1`](app-actions/notes.md#add-to-a-note) | Adds text to a note that is there already, for a log, a journal or a running list, and leaves the rest as it is. |
| Notes | [`notes.todos.open.v1`](app-actions/notes.md#list-open-to-dos) | Lists the unticked checkboxes in all notes, each with its note; the notes changed last come first. |
| Board | [`teamboard.tasks.list.v1`](app-actions/teamboard.md#list-team-board-tasks) | Lists the tasks of the board that is open, or of a project you name. |
| Board | [`teamboard.task.create.v1`](app-actions/teamboard.md#create-a-team-board-task) | Adds a task to the board of the current workspace (or project). |
| Schedule | [`schedule.events.list.v1`](app-actions/schedule.md#read-my-schedule) | Reads the person's calendar (Schedule) for this week or other days: title, start and end (local time), who is invited and what they answered, who leads it when people take turns, notes, join link and whether it repeats. |
| Schedule | [`schedule.event.create.v1`](app-actions/schedule.md#add-an-event-to-my-schedule) | Adds one event to the person's Schedule as an Only me event: nobody else sees it, nobody is invited, and a team schedule is never touched (if the person shares when they are busy, others see only that they are busy then). |
| Files | [`files.list.v1`](app-actions/files.md#list-workspace-files) | Lists one folder and marks blocked credential paths. |
| Files | [`files.read.v1`](app-actions/files.md#read-a-workspace-file) | Reads one file of the workspace: its text, or the rows of a csv file. |
| Files | [`files.search.v1`](app-actions/files.md#search-workspace-files) | Finds workspace paths by name or text within bounded depth and byte budgets. |
| Files | [`files.write.v1`](app-actions/files.md#write-a-workspace-file) | Writes text to a file, a new one or one that is there, and keeps the version before unless told otherwise. |
| Recipes | [`recipes.list.v1`](app-actions/recipes.md#list-recipes) | The recipes in this workspace: built-in ones and your own, with their inputs, steps, prompt, apps and mode. |
| Recipes | [`recipes.run.v1`](app-actions/recipes.md#run-a-recipe) | Runs a recipe's steps with the given inputs. |

## Every app

| App | What it is | Actions |
| --- | --- | --- |
| [Agent](app-actions/agent.md) | Mini's built-in agent. | 38 |
| [Articles](app-actions/articles.md) | One calm place to read: new posts from the sites you follow, and pages you save to read later, with their pictures, also without a connection. | 2 |
| [Belongings](app-actions/belongings.md) | Remembers what you own: where it is, its serial number and warranty, and who borrowed it. | 25 |
| [Bills](app-actions/bills.md) | See which subscriptions and bills come out next, what they cost in a year, and when to cancel before they renew. | 28 |
| [Board](app-actions/teamboard.md) | Your organisation's shared task board. | 20 |
| [Browser](app-actions/browser.md) | Tabs in Mini's sidebar, snooze, groups, private browsing, reader mode and find. | 50 |
| [Canvas](app-actions/canvas.md) | A shared board for sketching with your team: rectangles, ellipses, text and frames, with everyone's cursors, selections and drags live. | 10 |
| [Capital](app-actions/capital.md) | Plan and review your hours privately. | 23 |
| [Car and bike](app-actions/vehicles.md) | For the car, scooter or bike at home: fill-ups and how far a litre goes, work done and what it cost, and which papers run out next. | 14 |
| [Check-ins](app-actions/checkin.md) | Agree on check-in days and on questions of your team’s own, share project check-ins, reply to them, see what is in the way and who is helping, ask a teammate about a blocker and get a one-press answer, bring it to a meeting so that everyone sees where it will be talked about, turn a blocker into a task, hand over what is yours before you are away, not wait for whoever is away, go round them together, and sign off a release. | 12 |
| [Chores](app-actions/chores.md) | Remembers when you last did the things that come round again, and says what is due. | 22 |
| [Cookbook](app-actions/cookbook.md) | Keep the dishes you cook, plan a few dinners for the week, and get one shopping list out of it. | 30 |
| [Countdowns](app-actions/countdowns.md) | How long until a day comes, and how long it has been since another: an exam, a wedding, the day you stopped smoking. | 6 |
| [Dashboard](app-actions/dashboard.md) | Your start page: ask the agent, see what needs you, and add widgets from your apps or build your own. | 6 |
| [Editor](app-actions/editor.md) | A small code editor for your workspace folder: file tree, tabs, quick open, find in files, Markdown preview, diff, and Explain, Review or Fix a selection with the agent. | 8 |
| [Files](app-actions/files.md) | Browse, search, preview, copy and move workspace files. | 46 |
| [Flashcards](app-actions/flashcards.md) | Learn words, names and facts with cards that come back when it is time. | 25 |
| [Focus](app-actions/focus.md) | A calm focus timer. | 15 |
| [Habits](app-actions/habits.md) | Keep a few things you want to do regularly, tick them when they are done, and see how it is going. | 19 |
| [Invoices](app-actions/invoices.md) | Write an invoice in a minute, print it or save it as a PDF, and see who still has to pay. | 18 |
| [Keep in touch](app-actions/keepintouch.md) | Remembers the people who matter to you: their birthdays, when you last talked, and the small things worth remembering. | 22 |
| [Moldable](app-actions/moldable.md) | For people who write a little code: run a small script, look at what comes out as tables, lists and charts, add views of your own, keep findings in linked notebook pages, and check them with examples. | 6 |
| [Notes](app-actions/notes.md) | Write notes, to-do lists and ideas. | 44 |
| [People](app-actions/people.md) | Your own contacts, kept on this device. | 1 |
| [Platform tools](app-actions/platform.md) | Lets your agents use what Mini itself can do: read a web address, run a program, look at git, save small notes, ask a model, shorten a long text, read the activity log, see what your team keeps and says about its items, set reminders, arrange your command bar and show you a list to pick from there. | 83 |
| [Portal](app-actions/portal.md) | Your organisations on a Mini portal: messages, people, workspaces, requests, and for admins members, policies, catalog, approvals, devices and audit. | 3 |
| [QR codes](app-actions/qrcodes.md) | Makes a QR code from a link, some text, your Wi-Fi, a contact or a UPI payment. | 6 |
| [Reader](app-actions/reader.md) | Read PDFs in light, dark or sepia, or as plain text that fits a small screen. | 21 |
| [Recipes](app-actions/recipes.md) | Reusable tasks for Notes, Browser, Terminal, Editor and the Board. | 27 |
| [Remote](app-actions/remote.md) | Buttons for the app you are using, in a bar under your work: run its quick actions, answer what needs you, follow live activity, and connect a phone to control Mini from anywhere. | 2 |
| [Schedule](app-actions/schedule.md) | The week of your workspace or project, shared with your team: meetings, brainstorms, build sessions and reviews at their real times, who is coming, what to talk about and what came of it, repeating events and whose turn it is to lead them, live sessions in Mini, and what comes next. | 23 |
| [Shared costs](app-actions/sharedcosts.md) | Write down who paid what in a group, and see who owes whom with the fewest payments. | 35 |
| [Spending](app-actions/spending.md) | Write down what you spend in a few seconds, and see where the month's money goes. | 21 |
| [System Monitor](app-actions/sysmon.md) | How much memory, processor and disk space Mini itself uses: a sidebar and Dashboard widget and a Diagnostics page in Settings that you can copy for support. | 5 |
| [Tables](app-actions/tables.md) | Open Excel (.xlsx) and CSV files from your workspace as tables and ask them something in plain words: what was spent on each category, how many orders each month. | 16 |
| [Terminal](app-actions/terminal.md) | Real shells in Mini with tabs, split panes, profiles, snippets and shell integration. | 12 |
| [Tests](app-actions/testing.md) | Send a request to a web API, read the answer, and turn what you see into checks that pass or fail. | 1 |
| [Text tools](app-actions/texttools.md) | Tidy, sort, count, compare and change a longer text, and see the result at once. | 3 |
| [Trips](app-actions/trips.md) | The plan, the bookings and the packing list of each trip, together in one place. | 30 |
| [Vault](app-actions/vault.md) | Keep logins, API keys and private notes locked on this computer, make strong passwords, and get your 2FA codes. | 1 |
| [Voice](app-actions/voice.md) | Talk to Mini, and have it read to you. | 5 |
| [Watch and read](app-actions/watchread.md) | One list for the films, series, books, podcasts and games people tell you about. | 12 |
| [Workouts](app-actions/workouts.md) | Write down your sets, runs and other exercise in seconds, see what you did last time beside today, and look back at how each exercise is going. | 32 |

## Apps made in Builder

An app someone made in Mini's Builder offers its own records. For each list it keeps, such as `books`, it has five actions with the app's own first word: `<app>.books.list.v1` (reads, with a filter for each field, `sort`, `limit` and `skip`; answers `{ items, total }`), `<app>.books.add.v1`, `<app>.books.update.v1`, `<app>.books.remove.v1` and `<app>.books.import.v1`. Their fields are in the manifest, because only that app has them. A connected agent finds them with `mini_list_actions`.

## What is not here

Widgets, launcher screens, what is behind a Labs switch, and the actions an app keeps for itself and the person. They are in each app's manifest, and calling them from another app is refused or gives nothing. A date from another app belongs in [Schedule](dates-items.md), and what is kept about a page or a chat in [Notes](kept-items.md), without any call.
