# Commands and screens in the launcher

Mini's launcher is the box a person types into to find or do anything (Mod+K). Your package can add **commands** to it: a row that runs one of your actions, opens one of your views, or answers with a **screen** right there, such as a list to search. You send data and Mini draws it, so a screen looks like Mini in every theme and none of your code runs in Mini's own window.

Use a command for something a person wants in two keystrokes. Use a view for anything they stay in. And let people [find your things](#let-people-find-your-things) by typing their names, without a command first.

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

A command names only your own actions and views. Anything else is an install error that names the path, for example `launcher.commands[0].action names "x", which is not one of this package's actions`. `mini app check` and the build find the same mistakes.

A command adds no permission. The action it runs keeps its side effect, its confirmation and its approval.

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
| `link` | Opens an `https://`, `http://` or `mailto:` address. Unless your app came with Mini, the launcher first shows the whole address and asks |

An action may also have an `icon`, a `key`, `tone: "danger"` and a `section` it is listed under. Mod+K, Mod+Enter and Mod+1 to 9 are Mini's.

### List or grid

- **`items`**, or **`sections`** of `{title?, items}`. Up to 200 items in one answer.
- An item has an `id` and a `title`, and may have a `subtitle`, an `icon` (or a `mark`, such as an emoji, or a `color`, `#rrggbb`), up to three `tags`, `keywords` and a `detail` that shows beside the list.
- **`layout: "grid"`** draws tiles instead of rows, for things people know by sight.
- **Searching.** Mini filters what you sent. With `search: "app"` you do it: your action is asked again with `query`, shortly after the person stops typing. Use it when you hold more than you can send.
- **More.** Give `next` (any string) when there is more. Your action is asked again with it as `cursor` when the person reaches the end.
- **`empty`** `{title, text?}` is what shows when there is nothing.

### Detail

`{screen: "detail", heading?, text?, facts?, actions?}`: text to read and a short table of facts. Text is text. Line breaks are kept, nothing is markup.

### Rules

- An answer has 10 seconds and 512 KB.
- A malformed item is left out; the rest shows. A malformed screen shows an error with your app's name.
- Every action on a screen may name only your own actions and views. Mini checks again when it is pressed.
- A locked Mini shows no screens of apps.

## Let people find your things

A person types "rent" and expects the bill, whatever app it is in. Say which of your actions answers a search, and the launcher lists what it finds under **In your apps**, with your app's name and icon:

```json
{
  "launcher": {
    "search": { "action": "books.find.v1" }
  }
}
```

The action is one of your own, with `sideEffect: "none"`, and it answers a **list** like any screen. A "Find a book" screen can be both: name the same action twice. The launcher uses three things of a row:

| Field | What the launcher does with it |
| --- | --- |
| `title`, `subtitle` | Shows them. The second line starts with your app's name |
| `keywords` | Up to 12 more words the thing is found by: an author, a place, a serial number. Not shown |
| `actions` | Its first `open` action, with a view of yours and `params` of up to 4 KB, is where the row goes. A row without one is left out |

Everything else on the row (icons, tags, the detail, other actions) belongs to your screen. A row in the search can only open.

**When it is asked.** After two letters, a moment after the person stops typing, with `{ query }`. Answer everything you have or only what fits, up to 200 rows. Mini lists a row when every word typed is in its title or its keywords. So when you search in longer text, put the words that matched in `keywords`. Mini shows at most three things of one app and eight in all.

**Be quick.** An answer has 1.5 seconds. A slow app is left out and named, and nobody waits for it. Read a list you keep, not the network.

**Before a row opens**, your action is asked again with `{ query, id }`: the row's title and its `id`. Answer that one thing, and Mini opens the `params` it has now. Leave it out when it is deleted, and Mini says it is gone. An action that lists everything needs no code for this. One that filters by `query` should look at `id` first, because the thing may have a new name.

```ts
async "books.find.v1"({ query = "", id }, ctx) {
  const { value: books = [] } = await ctx.cap("storage.kv", "get", { key: "books" });
  const found = id ? books.filter((b) => b.id === id) : books;
  return {
    screen: "list",
    items: found.slice(0, 200).map((b) => ({
      id: b.id, title: b.title, subtitle: b.author, keywords: [b.author],
      actions: [{ do: "open", title: "Open book", view: "main", params: { book: b.id } }],
    })),
  };
},
```

Your view reads `params` when it opens and again when it is open already (`mini.onViewParams`).

**What stays out.** Leave out what is not for other eyes: keys, codes, anything a person marked private. When the same action is also your own screen, give such a row `private: true`: your screen shows it, the search never does. The launcher asks only apps that are on in the workspace in front, and none while Mini is locked.

`checkLauncherSearch` returns `null`, or a sentence that names the first row that would not show:

```ts
import { checkLauncherSearch } from "@mini/sdk";
import manifest from "../manifest.json";

expect(checkLauncherSearch(await worker["books.find.v1"]({ query: "emma" }, ctx), manifest)).toBeNull();
```

Cookbook (`apps/cookbook`) filters itself and answers by `id`. Flashcards (`apps/flashcards`) lists its decks and lets Mini filter.

## Test it

A screen is a plain object, so test the action like any other and check its shape. `checkLauncherScreen` returns `null`, or a sentence that names the first problem:

```ts
import { checkLauncherScreen } from "@mini/sdk";

expect(checkLauncherScreen(await worker["books.find.v1"]({}, ctx))).toBeNull();
```

Notes is a complete example: `launcher` in `apps/notes/manifest.json`, `apps/notes/src/launcherScreen.ts` and `apps/notes/test/launcher.test.ts`.

## What the person changed, and the agent

A person can give any row an alias, pin it or hide it, and make commands of their own: ask the agent something, run an action, open a view or open an address. All of it is one setting, for all of their windows.

Mini's agent can do it for them ("add a command to my launcher that…", "pin…", "hide…"), and so can an outside agent, with three actions of the Platform tools app:

| Action | What it does |
| --- | --- |
| `platform.launcher.get.v1` | Reads the setting and lists the commands apps add, with their row ids |
| `platform.launcher.update.v1` | Makes up to 50 changes, all or none |
| `platform.launcher.open.v1` | Shows the launcher at a row, or with text typed in it. It never runs anything |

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
| `command` | `command`: adds it, or replaces the one with its `id`. It needs an `id`, a `title` and one of `do: "ask"` with `prompt`, `do: "run"` with `action` and `input?`, `do: "open"` with `app`, `view?` and `params?`, or `do: "link"` with `url`. `{input}` in a prompt or an address is what the person types |
| `remove` | `id` of a command |

A row id is `launch:<app>/<command>`, `action:<action id>`, `app:<app id>`, `view:<app id>/<view id>`, `page:<page id>`, `command:<command id>` or `own:<id>`.

**A command that an app or an agent makes is not the person's yet.** Mini keeps who made it. The first time the person uses it, Mini shows exactly what it will do and asks, and asks again after a change. The action it runs keeps its own confirmation and approval as well.

Because a person's alias, pin and choice to hide are kept under a command's `id`, keep the `id` when you rename a command.

## Other ways into the launcher

- Every action and view you declare is already a row, under your app's name. Add a command when a better title, an argument or a screen helps.
- An add-on can also give one of its own actions a better name with [`palette.commands`](kinds.md#commands-in-the-palette). A command here is a row of its own and takes arguments.
