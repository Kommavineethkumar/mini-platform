# Commands and screens in the launcher

Mini's launcher is the box a person types into to find or do anything (Mod+K). Your package can add **commands** to it: a row that runs one of your actions, opens one of your views, or answers with a **screen** right there, such as a list to search. You send data and Mini draws it, so a screen looks like Mini in every theme and none of your code runs in Mini's own window.

Use a command for something a person wants in two keystrokes. Use a view for anything they stay in.

## Add a command

Declare it in the manifest. Any package with actions or views can: an app, an add-on or a service.

```json
{
  "launcher": {
    "commands": [
      { "id": "search", "title": "Search notes", "icon": "search", "keywords": ["find note"],
        "mode": "screen", "action": "notes.launcher.search.v1" },
      { "id": "jot", "title": "Save a quick note", "icon": "plus", "mode": "run", "action": "notes.create.v1",
        "arguments": [{ "name": "text", "title": "Note", "required": true }] },
      { "id": "board", "title": "Open the board", "mode": "open", "view": "main", "input": { "tab": "board" } }
    ]
  }
}
```

| `mode` | What Return does | Needs |
| --- | --- | --- |
| `run` | Runs the action as the person, with the arguments as its input | `action` |
| `screen` | Asks the action for a screen and steps into it | `action`, with `sideEffect: "none"`: looking never changes anything |
| `open` | Opens the view, with the arguments as its params | `view` |

| Field | Notes |
| --- | --- |
| `id` | 1 to 40 characters of `a-z`, `0-9`, `.`, `_`, `-`, unique in the list. The person's alias, pin and choice to hide are kept under it, so keep it when you rename a command. |
| `title` | What it does, up to 60 characters. Start with a verb: "Search notes". |
| `subtitle?` | One more line, up to 120 characters. |
| `icon?` | A kit icon name. Without it: your app's icon. |
| `keywords?` | Up to 12 more words that find it. |
| `arguments?` | Up to three boxes beside the title: `{name, title, required?, options?}`. The value reaches the action under `name`, as the type its input schema asks for. `options` makes it a choice. |
| `input?` | Fixed input of the action, or fixed params of the view, up to 4 KB. An argument of the same name wins. |
| `default?` | `false` starts the command hidden; the person can show it. |
| `fallback?` | `true` offers the command for anything typed. See [Take what was typed](#take-what-was-typed). |

A command names only your own actions and views. Anything else is an install error that names the path, for example `launcher.commands[0].action names "x", which is not one of this package's actions`. `mini app check` and the build find the same mistakes.

A command adds no permission. The action it runs keeps its side effect, its confirmation and its approval.

### Take what was typed

Set `fallback` on a command that can do something with any words. While a person types, it stands near the end of the list with their words in it, like `Save a quick note: “buy milk”`. A press runs it with those words as its first argument.

```json
{ "id": "jot", "title": "Save a quick note", "mode": "run", "action": "notes.create.v1", "fallback": true,
  "arguments": [{ "name": "text", "title": "Note", "required": true }] }
```

- The first argument must take text, not `options`. Anything else is an install error.
- Another argument that is required is still asked for, and an action that sends or deletes still asks first.
- The list has room for six such rows in all, those the person uses most. Set it on one command, or none.

## Put your own things among the results

With `launcher.search`, what a person keeps in your app is found from the first list, without stepping in.

```json
{ "launcher": { "search": { "action": "books.find.v1", "title": "Books" } } }
```

`action` is one of your own with `sideEffect: "none"`. It is asked `{ "query": "dune" }` and answers a list, the same as a `screen` command does, so one action can serve both. Up to five rows show under `title`, which is your app's name when you leave it out. A press does the row's first action, by the same rules as on your screen. A row without actions opens your first view.

- **Who is asked.** What a person types is theirs. Your app gets nothing until they press `Look in Books for “dune”`, which steps into your search with those words. In that row's Actions menu they can choose `Always look in Books as I type`, and from then on your rows show by themselves. They can take that back in Settings › General. Apps that came with Mini are asked as the person types.
- **Who searches.** Say `search: "app"` in your answer when you did the search. Without it, Mini keeps only the rows whose title, subtitle, keywords or tags have the words.
- **Make the first action open the thing.** Return may be pressed in passing, so do not change anything there.
- **One row may add what was typed**, when you understood it: "Add to Books: Dune", with everything you made of the words in the subtitle and one of your own `local` actions as its first action (`run`, or `form` when something is missing). Let that action answer with a `message` ("Added Dune to Books.") and `undo: { action, input, title }`, one of your own actions that takes it back, and Mini says it with Undo. Such a row stands under what was found, shows its whole subtitle, and goes away while the person types on. Mini shows one for an app and at most two in all. Offer it only when the words name your app or clearly fit it.
- **Be quick.** You have 2.5 seconds, and you are asked again each time the typing stops.
- Nothing is asked while Mini is locked, or for a single letter.

## Answer with a screen

A `screen` action returns a list, a grid or a detail. This is a whole worker:

```ts
import { defineWorker } from "@mini/sdk/worker";
import type { LauncherAnswer } from "@mini/sdk";

export default defineWorker<{ "books.find.v1": { input: { query?: string }; output: LauncherAnswer } }>({
  async "books.find.v1"({ query = "" }, ctx) {
    const { value: books = [] } = await ctx.cap("storage.kv", "get", { key: "books" });
    return {
      screen: "list",
      placeholder: "Search books",
      items: books.map((b) => ({
        id: b.id, title: b.title, subtitle: b.author, icon: "book",
        tags: b.late ? [{ text: "Late", tone: "warn" }] : [],
        detail: { text: b.summary, facts: [{ label: "Pages", value: String(b.pages) }] },
        actions: [
          { do: "open", title: "Open book", view: "main", params: { book: b.id } },
          { do: "copy", title: "Copy title", text: b.title, key: "Mod+Shift+C" },
          { do: "run", title: "Give back", action: "books.return.v1", input: { id: b.id }, after: "refresh" },
        ],
      })),
    };
  },
});
```

The first action is what Return does. All of them are in the row's Actions menu (Mod+K while the launcher is open).

| `do` | What it does |
| --- | --- |
| `run` | Runs one of your actions. `after`: `close` (default), `stay`, `refresh` (asks for the screen again, as many pages of it as are shown) or `back` |
| `form` | Shows the form Mini draws from one of your actions' input schema, filled with `input`. Same `after` |
| `screen` | Steps into another screen of yours. The action needs `sideEffect: "none"` |
| `open` | Opens one of your views with `params` |
| `copy` | Copies `text` |
| `insert` | Types `text` where the person was; copies it when there is no such place |
| `link` | Opens an `https://`, `http://` or `mailto:` address, or a shared item by its link (`mini://open?app=…&item=…`). Unless your app came with Mini, the launcher first shows the whole address and asks |

An action may also have an `icon`, a `key`, `tone: "danger"` and a `section` it is listed under. Mod+K, Mod+Enter and Mod+1 to 9 are Mini's, and Mod+P on a list with a filter.

### List or grid

- **`items`**, or **`sections`** of `{title?, items}`. Up to 200 items in one answer.
- An item has an `id` and a `title`, and may have a `subtitle`, an `icon` (or a `mark`, such as an emoji, a `color`, `#rrggbb`, or an [`image`](#pictures)), up to three `tags`, `keywords` and a `detail` that shows beside the list.
- **`layout: "grid"`** draws tiles instead of rows, for things people know by sight.
- **Searching.** Mini filters what you sent. With `search: "app"` you do it: your action is asked again with `query`, shortly after the person stops typing. Use it when you hold more than you can send.
- **More.** Give `next` (any string) when there is more. Your action is asked again with it as `cursor` when the person reaches the end. That answer only adds rows; the title, the filter and the rest stay as the first one said.
- **`empty`** `{title, text?, icon?, action?}` is what shows when you have nothing to list. The one `action` is a button, and what Return does:

```ts
empty: { title: "No books yet", text: "Books you add show here.", icon: "book",
  action: { do: "form", title: "Add your first book", action: "books.add.v1", after: "refresh" } }
```

### A filter

One choice beside the field, such as which shelf. The person opens it with a press or Mod+P. Your action is asked again with the chosen `value` as `filter`, beside `query` and `cursor`, and it stays while they type and after a refresh. So add `filter` (a string) to the action's `input` schema, and say in `value` which one is in use:

```ts
const shelves = [{ value: "all", title: "All shelves" }, { value: "read", title: "Read" }];
return {
  screen: "list", search: "app",
  filter: { title: "Shelf", options: shelves, value: shelves.some((s) => s.value === filter) ? filter : "all" },
  items: find(query, filter).map(bookItem),
};
```

Up to 20 options. A later answer without a `filter` keeps the last one.

### Detail

`{screen: "detail", heading?, image?, alt?, text?, markdown?, facts?, actions?}`: something to read and a short table of facts. A row's `detail` takes the same `image`, `alt`, `text`, `markdown` and `facts`.

- **`text`** is text. Line breaks are kept, nothing is markup.
- **`markdown`** is text with headings, lists, to-dos, quotes, code, tables, bold and italic, up to 20,000 characters like `text`. It is words only: HTML shows as it is written, a picture shows as its description, and a link shows its words and its address but cannot be pressed. To open one, add a `link` action.

```ts
detail: { markdown: `## ${book.title}\n\n- [x] Bought\n- [ ] Read\n\n> ${book.quote}`, facts: [{ label: "Pages", value: "412" }] }
```

### Pictures

`image` on an item stands in for its icon, on a row and on a tile. On a detail it stands over the words and needs `alt`: what it shows, for a person who cannot see it. A picture is sent in the answer itself, never as an address to fetch: `data:image/png;base64,…`, or `jpeg`, `webp` or `gif`.

```ts
{ id: book.id, title: book.title, image: book.thumb,
  detail: { image: book.cover, alt: `The cover of ${book.title}`, markdown: book.summary } }
```

Each is at most 100 KB and 1024 pixels a side, and all of them count toward the 512 KB of the answer. So send thumbnails of a few KB on rows, and use `next` for more.

### Stay current

`refreshEvery` on a list or a detail asks your action again every so many seconds, from 5 to 300, while the person is looking at it. The pages, the selected row and the scroll stay where they were. It stops when the launcher closes, the window is hidden, Mini locks or another step is on top, and a refresh that fails changes nothing.

```ts
return { screen: "detail", heading: `${left} min left`, refreshEvery: 30, actions };
```

Pick the longest time that is still right: each asking runs your action, and shows in Activity.

### Rules

- An answer has 10 seconds and 512 KB.
- A malformed item is left out; the rest shows. A malformed screen shows an error with your app's name.
- Every action on a screen may name only your own actions and views. Mini checks again when it is pressed.
- A locked Mini shows no screens of apps.

## Test it

A screen is a plain object, so test the action like any other and check its shape. `checkLauncherScreen` returns `null`, or a sentence that names the first problem:

```ts
import { checkLauncherScreen } from "@mini/sdk";

expect(checkLauncherScreen(await worker["books.find.v1"]({}, ctx))).toBeNull();
```

Notes is a complete example: `launcher` in `apps/notes/manifest.json`, `apps/notes/src/launcherScreen.ts` and `apps/notes/test/launcher.test.ts`. Board has a filter, and Schedule and Focus stay current, in the same places.

## What the person changed, and the agent

A person can give any row an alias, pin it or hide it, and have commands of their own: ask the agent something, run an action, open a view, open an address, or several of these in order. All of it is one setting, for all of their windows.

Mini's agent can do it for them ("add a command to my launcher that…", "pin…", "hide…"), and so can an outside agent, with four actions of the Platform tools app:

| Action | What it does |
| --- | --- |
| `platform.launcher.get.v1` | Reads the setting and lists the commands apps add, with their row ids |
| `platform.launcher.update.v1` | Makes up to 50 changes, all or none |
| `platform.launcher.open.v1` | Shows the launcher at a row, or with text typed in it. It never runs anything |
| `platform.launcher.show.v1` | Shows [a list to pick from](#show-a-list-to-pick-from). Nothing runs until the person presses a row |

An app does the same with the capability [`shell.launcher`](capabilities.md#shelllauncher):

```ts
await ctx.cap("shell.launcher", "update", {
  changes: [
    { do: "command", command: { id: "standup", title: "Write my standup", do: "ask", prompt: "Write my standup from today's notes. {input}" } },
    { do: "alias", row: "own:standup", alias: "su" },
    { do: "pin", row: "launch:dev.example.books/find", at: 0 },
  ],
});
```

| `do` | Fields |
| --- | --- |
| `alias` | `row`, `alias`: one word of up to 20 characters, or `null` to remove it |
| `hide`, `show`, `unpin` | `row` |
| `pin` | `row`, `at?` (0 is first). Up to nine pins |
| `command` | `command`: adds it, or replaces the one with its `id`. It needs an `id`, a `title` and one of `do: "ask"` with `prompt`, `do: "run"` with `action` and `input?`, `do: "open"` with `app`, `view?` and `params?`, `do: "link"` with `url`, or `do: "steps"` with `steps`. `{input}` in a prompt or an address is what the person types; `asks` gives a command boxes of its own (below) |
| `remove` | `id` of a command |

An app or an agent cannot `show` the row `launch:<app>/*`, which stands for an app's own things among the results: only the person lets an app see what they type.

A row id is `launch:<app>/<command>`, `action:<action id>`, `app:<app id>`, `view:<app id>/<view id>`, `page:<page id>`, `command:<command id>` or `own:<id>`.

**A command that an app or an agent makes is not the person's yet.** Mini keeps who made it. The first time the person uses it, Mini shows exactly what it will do and asks, and asks again after a change. The action it runs keeps its own confirmation and approval as well.

Because a person's alias, pin and choice to hide are kept under a command's `id`, keep the `id` when you rename a command.

### A command that asks

```ts
{ id: "quick-event", title: "Quick event", do: "run", action: "schedule.event.create.v1",
  asks: [{ key: "what", title: "What" }, { key: "day", title: "Day", kind: "day" }, { key: "at", title: "Time", kind: "time", optional: true }],
  input: { title: "{what}", date: "{day}", time: "{at}" } }
```

- Up to 3 questions. The person answers in boxes beside the command's name, or types it all at once: "quick event lunch friday 1pm".
- `kind` is `day`, `time` or `number`; without it the answer is plain text. `options` gives choices to pick from.
- `{key}` in any text of the command becomes the answer. A day goes to your action as `YYYY-MM-DD` and a time as `HH:MM`; `{day.words}` is the way a person writes it.
- `{today}`, `{tomorrow}` and `{time}` need no question. A field that holds only an answer left empty is left out.

### A command with several steps

```ts
{ id: "start", title: "Start my day", do: "steps", steps: [
  { do: "open", app: "dev.mini.calendar" },
  { do: "run", action: "lists.item.add.v1", input: { text: "Water the plants" } },
  { do: "ask", prompt: "Plan my day around {input}" },
] }
```

- 2 to 8 steps, each one of the four things a command can do. Steps hold no steps, and `ask` can only be the last.
- People watch the steps as they are done, can stop after the one that is going, and can take all of it back when every action that changed something answered with its `undo`. When your app asks them for permission during its step, the run says it waits and goes on once they answer. When one fails, they can try again from that step.
- Every `{input}` is the one text the person types. Every step may use the answers to `asks`.
- `{step1.id}` is what the first step's action answered under `id`, so a later step can use what an earlier one made. Answer with an `id` and a `title`, and describe them in your action's `output`, and people can pick them for the next step by name.
- Answer with an `undo` and Undo takes your step back with the rest.
- An action that sends or deletes asks, and one that lacks something shows its form, before the first step is done. A no leaves nothing half done.
- Then the launcher closes and the steps run in order. It stops at the first that fails, is refused or waits for approval, and says in one line what was done and what was not.
- The person can change every part of it on the page Your commands.

## Show a list to pick from

The op `show` steps into a list you send, for "give me three options" and the like:

```ts
await ctx.cap("shell.launcher", "show", {
  title: "Three ways to start",
  note: "All of them take under an hour.",
  items: [
    { title: "Read the brief", subtitle: "12 pages", detail: "What it covers…", command: { do: "open", app: "dev.example.books", view: "main", params: { book: "brief" } } },
    { title: "Ask for a summary", section: "With the agent", command: { do: "ask", prompt: "Sum up the brief" } },
    { title: "Copy the address", command: { do: "copy", text: "12 Main Street" } },
  ],
});
```

| Field | Notes |
| --- | --- |
| `title`, `note?` | One line each, up to 60 and 300 characters |
| `items` | 1 to 50, at most 128 KB in all: `title` (120), `subtitle?` (200), `icon?`, `section?` (60), `detail?` (text beside the list, 4,000) and `command` |
| `command` | What a press does: what a command of the person's own can do, `steps` too, or `do: "copy"` with `text` |

- **Nothing runs until the person presses a row**, and you are not told what they picked.
- `copy`, and `open` without `params`, act at once. Everything else first shows in full what it does, every time; `open` with `params` too, because a view may act on them.
- The head says who sent it. Mini writes that, not you.
- The list is not saved. "Keep in my launcher" in a row's Actions menu makes a command of the person's own from it.
- It comes up in front of the person, so send one only when they asked for it. Nothing shows while Mini is locked.

## Other ways into the launcher

- Every action and view you declare is already a row, under your app's name. Add a command when a better title, an argument or a screen helps.
- An add-on can also give one of its own actions a better name with [`palette.commands`](kinds.md#commands-in-the-palette). A command here is a row of its own and takes arguments.
