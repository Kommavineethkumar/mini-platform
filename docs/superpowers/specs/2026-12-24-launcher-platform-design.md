# The launcher as a platform: commands and screens from apps, a person's own set-up, and the agent

Date: 2026-12-24
Builds on: `2026-12-16-one-picker-design.md` (its calls O1 to O11 in the roadmap stand; this page adds what that one left
out: an SDK, customizing, and the agent).
Touches: `sdk/types`, `crates/mini-contract`, `crates/mini-host`, `apps/platform`, `ui/shell/src/frame`.

## 1. Intent

The launcher should work the way Raycast does: one field, a ranked list, everything by keyboard, and most of what it can do
coming from apps instead of being built in. Mini has the search, the calculator, quicklinks, snippets, clipboard history and
forms. Four things are missing:

1. **An app cannot bring a screen.** An app's actions show as rows, and its views open as panes. It cannot answer inside the
   launcher (a list to search, a detail to read) the way a Raycast extension does.
2. **A row does one thing.** Whatever else can be done with it sits in a side pane, or nowhere.
3. **A person can only pin.** No aliases, no hiding, no commands of their own, and what they set stays in one window's storage.
4. **The agent cannot help.** It can run an app's action, but it cannot see, arrange, add to or open the launcher.

## 2. What we take from Raycast, and what we do not

Taken, as ideas: commands declared by an app, with modes; up to three inline arguments; lists, grids and details that an app
fills and the launcher draws; an Actions menu on Mod+K with its own search; stepping in and out with Return and Esc; aliases
that beat ranking; favourites; hiding a command; quicklinks and prompts as commands a person makes; an agent that can use all
of it.

Not taken: its name, artwork, words, colours or code. Extensions there run their own interface code. Here an app sends
**data** and Mini draws it, as it already does for widgets (CONTRACT § 3.7): no app code runs in the launcher's window, every
app looks like Mini in every theme, and D25 ("a plugin never gets DOM access") holds.

## 3. The SDK

### 3.1 Declaring commands: the `launcher` manifest block

Any package that has actions or views (an app, an add-on, a service) may declare up to 20 commands.

```json
"launcher": { "commands": [
  { "id": "search", "title": "Search notes", "icon": "search", "keywords": ["find"],
    "mode": "screen", "action": "notes.launcher.search.v1" },
  { "id": "jot", "title": "Jot a note", "icon": "plus", "mode": "run", "action": "notes.create.v1",
    "arguments": [{ "name": "text", "title": "Note", "required": true }] },
  { "id": "open", "title": "Open the board", "icon": "kanban", "mode": "open", "view": "main" }
] }
```

| Mode | Return does | Rule |
|---|---|---|
| `run` | runs one of the package's own actions, with the arguments as input | the same path, confirm step and approval as the action's own row |
| `screen` | asks the action for a screen and steps into it | the action must have `sideEffect: "none"`: looking never changes anything |
| `open` | opens one of the package's own views, with the arguments as params | as the view's own row |

Why a block of its own and not `extends`: an app with views cannot use `extends` (it would be both an app and a plugin,
`kinds.ts`). `palette.commands` stays: it renames an add-on's action. A command here is a row of its own.

### 3.2 Answering with a screen

A `screen` action returns a `LauncherScreen`: a list (or grid) or a detail. Each item, and a detail, carries `actions`; the
first is what Return does and all of them are in the Actions menu.

```ts
return {
  screen: "list",
  placeholder: "Search notes",
  items: notes.map((n) => ({
    id: n.id, title: n.title, subtitle: n.preview, icon: "note",
    actions: [
      { do: "open", title: "Open note", view: "main", params: { note: n.id } },
      { do: "copy", title: "Copy text", text: n.text },
      { do: "run", title: "Pin note", action: "notes.update.v1", input: { id: n.id, pinned: true }, after: "refresh" },
    ],
  })),
};
```

| `do` | What it does |
|---|---|
| `run` | runs an own action, then closes, stays, refreshes or goes back (`after`) |
| `form` | steps into the form Mini draws from an own action's input schema |
| `screen` | steps into another screen of the package (`sideEffect: "none"`) |
| `open` | opens an own view |
| `copy`, `insert` | copies text, or types it where the person was |
| `link` | opens a web or mail address |

Mini filters a list itself. With `search: "app"` it asks the action again with `query` as the person types (150 ms after the
last key), and with `next` it asks for the next page. Every string is text, never markup. Sizes are bounded (§ 5).

### 3.3 For the app's own code

`LauncherAnswer` types what a screen action returns, and `checkLauncherScreen` (null when valid, else why) is for the app's tests. Both come from `@mini/sdk`.

## 4. What a person sees

- **Commands** from apps rank with everything else. A row says in one word what it is, on the right.
- **Arguments** sit in the field: choosing a command that has some puts its boxes beside its name. Return with one missing
  puts the keyboard there.
- **Actions** (Mod+K while the launcher is open, or the button at the bottom right): what this row can do, with its own search.
  For any row: its main action, pin, alias, hide, copy its link.
- **Stepping in**: a chip says where you are, the field searches there, Esc goes back one step.
- **Customizing** lives where the thing is: an alias, a pin and hiding are in the Actions menu of the row. Settings has the
  whole list, for people who look there.

## 5. Rules

1. **An app reaches only itself.** A command, and every action on a screen, may name only the package's own actions and views.
   The shell looks each one up again when it is pressed.
2. **Nothing new is allowed.** A press runs an action through the same dispatcher, as the person, with the same confirm step for
   an action that sends data out or deletes (SRC-06).
3. **Looking is free of effects.** A `screen` action must be `sideEffect: "none"`, checked at install and again on the press.
4. **Bounds.** 20 commands a package, 3 arguments, 200 items a page, 12 actions an item, 512 KB a screen, 10 s to answer.
5. **A locked Mini shows no app screens.**
6. **A malformed item is dropped, a malformed screen is an error in plain words.** The install check is strict.

## 6. Customizing, and the agent

One core setting, `launcher`, holds what a person changed: `aliases`, `hidden`, `pins` and `commands` (their own). The host
checks every write and keeps it for all of the person's windows.

A person's own command is one of: ask the agent something (a prompt, with `{input}` for what they type), run an action with fixed
input, open a view, open an address, or 2 to 8 of these as steps.

A new capability, `shell.launcher`, reaches the same thing: `get` (no effect), `update` (`local`) and `open` (no effect; it shows
a command and never runs it) and `show` (no effect; a list to pick from, never saved). Platform tools wraps the four as actions, so Mini's agent, bots, the command line and outside
agents get them under the rules and approvals every action has.

**A command an agent makes is not the person's yet.** The host, not the caller, records who made it. The first time the person
presses it, Mini shows exactly what it will do and asks. After that press it is theirs. Changing it asks again. Without this, an
agent that is asked before it deletes could leave behind a harmless-looking row that deletes when a person presses it.

## 7. Order of work

1. The contract, the checks, the helpers, the docs, and Notes as the first app that uses it.
2. The launcher: command rows, arguments, screens, the Actions menu.
3. The setting, the capability, the agent's actions, and customizing from the menu and Settings.
4. The look: one surface with the All apps sheet, places instead of tabs, no side pane, as `one-picker` describes.

## 8. Not now

Commands that refresh in the background or live in the menu bar (`background` and `surfaces` cover both), and a
store page for commands. (Results from apps in the first list came later: CONTRACT § 2 "Launcher search".) System-wide keys for a single command need the desktop app.
