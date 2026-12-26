# Widgets: where they go and what they cost

A **widget** is a small, live view of your app that Mini draws itself: a list of recent notes, a number, a short chart. It is data, not a frame. Your app returns [`WidgetData`](integrating.md#widgets-on-the-dashboard); Mini draws it in the sidebar, on the Dashboard or (for an administrator) in a team layout. Twenty widgets of one app load no iframe, and they keep showing data when your views are closed.

Use a widget for something worth a glance. Use a [status line](surfaces.md) for one line of text, and a view for anything the person works in.

## Declare one

```json
{
  "actions": [
    { "id": "notes.widget.recent.v1", "title": "Show recent notes in a widget", "sideEffect": "none", "handler": "worker",
      "input": { "type": "object", "properties": { "limit": { "type": "integer", "minimum": 1, "maximum": 20 } } },
      "output": { "type": "object" } }
  ],
  "widgets": [
    {
      "id": "recent", "title": "Recent notes", "description": "The notes you edited last",
      "action": "notes.widget.recent.v1", "sizes": ["s", "m"], "defaultSize": "s", "refreshSec": 60,
      "placements": ["sidebar", "dashboard"],
      "preview": { "kind": "list", "title": "Recent notes", "items": [{ "title": "Meeting notes", "subtitle": "Agenda and follow-ups" }] }
    }
  ]
}
```

- **`placements`** says where the widget may go: `sidebar`, `dashboard` or `topbar`. Without it the widget is for the Dashboard only. The Widget Gallery will not place a widget where it lists no placement. In the top bar a widget is a chip with its `glance`; pressing the chip opens a card with the whole widget, its buttons and its box.
- **`preview`** is sample `WidgetData` of up to 8 KB. The Widget Gallery shows it, also for an app the person has not installed yet, so it must be static and believable. Mini never calls your action to draw a gallery card. The gallery also reads from it what a person can do in place ("Tick off, add a task") and offers that as a filter, so a preview without the `action`, `actions` or `add` your widget returns hides its best part.
- **`detail`** (`{"view": "main", "params": {}}`) opens a view of your app when the widget is clicked; **`detailAction`** names a second `none` action that returns `WidgetData` for a sheet. Give at most one.
- **`needs`** lists capabilities a run of this widget may use. It can only be a subset of what your app declares. A widget with no `needs` can use whatever the app has.

## Where the data comes from

By default the widget's `action` is run by your worker. If the data does not need code, give a **`source`** instead of an `action`, and Mini fetches it without starting your worker:

```json
{ "id": "queue", "title": "Queue length", "source": { "kv": "queue.widget" }, "placements": ["sidebar"] }
```

`source` is exactly one of `{"action": "my.action.v1"}` (one of your own `none` actions), `{"action": "other.v1", "app": "dev.other.app"}` (another app's; you need `actions.invoke`), `{"kv": "key"}` (a key of your own storage that holds `WidgetData`; you need `storage.kv`) or `{"url": "https://api.example.com/status"}` (a GET on a host you declared for `net.fetch`).

Your worker can also **push** new data when something changes:

```ts
await ctx.widgets.update("recent", await recentWidget(ctx));   // in a worker
```

A push is checked like a pulled result, accepted at most once every 5 seconds per widget, and dropped while no placement is showing the widget. It is a nudge, not a stream: keep pulling working too.

## Let people act in place

A widget is most useful when the person does not have to open your app for the small thing they came to do. Any `WidgetData` may carry:

```ts
return {
  kind: "list", title: "Due today",
  items: tasks.map((t) => ({
    id: t.id, title: t.title,
    // The icon "check" draws this button as a tick box at the start of the row.
    action: { id: "board.complete.v1", label: "Done", icon: "check", input: { id: t.id },
              done: "Marked done", undo: { id: "board.reopen.v1", input: { id: t.id } } },
  })),
  actions: [{ id: "board.today.plan.v1", label: "Plan my day", icon: "wand" }],
  add: { id: "board.create.v1", label: "Add a task", field: "title", day: "due", input: { due: today }, done: "Task added" },
};
```

- **`items[].action`** is one button for the row.
- **`items[].more`** are at most four other things to do with the row, such as "Move to tomorrow". They sit in a menu behind the row's "More" button (and a right click), so keep the one thing most people came for in `action`. Give each an `icon`, a `done` and an `undo`, offer only what the person may do with that row, and leave out what would change nothing (a row that is due tomorrow already). When a label names a time in words, say which day it is in a short `hint` ("Mon 28 Dec", at most 24 characters): it stands quietly after "Move to next week".
- **`actions`** are at most three buttons for the widget itself. The first is also offered on the widget's row in the menu bar, so put the most useful one first and keep its label to 24 characters. Pressing that row opens up to four of the widget's rows, its other buttons and its `add` box right there; rows you mark `private: true` are counted there and never named. The row cannot show what a button is about to act on, so that one should make sense on its own: "Pause", not "Done".
- **`add`** is a box to type one line into. The words go to `field` of the action's input, with `input` beside it. When your action also takes a day, name that field in `day` (`day: "due"`): "Pay rent tomorrow" then shows "Tomorrow, Fri 25 Dec" in the box and arrives as `{ title: "Pay rent", due: "2026-12-25" }`. The person can leave the day in the words with a press, and an older Mini sends the words as they are, so do not count on it. Start the label with "Add" when each line is one thing: a list pasted into such a box is offered as several ("Add 6 to the list?") and your action runs once for each, so answer with `undo` to give the person one Undo for all of them.
  Where every line has a time, name a field in `when` instead: "Water plants every Thursday" shows "Every Thursday at 9:00 AM" and arrives as `{ text: "Water plants", when: { at: "2026-12-31T09:00:00.000+01:00", timeZone: "Europe/Berlin", daily: "09:00", days: [4] } }`. `at` is always there, also for words that name no time (the next full hour, which the box says). Read it with `readWidgetWhen` from `@mini/types/widgetWhen`. For a timer name a field in `minutes`: "Pasta 9 min" arrives as `{ name: "Pasta", minutes: 9 }`. Use one of `day`, `when` and `minutes`.
- **`done`** is what Mini says once the action worked (at most 80 characters), and **`undo`** names the action that takes it back. Give `undo` for anything that makes a row disappear.

What `add` made is only known once it is made, so there the action itself says how to take it back. Answer with `undo`, the same field Mini's command bar reads:

```ts
"board.create.v1": async (ctx, { title }) => {
  const task = await create(ctx, title);
  return { task, undo: { action: "board.delete.v1", input: { id: task.id }, title: "Remove the task again" } };
},
```

Mini offers Undo beside `done` when `action` is one of your own app's actions and is not `external`. This works for buttons and tick boxes too, and there the answer's `undo` comes before the one on the button, since your action knows what was there. When the press changed nothing (it was done already), answer `undo: null`, so that Undo does not take away what was there before. Without a `done` nothing is said, so there is no Undo either.

An action may take its time (asking a model, fetching a page). After about two seconds the box clears by itself, says that it was sent, and takes the next line while yours goes on. If it fails later, Mini says why and gives the words back.

Each one names an action **your own app** declares. It runs as the person who pressed it, with the usual approvals, and the widget refreshes after it. Mini draws none of them while it is locked or Presenting. Do not offer an action that deletes something without a way back.

## Let a time count down

Say when it ends with `endsAt` (milliseconds) and Mini counts down by itself, each minute and each second in the last one, without running your action again:

```js
return { kind: "progress", subtitle: "12 min left", progress: { value: 13, max: 25, label: "12 min left" }, glance: { text: "12 min left" }, endsAt };
```

Write the words as they are now; Mini changes only the time in them. It knows "12 min left", "8 min to go" and "Next in 8 min" in `subtitle`, `caption`, `progress.label` and `glance.text`, a number in `value` with a `unit` or `subtitle` that starts with "min", and a ring whose label says the time left (`max` in minutes). A row's own words are not changed: say "until 16:00" there. Leave `endsAt` out while the thing is paused. An older Mini shows your words as you wrote them.

### Rows that count

A row with `endsAt` says how long until then in its `badge` ("12 min", "2 h 5 min", "3 days") and the time itself on its second line, before your `subtitle`; Mini keeps both right. A row with `since` counts up like a stopwatch ("3:05"). Still write `badge` as of now. Leave both out while the thing is paused, and say "Paused" in the `subtitle`.

```json
{ "id": "r1", "title": "Water plants", "subtitle": "Every Thursday", "badge": "3 days", "endsAt": 1798740000000, "private": true }
```

A tick on something that repeats finishes this one time. Answer `next: { "at": 1798740000000 }` from its action, and Mini says "Done. Next: Dec 31, 7:00 PM".

## Show how it is going

A figure says how things are now. `days` adds a small picture of the last days beside it, so a person sees in a second how it is going:

```js
return {
  kind: "metric", title: "Reading", value: 45, unit: "min", caption: "today",
  days: { text: "3 h 20 min in 7 days, usually about 2 h", from: "2026-12-18", bars: [30, 0, 45, 20, 30, 30, 45] },
};
```

- **`bars`** are how much on each day (2 to 31, from 0); **`marks`** say done or not (2 to 14): `done`, `partly`, `missed`, `off` (nothing was asked for that day) and `today` (still open). Oldest first. Give one of the two, not both.
- **`from`** is the first day, by the person's own calendar. Count in calendar days, not in 24 hours, so that a clock change moves nothing. The last one is today; when it is not (a whole month, the days ahead) say which one is in `today`, counted from 0.
- **`text`** is the picture in one sentence of at most 120 characters: "5 of the last 7 days". A screen reader says it, and it stands under the picture where there is room, so let it say what the bars do not: how this compares with what is usual.
- **`values`** (beside `bars`) is each day in your own words, one text for each bar: `["30 min", "nothing", "45 min", …]`. Pointing at a bar, or the arrow keys on the strip, says it ("Tuesday: 45 min"). Use `""` for a day that has not come yet. Marks are said by Mini ("Tuesday: done").
- A row can have `days` too (`items[].days`), on its second line. Keep that row's `subtitle` short: where both do not fit, the words stay. When the rows have their own, `days` on the widget is what the smallest card shows for all of them.
- **Leave it out when it says nothing**: a new person with no history, a single day, a thing that has no days. A row of misses helps nobody.

Mini draws the shapes and picks the colors, so nothing depends on seeing a color. An older Mini shows the widget without it.

## Let people choose what it shows

"To-dos in notes" may mean one note, "Days until" one trip. Say what there is to choose and Mini puts "Choose what it shows…" in the widget's menu, draws the sheet and keeps the answer; a widget without `options` has none of it.

```json
"options": [
  { "id": "note", "label": "Note", "kind": "choice", "choices": [{ "value": "", "label": "Every note" }], "from": "notes.widget.todoNotes.v1" },
  { "id": "days", "label": "Days ahead", "kind": "number", "default": 7, "min": 1, "max": 60 }
]
```

- At most four options, and most widgets need one. `kind` is `choice`, `number` or `switch`. The first of `choices` is what your widget shows by itself.
- **`from`** names one of your own `none` actions that lists the rest when the sheet opens: `{ choices: [{ value: "n_12", label: "Launch plan", hint: "3 open" }] }`, at most 100. It gets the widget's settings as they are, so labels can depend on the board that was chosen. An option that turns out to have only one choice is not shown. List the newest or most used first: Mini keeps your order.
- **More than a hundred?** Answer `more: true` beside `choices`. A person types to find one, and your action is asked again with the words in `find`: `{ note: "n_12", find: "goa" }`. Answer what matches, best first. Without `more` you are never asked.
- **When the choice is what the widget is** (one note, one recipe), give the option `"title": true`. The card is then called "Launch plan" and not "One note · Launch plan", so do not say the name again in a row. Only one option can have it.
- The answers are your action's input, under each option's `id`: `{ note: "n_12" }`. What was left alone is not sent. Do not list the keys in the action's own `input` schema: the command bar draws a box for each, and nobody can type a note's id. Do not name an option `url`, `href`, `path`, `cwd`, `domain` or `host`: Mini refuses undeclared keys with those names.
- **Say what was chosen** with `chosen: { text: "Launch plan" }` in your data, and Mini puts it after the title: "To-dos in notes · Launch plan". Pressing it there opens the sheet too. It is only shown where your widget is shown in full, so a private title may stand there; keep it out of `glance` and `done`.
- **When the chosen thing is gone** (deleted, over, in another workspace) answer what you show by default, with `chosen: { gone: "note" }`. Mini says so on the card and offers to choose again. A list that could not be read is an error, not something gone.
- **When there is nothing to show until something is chosen** ("One note"), let the first of `choices` say so ("None yet") and answer an `empty` with one sentence and `chosen: { ask: "note" }`. Mini adds the button "Choose a note". If the chosen note is gone, send `gone` beside it. It works in the sidebar, the top bar and on a Dashboard tile alike. When your widget has something good to show by itself, give it an option instead of making a second widget.
- **When there is nothing to choose from yet**, let `from` answer `{ choices: [], none: "Give a task a label in Board, and you can show only the tasks that have it." }`: one sentence, at most 160 characters, with the next step.
- Let `add` and the buttons follow the choice: what is typed into the to-dos of one note belongs in that note.

The same widget can be in the sidebar twice with different choices.

## Say it the way the other widgets do

A person sees your widget beside others, so the same thing has the same name everywhere. Mini's own apps use these words:

| For | Say | Not |
| --- | --- | --- |
| Something past its day | "Overdue 3 days", "Overdue 1 day", "Overdue 2 weeks" | "Was due 22 Dec", "3 d late" |
| Something for today or later | "Due today", "Due tomorrow", "Due Mon", "Due 29 Dec" | "Today", "Due Dec 29", "2026-12-29" |
| Finishing a task, a to-do, a chore, a habit | the tick "Mark done", then "Marked done" | "Done", "Tick", "Ticked in the note" |
| Another kind of finishing | its own word both times: "Mark as paid", "Marked as paid" | "Marked done" |
| The box to add one | "Add a task", "Add a to-do", "Write a note" | "New…", "Type here" |
| What waits for the person | "1 needs you", "2 need you"; when it went wrong, "1 needs a look" | "Pending", "Attention" |
| Nothing there | what is so, and the next step: "No bills yet. Open Bills to add the first one." | "Empty", "No data" |

- **The large figure** is `value` with the word for it in `subtitle` (up to 15 characters, or the smallest card drops it) or `unit`. Without them Mini counts your rows and calls them "items". Do not say the title again: "Recent files" and "3 files", not "3 recent files".
- When how many there are says nothing (four settings), send `value: ""`. Mini then draws no figure: `subtitle` stands in its place ("Your settings") and the smallest card shows your first row.
- **A row's title comes first.** Where a `badge`, a `time` or a button would cut a title, Mini moves them to the second line for the whole list, so keep them to a word or two. A row with no `icon` gets a small point; give it an icon when it has a kind.
- When the figure does **not** count your rows ("7 cards" over two decks, "14 shapes" on one board), put its word in `unit`. With a `subtitle` Mini takes it for the number of rows and adds "+5 more" under them.
- **The footer** leads somewhere the rows do not, or says something new ("Review 7 cards", "5 things to buy"). Mini counts the rows it left out, so a footer need not.
- A row has room for a title and one more thing. Leave out what is true of every row, and the time when there is a badge.
- An app that keeps numbers out on purpose (unread counts, amounts on a locked screen) keeps them out of `glance` too.

## Suggest your widget

You can ask Mini to suggest one of your widgets to the person. Mini shows it; the person decides.

```ts
const r = await mini.widgets.suggest({ widget: "recent", reason: "Your pinned notes at a glance", until: Date.now() + 3 * 24 * 3600_000 });
// r = { accepted: true } or { accepted: false, reason: "At most three suggestions a day from one app." }
```

Or declare a rule on a `widget` surface, and Mini suggests it when the rule holds:

```json
"surfaces": [
  { "id": "load-widget", "type": "widget", "widget": "load", "title": "Load",
    "relevance": { "reason": "CPU has been high for a while", "when": { "path": "$.value", "op": ">", "value": 90 } } }
]
```

`reason` is what the person reads: at most 80 characters, and no data of theirs ("CPU is high", not "Your note about the layoffs is pinned"). `when` is optional and compares one value of the widget's own `WidgetData` (`$.value`, `>`, `>=`, `<`, `<=`, `==`, `!=`); Mini reads that data only while a Suggested shelf is on screen. Without `when` the widget is suggested once.

What the person sees is the Suggested shelf at the top of the Widget Gallery and of the Dashboard, with Add, Not now (hidden for 7 days) and Don't suggest this. It is never a pop-up, and nothing is added until they press Add. Limits that Mini applies for you:

| Rule | Value |
| --- | --- |
| From one app | 3 a day and 1 an hour; the 4th in a day is dropped |
| Across all apps and Mini's own usage suggestions | 6 a day |
| On the shelf at once | 1 per app |
| Dismissed twice | dropped for good |
| Never | while Mini is locked or Presenting, or when the organization turned suggestions off (`dashboard.proactive`) |

A dropped suggestion answers `{accepted: false, reason}` in words. Suggestions are shown at glance level: only your reason, the app's name and the widget's title.

Mini also makes its own suggestions from how often an app is opened or an action is pressed. It keeps only those counts, on the person's computer: never a title, a page or a document, and nothing leaves the device. A person can switch this off under Settings › Privacy and security › Privacy and data, which also deletes the counts. When your app has no widget for something people do all the time, Mini offers "Build one", which opens the Builder with your app and the action filled in.

## Output is redacted by Mini, not by you

Mini passes every widget's output through one function before drawing it, depending on who is looking (an unlocked Mini, Presenting mode, the lock screen, a team display). Say how sensitive the widget is with `privacy` and mark private parts of the data; see [Top-bar actions and widget privacy](top-bar-and-privacy.md).

## Budgets

The host runs widgets under budgets so one widget cannot slow Mini down. They are enforced for you; design inside them.

| Limit | Value |
| --- | --- |
| Processor time per refresh | 50 ms |
| Time per refresh | 5 seconds, then the run is cut off |
| Result size | 50 KB of JSON (over it is an error, not a truncation) |
| Worker memory | 16 MB |
| All of one app's widgets | 2 % of a processor core, over a minute |

The first overrun slows the widget to one refresh every 5 minutes. The third in a row **pauses** it: the person sees "Paused: used too much" and a Resume button, and Settings › Advanced › Diagnostics lists every running widget with its measured cost. A clean run lifts the slowing. Pulls are made only while the widget is on screen.

**A large worker costs a widget more than its own work does.** Every call loads the whole of `worker.js` before your action runs: 1 ms or more for each 100 KB, and several times that on a busy machine. Keep heavy code out of its top level. When the worker is far larger than its widgets need (several hundred KB), give them one of their own: put their actions in `src/widget-worker.ts` (a default export like the worker's, importing only what a widget reads), spread it into the worker's own table (`...widgetActions`), and add `"widgetWorker": "widget-worker.js"` to the manifest's `entry`. Mini then runs your widgets' actions from that file; an older Mini goes on with `worker.js`, which has them too.

A widget is always in one of these states: loading, ok, **stale** (older than two refresh periods: the last data stays, with "Updated 14 min ago"), error (the last data stays, with how old it is and Retry; throw an `Error` whose message is a plain sentence, like "The parcel service did not answer.", and it is shown, while a program's own message is not), paused, or off (your app is not installed or is switched off; the widget keeps its place). Write `empty` data with a plain sentence for "nothing yet" instead of failing. `empty.icon` stands beside the sentence, or else your glance's icon: use `check` only when all is done, not for "Connect an account".

## Check it

`mini app check` validates `placements`, `preview`, `detail`, `source`, `needs` and `options`, with the path of the problem, and notes a widget that ships no preview. Test your widget action as a pure function from your data to `WidgetData`, and check the result with `checkWidgetData` from `@mini/sdk`; test `preview` the same way, so the gallery never shows a card Mini cannot draw.
