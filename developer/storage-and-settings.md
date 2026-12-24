# Storage and settings

Mini gives your app three places to keep things, each for a different job:

| Where | What goes there | Who can change it | Scope |
| --- | --- | --- | --- |
| `storage.kv` | Your data: notes, totals, drafts, caches | Your code | Per app **and workspace** |
| `settings` | Options the person sets for your app | The person, in the app's settings page | Per app, per person |
| `orgSettings` | Defaults an organisation sets for everyone | Org, workspace and project admins | Org, then workspace, then project |

Files the person owns go through [`host.fs`](capabilities.md#hostfs), not storage.

## storage.kv

A key-value store in Mini's own database. No setup, no migration tool, granted automatically once you declare it.

* **Keys** are strings of 1 to 512 bytes. **Values** are any JSON up to 1 MB each.
* **Namespaced** by app and by workspace. The same key in two workspaces is two values, and one app cannot see another's keys.
* `getPrefix {prefix, limit}` returns up to 2,000 `{key, value}` pairs in one call: the usual way to read a list. `getMany {keys}` reads up to 500 named keys. `list {prefix}` returns keys only.
* The result of `get` is `{value}`, and `value` is `null` when the key does not exist. The SDK's `mini.kv.get(key)` unwraps it for you in a view; in a worker you read `.value` yourself.
* Writes are durable when the call returns. `setMany {entries}` writes several keys together or not at all, and `compareExchange` writes only if the value is still what you read.

```ts file=examples/cap-tour/src/worker.ts region=kv
// storage.kv: get returns { value }, never the bare value.
async "captour.kv.v1"(_input, ctx) {
  const cur = await ctx.cap<{ value?: number | null }>("storage.kv", "get", { key: "count" });
  const count = (cur.value ?? 0) + 1;
  await ctx.cap("storage.kv", "set", { key: "count", value: count });
  return { count };
},
```

### Shape your data for it

1. **One key per record** (`note:n_abc`) rather than one big array. Writes stay small, two writers do not overwrite each other, and a record never approaches the 1 MB limit.
2. **Prefix everything** (`note:`, `day:`, `draft:`) so `list` can find a family of keys.
3. **Keep an index only if you need one.** One `getPrefix` is fine for a notes app. If you need ordering over thousands of records, store a small index key and update it in the same action.
4. **Read it through one function** that turns stored data into a record or leaves it out, so an old or broken record never breaks the screen. `mini app new <name> --start list` writes this store for you (`src/store.ts` and `src/items.ts`).
5. **Version your data.** Put a `v` field in records. When the shape changes, read both and write the new one.
6. **Do not store secrets here.** Use a `secret` setting or the vault.

Water keeps a number per day under `day:YYYY-MM-DD` (UTC). Notes keeps one record per note under `note:<id>` and publishes the pinned ones to the sidebar.

A person can uninstall your app and choose to delete its data, or reinstall later; design for the data being gone ("No notes yet") rather than assuming it is there.

### Agent storage in the Browser is not your storage

The Browser also keeps a small notebook per web site for agents: **agent storage**. It is the Browser's own data, kept under the Browser's keys in its own `storage.kv`. Your app cannot read it with `storage.kv`, and you do not use it for your app's data. It exists so an agent (Mini's Agent or one connected from outside) can remember something about a site between tasks, through four Browser actions: `browser.agent_storage.get.v1`, `set.v1`, `remove.v1` and `list.v1`.

If your app calls those actions (with `actions.invoke`, see [Capabilities](capabilities.md)), the rules are the Browser's:

* One notebook per site (scheme, host and port), shared by every agent. A call works through a tab on that site, so it needs an agent tab or one the person agreed to, and it never returns another site's entries. `scope: "page"` narrows an entry to one path.
* Page scripts cannot see it.
* A private tab has none: the call is refused, and the Browser shows and counts nothing for one.
* Keys up to 128 characters, values up to 64 KB of JSON, 512 KB for one site. A write past the room is refused.
* The person sees it, removes one entry or clears a site in the Browser's **Agent storage** view (page menu, below Inspect Element; toolbar menu; command bar; ⌥⌘K or Ctrl+Alt+K), and can delete all of it in Settings › Privacy and security › Privacy and data › Delete browsing data.

What the actions take and return is in `docs/CONTRACT.md` (Browser, "Agent storage"), and how an outside agent meets them is in `docs/EXTERNAL_AGENTS.md`.

## Where state should live

* **Anything that must survive**: `storage.kv`, written as you go. The shell can discard a hidden frame (see [Visibility and lifecycle](integrating.md#visibility-and-lifecycle)).
* **UI-only state** (which tab is open): memory, or `kv` if the person would be annoyed to lose it.
* **Anything an action returns or an agent could ask for**: it must be in `storage.kv` or computed from it, because the worker has no access to your view's memory.

## settings

Declare settings in the manifest. Mini draws the form in your app's settings page, validates what the person enters, and hands the values to your code.

```json
"settings": [
  { "key": "goalMl", "type": "number", "title": "Daily goal (ml)", "default": 2000 }
]
```

Types are `string`, `number` (with an optional `min` and `max`), `boolean`, `enum` (with `options`), `secret` and `json`. The full table is in the [manifest reference](manifest.md#settings).

**Reading.** In a view, `mini.settings` is the saved values merged over the defaults, and `mini.on("settings", ...)` fires when they change. In a worker, `ctx.settings` is the same merge, read fresh for every call:

```ts file=examples/water/src/core.ts lines=18-21
export function goalOf(settings: Record<string, unknown> | undefined): number {
  const v = settings?.goalMl;
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : DEFAULT_GOAL_ML;
}
```

**Writing.** The person edits settings in the settings page. Your view may also save a change with `await mini.updateSettings({ goalMl: 3000 })`. The host validates against the manifest and refuses a value of the wrong type, a number outside its `min` and `max`, a `json` value over 64 KB or a key you did not declare, with `invalid_input`. Nothing in a refused save is kept. The Water example checks this against the real host: a `PUT` of `{"goalMl": 3000}` makes the next `water.today.v1` return `goalMl: 3000`.

**Always sanitise on read.** The host validates types and ranges when a value is saved, but one saved before you added a `min`, or one with no range, can still be wrong for your logic (`0`, `-5`), and a `json` value can have any shape. `goalOf` above falls back to the default for anything that is not a positive number.

### Secrets

A `secret` setting is for an API key the person types in. Views read it back as `{set: true}` and never see the text; workers read the real value from `ctx.settings`. Use it for credentials **your** code sends to **your** service. If you only need to log in to websites for the person, use the [vault](capabilities.md#vault), which never shows you the secret at all. Never write a secret into `storage.kv`, logs or error messages.

### Good settings

* Fewer is better. Every setting is a decision you asked the person to make; choose a good default and add a setting only for a real difference between people.
* Titles are short noun phrases ("Daily goal (ml)"); descriptions say what changes, not how the form works.
* Respect changes live. When `settings` fires, update; do not make people reopen the view.

## Organisation settings

If your app is used inside an organisation connected through a Portal, admins may need to configure it once for everyone: a default region, an allowed list of domains, a required field. Declare `orgSettings`:

```json
"orgSettings": [
  { "key": "region", "type": "enum", "title": "Default region", "options": ["eu", "us"], "default": "eu" }
]
```

The fields are listed in the [manifest reference](manifest.md#orgsettings). The effective value is the first set of: **project**, **workspace**, **org**, your `default`. Project managers can set it for a project, workspace admins for a workspace, org admins for the whole organisation, and the Portal app draws the forms. The portal scan reports a valid declaration as an informational finding and a malformed one as a blocking finding (`invalid_org_settings`), so a mistake is caught at upload.

**Limit today.** The portal serves the effective values at `GET /orgs/{org}/apps/{appId}/config?workspace=&project=`, reachable from an app through the `portal.api` capability. That capability is reserved for first-party apps, so a **third-party app can declare `orgSettings` and admins can set them, but the app cannot yet read them itself**. Until that changes, treat `orgSettings` as something to use in partnership with Mini, not as a configuration channel you can rely on, and keep a plain `settings` entry as the fallback.

## Checklist

1. Prefix keys and keep one record per key.
2. Never rely on data being present; handle the empty state.
3. Read settings through `ctx.settings` and sanitise them.
4. No secrets in `storage.kv`, logs or errors.
5. Save before the frame is discarded; restore when you start.
