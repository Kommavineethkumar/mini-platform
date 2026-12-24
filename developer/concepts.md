# Concepts

Seven ideas explain almost everything in Mini. Learn these and the rest of the documentation is lookup.

## Apps

An app is a **package** (`.minipkg`, a zip) with a `manifest.json`, a `ui/` folder of static files, an optional `worker.js` and an icon. The manifest `id` is reverse-DNS (`dev.acme.hello`) and names the app everywhere: in grants, in activity, in the catalog. The `version` is semver; the sha-256 of the package bytes identifies one exact version.

An app runs in two places:

| Part | Where it runs | Used for |
| --- | --- | --- |
| **UI** | A sandboxed iframe in Mini's window, with its own opaque origin | What the person sees and clicks |
| **Worker** | Headless, in the host (QuickJS), 30 seconds per call by default | The actions, with no window open |

They talk to the same host with the same app token. Anything the UI can do through an action, an agent can do too, because both go through one dispatcher.

## Views and slots

A **view** is one screen of your UI (`views[].id`). The shell mounts it in a **slot**:

| Slot | Where |
| --- | --- |
| `full-page` | The main area, one at a time |
| `pane` | One of up to three side-by-side panes |
| `dock` | The bottom dock |
| `sidebar-panel` | A panel inside the sidebar (narrow: design for about 300 px) |
| `topbar-island` | The island in the top band |
| `window` | Its own native window; always allowed when the view exists |

`slots` lists where your view may live and `default` is where it opens. A person can drag a view to another slot you allowed; your iframe keeps running and receives a `slot` message, and `mini.view.slot` is only the slot at start. The same view id can be open in several places at once, each with its own `instance`.

## Actions

An **action** is a named, typed, versioned function: `notes.create.v1`, with an input schema, an output schema, a title and description, and a **side-effect class**. It is how anything outside your iframe uses your app. People, Mini's Agent, external agents (Claude Code, Codex, Cursor over MCP), the `mini call` command and other apps all invoke the same action through the same dispatcher, which checks rules and asks when needed.

| `sideEffect` | Meaning | What an agent does by default |
| --- | --- | --- |
| `none` | Reads or computes | Allowed |
| `local` | Changes data on this device inside Mini | Allowed in Full mode, asks in Ask mode |
| `external` | Sends data out or acts on a site or service | Asks |
| `destructive` | Deletes, overwrites, spends, pushes | Asks; an organisation can route it to admins |

A person using your UI is never asked about their own actions on their own app. The class matters when someone else is calling. `handler: "worker"` actions run headless; `handler: "ui"` actions are answered by an open view through `mini.handle`.

## Capabilities and permissions

A **capability** is a host service your code may use only after you declare it in the manifest and the person grants it: `storage.kv`, `host.fs`, `net.fetch`, `model` and so on. Each declaration carries a `reason` in plain words, which the person reads on the install review, and optional **constraints** (folders, hosts, commands).

Three things protect people, in order: you must **declare** a capability (`capability_not_declared` otherwise), the person must have **granted** it (`capability_not_granted`), and any **rule** they or their organisation set can still say no or ask (`denied_by_rule`, or a request). Some capabilities are granted automatically (`storage.kv`, `notify`, `shell.sidebar`); the rest appear on the install review, and what the person declines there or revokes later they can allow on the app's page in the Library. See the [Capabilities guide](capabilities.md).

## Actors and approvals

Every call carries an **actor**, taken from the token it arrived with, never from the request body:

| Actor | Who | Comes from |
| --- | --- | --- |
| `user` | The person | The shell, or the CLI |
| `app:<id>` | An app | Its app token |
| `agent:<run>` | Mini's Agent acting for the person | A per-run token minted by the Agent app |
| `external:<id>` | Claude Code, Codex, Cursor... | MCP, after the person approved the agent once |
| `system` | The host itself | Internal |

When an action needs a decision, the host raises a **request** instead of running it. The invocation answers `pending` with a request that stays open for up to ten minutes, and callers can wait on it while the person chooses **Allow once**, **Allow for this task**, **Always allow** or **Deny**. An approval covers exactly the input the person saw: it is bound to a hash of that input. From a worker, `ctx.invoke` waits for you; from a view, `mini.call` waits and `mini.invoke` hands you the `pending` answer. See [Actions and agents](actions-and-agents.md).

## Contexts and scopes

A **context** is where the person is working: `{account?, org?, workspace, project?}`. A **personal** workspace never leaves the device; a connected **portal** adds organisations, their **team** workspaces and projects. Ask which kind you are in with `isTeamWorkspace(mini.context)` from `@mini/types/workspace`, not by looking at the id. Your `storage.kv` data is namespaced per app, and the context decides which workspace's data you see, so a person in two workspaces has two separate notebooks.

A **scope** is who an install or a listing is for: `user` (just me), `project`, `workspace`, `org`, and for catalogs `public`. The same package can be installed for one person or required for a whole organisation. Install scope decides who can run the app; publish scope decides who must approve it. See [Packaging and publishing](publishing.md).

## The bridge

Your iframe cannot reach Mini's window, only post messages to it. The SDK hides this: `await mini.ready()` does the handshake, after which your code calls the host over HTTP with its app token, and asks the shell for things only the shell can do (a toast, opening a view, a context menu, a sidebar entry) with `mini.ui`. The shell validates every message and silently drops anything malformed. Tokens last 24 hours and are renewed in the background.

## Putting it together

```text
person / agent / CLI / other app
          |  invoke "water.log.v1" {ml: 250}
          v
      dispatcher  ->  who is calling? which context? declared? granted? rule? ask?
          |  allowed
          v
  your worker.js  ->  ctx.cap("storage.kv", "set", ...)   <- checked again: declared, granted
          |
          v
      output  ->  activity log (who, what, result)
```

Every allow, deny and request is written to the **activity log**, which the person can read and filter. If you are ever unsure what Mini did on your behalf, that is where to look.
