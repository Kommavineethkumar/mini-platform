# Top-bar actions and widget privacy

Two small features that make an app feel at home in Mini: a few **actions in the top bar** that follow the app the person is using, and **privacy levels** for widgets so a private list does not appear on a shared screen or the lock screen.

## Top-bar actions

When the person focuses your app, Mini shows up to five of your actions as a small strip in the top band, next to the status items. Focus another app and the strip changes to that app's actions. They are fixed, predictable buttons, not notifications: the island is for things that happen to the person, the strip is for things the person does.

```json
{
  "actions": [
    { "id": "notes.new.v1", "title": "Start a new note", "sideEffect": "local", "handler": "ui",
      "input": { "type": "object", "properties": {} }, "output": { "type": "object" } }
  ],
  "topbar": {
    "actions": [
      { "id": "new", "title": "New note", "icon": "plus", "action": "notes.new.v1" },
      { "id": "search", "title": "Search", "icon": "search", "action": "notes.search.open.v1", "default": false }
    ]
  }
}
```

| Field | Notes |
| --- | --- |
| `id` | Unique within `topbar.actions`; lowercase letters, digits, `.`, `_`, `-`. Not the action id: the strip keeps the person's choices under it. |
| `title` | The label and tooltip, 1 to 40 characters. |
| `icon` | A kit icon name (`plus`, `search`, `reader`...). |
| `action` | One of **your own** actions. A name that is not yours is an install error that names the path, for example `topbar.actions[1].action names "x", which is not one of this app's actions`. |
| `input?` | A fixed input object passed to the action. |
| `confirm?` | Up to 140 characters. When set, pressing asks first and shows this text. |
| `shortcut?` | `Mod+Shift+K`: at least one modifier and one key. `Mod` is Command on a Mac and Control elsewhere. Works while your app is focused. |
| `default?` | `false` starts the action hidden; the person can show it from the strip's Customize list. |

At most 12 actions are declared, and five show at once. The rest wait behind **More**; a narrow window shows fewer. The person can hide, reorder and reset your actions from the strip's menu; the choice is stored per app id (`topbar.actions.<appId>`), so it survives a restart and a reinstall.

Pressing an action goes through the same path as any other: the dispatcher runs it as the person, so rules, side-effect classes and requests apply.

- A `destructive` or `external` action **always asks first**, with `confirm` as the text when you wrote one.
- If the action needs input the strip cannot provide (a required field not in `input`), Mini opens your main view instead and passes `topbarAction` in the view params.
- A `handler: "ui"` action runs in your open view. Register it with `mini.handle(actionId, fn)`; if no view of yours is open, Mini mounts one hidden to answer.
- The strip is hidden while Mini is locked, and every button can be reached with the keyboard (arrow keys move along the strip; Enter or Space presses).

To see how a manifest will look, the Builder and your tests can call `topbarStripModel(manifest, stored?)` from `@mini/types/topbar`. It returns what is `visible`, what is behind `more` and what starts `hidden`.

## Widget privacy

A widget can end up in places other than the person's own screen. Mini calls each place an **audience** and decides how much of the widget to draw there.

Declare how sensitive the widget is:

```json
"widgets": [
  { "id": "agenda", "title": "Today", "action": "cal.widget.today.v1", "privacy": "private" }
]
```

`privacy` is `public`, `private` or `secret`. A widget without it counts as `private`.

| Audience | public | private | secret |
| --- | --- | --- | --- |
| The person, Mini unlocked | full | full | full |
| Presenting mode on | full | redacted | glance |
| Lock screen (setting "Hide private details", the default) | full | redacted | glance |
| Island and top bar | glance | glance | glance |
| Team dashboard | full | redacted | hidden |

The levels are:

- **full**: everything, with working buttons (not while locked).
- **redacted**: the structure and counts, what you marked as not private, and a bar where something private was. No buttons.
- **glance**: only `glance`, a short text of up to 24 characters with an optional icon and tint.
- **hidden**: nothing.

Mark what is private in the data your action returns:

```ts
return {
  kind: "list",
  glance: { text: "3 today", icon: "cal", tint: "accent" },
  items: [
    { title: "Dentist 3pm", subtitle: "Dr Rao", private: true },   // a bar when redacted
    { title: "Team standup", private: false },                        // stays visible
  ],
};
```

`private: true` on the top level hides all of the body. If a non-public widget marks nothing at all, the whole output is redacted: unmarked data is treated as private. As soon as you mark something, you have said what you meant and the rest shows.

Three settings and a policy shape this:

- **Presenting**: a switch in the top band and under Settings › Privacy and security › Privacy and data (`privacy.presenting`).
- **Widgets on the lock screen**: `privacy.widgetsWhenLocked` is `redact` (default), `hide` or `show`. `show` draws private widgets in full, but never secret ones, and buttons stay off.
- **Organization policy** `dashboard.audience.person`, `.locked`, `.presenting` and `.team` set a ceiling for each audience: `full`, `redacted`, `glance` or `hidden`. A ceiling only lowers a level. The host enforces it. `dashboard.proactive` (`on` or `off`) switches widget suggestions off for the whole organization.

### Rows you publish to the sidebar

Rows follow the same rules. A Notes row that names a pinned note should not be readable on a shared screen. Say so in two places, both optional:

```json
"capabilities": [ { "id": "shell.sidebar", "reason": "Show your pinned notes", "privacy": "private" } ]
```

`privacy: "private"` on the capability means the rows of this app hold private data, so every row you do not mark is treated as private. Without it, unmarked rows are public (what every app did before). Mark single rows when you need to:

```ts
await mini.sidebar.set([
  { id: "n1", kind: "item", title: "Salary review" },                       // private: the app said so above
  { id: "n2", kind: "item", title: "Shopping list", private: false },      // may show
]);
```

While Presenting is on or Mini is locked, a private row shows a neutral placeholder ("Private item", "Private tab"...) with no subtitle, address, icon, thumbnail, group name, actions or trend line. Whether it counts as a person's own row is unchanged: clicking it still opens it. With `privacy.widgetsWhenLocked` set to `hide`, private rows are not drawn on a locked Mini at all, and the organization's `dashboard.audience.*` ceilings apply as they do to widgets. `redactSidebarEntry` in `@mini/types` is the function; the Rust twin and the shared cases are `mini_contract::sidebar_privacy` and `sdk/js/contract/sidebar-privacy.cases.json`.

### Drawing widgets yourself

If your app draws other apps' widget data (like the Dashboard), pass every output through the shared function before drawing it:

```ts
const r = mini.redactWidget(data, widget.privacy, "dashboard");   // or redactWidgetOutput from "@mini/types/redaction"
// r.level: "full" | "redacted" | "glance" | "hidden"
// r.data at full and redacted, r.glance at glance, r.interactive: enable buttons only when true
```

`mini.audience` has the current audience and the `audience` event fires when it changes. In Rust the same function is `mini_contract::redaction::redact_widget_output`. Both run the shared cases in `sdk/js/contract/widget-redaction.cases.json`, so they cannot drift.
