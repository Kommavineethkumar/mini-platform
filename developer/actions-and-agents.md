# Actions and agents

An action is the one way anything outside your iframe uses your app: a person pressing a button, Mini's Agent, Claude Code over MCP, the `mini call` command, another app and a scheduled run all arrive at the same function through the same dispatcher. Designing a good action is therefore designing for agents. This page covers how to name, describe, type and classify actions, and what happens when someone has to approve one.

## An action, end to end

This is the Water example's `water.log.v1`, which adds an amount to today's total. The manifest entry:

```json file=examples/water/manifest.json lines=15-44
    {
      "id": "water.log.v1",
      "title": "Log water",
      "description": "Adds an amount of water, in millilitres, to today's total.",
      "input": { "type": "object", "properties": { "ml": { "type": "integer", "minimum": 1, "maximum": 5000, "description": "Millilitres drunk" } }, "required": ["ml"] },
      "output": { "type": "object", "properties": { "todayMl": { "type": "integer" }, "goalMl": { "type": "integer" } }, "required": ["todayMl", "goalMl"] },
      "sideEffect": "local",
      "handler": "worker"
    },
    {
      "id": "water.today.v1",
      "title": "Today's water",
      "description": "Returns how much water was logged today and the daily goal.",
      "input": { "type": "object", "properties": {} },
      "output": { "type": "object", "properties": { "todayMl": { "type": "integer" }, "goalMl": { "type": "integer" } }, "required": ["todayMl", "goalMl"] },
      "sideEffect": "none",
      "handler": "worker"
    },
    {
      "id": "water.widget.today.v1",
      "title": "Water today (widget data)",
      "description": "Widget data: today's total against the goal.",
      "input": { "type": "object", "properties": {} },
      "output": { "type": "object" },
      "sideEffect": "none",
      "handler": "worker"
    },
    {
      "id": "water.widget.week.v1",
      "title": "Water this week (widget data)",
```

The worker that answers it:

```ts file=examples/water/src/worker.ts lines=17-25
export default defineWorker<Actions>({
  async "water.log.v1"(input, ctx) {
    const ml = requireMl(input?.ml);
    const key = dayKey(Date.now());
    const todayMl = (await read(ctx, key)) + ml;
    await ctx.cap("storage.kv", "set", { key, value: todayMl });
    ctx.log("logged", ml);
    return { todayMl, goalMl: goalOf(ctx.settings) };
  },
```

Called from a terminal, the way a person (or a script) would:

```sh
mini call water.log.v1 '{"ml":250}'
```

```json
{ "goalMl": 2000, "todayMl": 250 }
```

The same call as an agent, with the host in its default **Ask** mode, does not run at once. `local` actions need a decision from a person:

```sh
mini call water.log.v1 '{"ml":250}' --as-agent Demo --no-wait
```

```text
waiting for approval: request req_01a1b7043b7f7584b91c528a966eaf65
```

Without `--no-wait`, `mini call` keeps waiting and prints the result once the request is decided in Mini.

## Naming and versions

* Use `<app>.<noun>.<verb>.v<N>` or `<app>.<verb>.v<N>`: `notes.create.v1`, `terminal.run.v1`, `water.widget.today.v1`. The prefix is your app's, and the host refuses an action whose id belongs to another app.
* The version is part of the identity. Adding an optional input field or an output field is compatible; renaming, removing, or changing the meaning of one is a new action (`notes.create.v2`). Keep the old one working until you drop it in a release, because agents and rules refer to ids.
* Ids are stable forever. Titles and descriptions can change freely.

## Titles, descriptions and schemas are the interface

An agent chooses and fills in your action from three things only: `title`, `description` and the `input` JSON Schema. Write them for a reader who has never seen your app.

| Do | Do not |
| --- | --- |
| Title as a short verb phrase: "Create a note" | "notes.create" or "Note creator" |
| Description says what it does and what it returns, one or two sentences: "Adds a note. The first line becomes its title." | Marketing, or repeating the title |
| Describe each property: `"ml": {"description": "Millilitres drunk"}` | Unnamed `data: object` bags |
| Constrain: `minimum`, `maximum`, `enum`, `maxLength`, `required` | Accepting anything and validating in code only |
| Small, flat inputs; return what the caller needs next (the new `id`) | Returning your whole database |

The host validates input against your schema **before** your code runs, and an agent may only pass keys the schema declares (unless it sets `additionalProperties`). Passing an unknown key gets `invalid_input`:

```text
mini: water.log.v1 does not take path. (invalid_input)
```

Still validate in the handler. The schema is a first line of defence and a hint; your code is what protects your data. Throw an `Error` with a message a person can read and a `code` that says what kind of failure it is:

```js
throw Object.assign(new Error('"ml" must be a whole number between 1 and 5000'), { code: "invalid_input" });
```

The code decides what an agent does next, so a slip is mended in one step instead of tried again or given up on:

| `code` | Throw it when | What Mini's agent is told to do |
| --- | --- | --- |
| `invalid_input` | The request is wrong. Name the field and what it takes | Put that field right and call again |
| `not_found` | Nothing goes by that id or name | Look it up with your list or search action, never guess |
| `conflict` | It exists, but not in a state that allows this (locked, changed since, already done) | Read how things stand, then decide |
| `forbidden` | This caller may not do it, whatever it sends | Stop. It is not tried again or worked around |
| none, or any other | Your app itself failed. It arrives as `worker_error` | Change what the message names, or tell the person |

If the work did not happen, throw. A result such as `{ "saved": false }` reads as a success to a caller that only looks whether the call went through.

## Side-effect classes

Pick the class that describes the **worst thing the action can do**. It decides how much friction other callers meet, and it is shown to people in requests, so being honest is also what keeps your app trusted.

| `sideEffect` | Choose it when | Examples |
| --- | --- | --- |
| `none` | It only reads or computes, and calling it twice changes nothing | `notes.list.v1`, every widget action |
| `local` | It changes data that lives on this device inside Mini, and can be undone by the person | `notes.create.v1`, `water.log.v1` |
| `external` | Data leaves the device, or it acts on a site or service | send an email, post a message, call a model with the person's text |
| `destructive` | It deletes, overwrites, spends money or pushes something that cannot be taken back | `notes.delete.v1`, "empty trash", "git push --force" |

Mark an action `none` only if it really is. Widgets must be `none`, and the Dashboard calls them on a timer without anyone looking. If your read also writes a cache, keep the cache out of anything the person would care about.

When one action can do a safe thing or a dangerous thing depending on input, split it into two actions. "Run a command" is `external` or `destructive` however harmless the typical command is, because an agent chooses the command.

## Who can call, and what they are asked

Each call carries an **actor** from its token. The defaults, before any rule the person or their organisation added:

| Actor | `none` | `local` | `external` | `destructive` |
| --- | --- | --- | --- | --- |
| The person (shell, `mini call`) | runs | runs | runs | runs |
| Any app, including yours | runs | runs | runs | runs |
| An agent (Mini's Agent or an external one) in **Full** mode | runs | runs | asks | asks |
| An agent in **Ask** mode (the default) | runs | asks | asks | asks |
| An agent in **Read** mode | runs | denied | denied | denied |

An app calling an action is not asked by default, but its capability grants still apply, and a rule can make any app-to-app call ask or deny. The person can also cap a single agent below the global mode.

Rules change all of this: a person can choose **Always allow** for an action (optionally for one site or folder), and an organisation can force **ask** or **deny**, or route destructive approvals to admins. Treat the table as "what to design for", not a guarantee. Your worker never sees whether a rule applied; it runs or it does not.

An approval covers **exactly the input the person saw**. The request stores a hash of the input, and a different input needs a new approval. Do not design actions that depend on an approval for "this kind of thing"; make the input say what it will do.

## Requests, pending and waiting

When a decision is needed, the invocation answers `pending` with a request id and a deadline instead of running. How that reaches your code depends on the caller:

| Caller | What happens |
| --- | --- |
| `ctx.invoke(...)` in a worker | Waits for the decision for at most 120 seconds, then returns the output; if nobody has decided it rejects with `timeout` and `detail.request` set |
| `mini.call(...)` in a view | Waits, then returns the output or throws |
| `mini.invoke(...)` in a view | Returns `{status: "pending", request}` at once; use `mini.invokeOrWait` to wait |
| `mini call` | Waits unless `--no-wait` |
| MCP agent | Waits up to two minutes, then tells the agent to call `mini_wait_request` |

A denial throws with the code `denied_by_rule` or `request_denied`; an unanswered request ends as `request_expired`. Show these as plain sentences and **do not retry in a loop**: the person already said no.

## Worker handlers and UI handlers

`handler: "worker"` actions run in the headless QuickJS runtime, whether or not your UI is open. This is the right default: agents and schedules need it to work with the window closed.

`handler: "ui"` actions are answered by an open view through `mini.handle`. Name the view that answers with `"view": "main"` on the action (`ActionDef.view`), or the shell asks your open frames best-first, starting with the main view. Use them when the action is really about what is on screen ("insert at the cursor", "scroll to line"). With a Mini window open, the shell mounts a hidden instance of the view when none is open and asks that; with no window at all (a headless `mini serve` nobody has opened in a browser) nothing can answer, and the call fails after 3 seconds with `timeout` ("Is its view open? No Mini window is open now"). Either way a UI action is never the place for data that must be saved: use a worker action.

```ts file=examples/cap-tour/src/views.ts region=handler
// A handler: "ui" action is answered here, by the view. A Mini window mounts a hidden instance if none is open; with no window at all the call fails with timeout after 30 seconds.
mini.handle<{ title: string }, { title: string }>("captour.title.v1", ({ title }) => {
  mini.ui.setTitle(title);
  return { title };
});
```

## Calling other apps' actions

What Mini's own apps offer, with every field and a line to copy, is in [What Mini's apps offer](actions-list.md). Declare `actions.invoke` and call the action by id. The target's rules apply, with **your app** as the actor, so a rule can make the call ask or deny, and without one it simply runs. See [`actions.invoke`](capabilities.md#actionsinvoke) for the worker example. If the other app is not installed you get `not_found`: catch it and offer a fallback, and never assume a particular app exists.

## What an external agent sees

Over MCP, each action you may call becomes a tool named by replacing dots with double underscores: `notes.create.v1` is `notes__create__v1`. The tool description carries your app name, the side-effect class and whether the person may be asked. Mini adds tool annotations (`readOnlyHint` for `none`, `destructiveHint` for `destructive`, `openWorldHint` for `external`) so clients that honour them behave sensibly. Four core tools are always present: `mini_list_apps`, `mini_list_actions`, `mini_recent_activity` and `mini_wait_request`.

Connect Claude Code with `claude mcp add mini -- mini mcp --name "Claude Code"` and approve it once in Mini's **Requests**. The repository's `docs/EXTERNAL_AGENTS.md` covers Codex, Cursor and plain HTTP.

## Platform capabilities as agent tools

An agent never calls a capability directly. It reaches one in two ways:

1. **Your app's actions (preferred).** An action is typed, named for the task and says when to use it, so an agent picks it correctly and the person reads a request they understand ("Add a reading to Water log", not "write a key").
2. **The Platform tools app.** The bundled app `dev.mini.platform` offers the raw capabilities as `platform.*` actions: `platform.web.fetch.v1`, `platform.command.run.v1` (held to the workspace folder, no internet; `platform.command.online.v1` and `platform.command.outside.v1` reach further and ask for it), `platform.git.status.v1`, `platform.store.set.v1`, `platform.model.ask.v1`, `platform.reminder.set.v1`, `platform.notify.v1`, `platform.activity.recent.v1` and the rest. `platform.guide.v1` returns the guide: what each capability does, when to use it and which tool to call. Over MCP the same guide is the core tool `mini_capabilities`.

   It also reaches what Mini itself does for a team. An item your app names with `mini.shared.show` is one an agent can find: `platform.team.items.v1` lists what is on the team shelf, being discussed or handed over in the workspace or project the person is in, and with `show: "on_screen"` the items their window shows now, so that "hand this to Ben" works in your app as soon as it names its item, and `platform.team.discussion.read.v1` reads what was said about one item. `platform.team.discussion.reply.v1`, `platform.team.discussion.resolve.v1`, `platform.team.item.handover.v1`, `platform.team.item.done.v1`, `platform.team.shelf.keep.v1` and `platform.team.shelf.remove.v1` do what the person could do there; the person is asked each time, and teammates see the agent's name beside theirs. The agent sees what that person sees. Your app does nothing more for it.

   It can go from one item to what belongs with it in other apps: `platform.items.linked.v1` reads that, and `platform.items.link.v1` links them. Let your items take part with [`linked.items`](linked-items.md).

Both are ordinary actions, so the table above, the person's rules and approvals apply the same way.

To make a feature of your app that uses a capability reachable by agents:

- Declare an action for it in the manifest and handle it in the worker, where `ctx.cap(...)` runs under your app's grants.
- Give it the honest `sideEffect`. An action that calls `net.fetch` with the person's data is `external`; one that removes files is `destructive`.
- Write a description that says when to use it, and what it does not do.
- Keep the input narrow. Take "a city" and fetch the forecast yourself; do not take a URL and become a second `platform.web.fetch.v1`.

The guide itself is one table, `sdk/types/capabilityGuide.ts` (`CAPABILITY_GUIDE` in `@mini/types`), read by Mini's agent, Builder and the Platform tools app.

## A checklist before you ship an action

1. The id is `<app>.<...>.v1` and the manifest lists it under `actions`, and `src/worker.ts` exports a function for it.
2. The description would make sense to someone who has not seen your UI.
3. Every input property has a type, a `description` and limits.
4. The side-effect class is the worst case, not the typical case.
5. The handler validates again, throws readable errors and returns small JSON.
6. A test calls it with a fake `ctx` (see [Testing](testing.md)).
7. You ran it as an agent: `mini call <id> '<json>' --as-agent Test --no-wait`, and the request the person sees reads clearly.
