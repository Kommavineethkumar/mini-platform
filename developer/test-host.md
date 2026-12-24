# The test host

`@mini/sdk/testing` is a stand-in for the host, for your app's own tests. `createTestHost()` gives your worker the `ctx` the host would give it, keeps `storage.kv` in memory, and records what the worker asked for. It checks capabilities the way Mini does, so a test fails with the same error a person would see.

It is for tests only. Import it from test files, never from `src/`, so it stays out of the app you ship.

## A ten-line test

This is a whole test file for the Water app from [Examples](examples.md):

```ts file=examples/water/test/host.test.ts
import { expect, it } from "vitest";
import { createTestHost } from "@mini/sdk/testing";
import manifest from "../manifest.json";
import worker from "../src/worker";

it("logs water and remembers it", async () => {
  const host = createTestHost({ manifest, settings: { goalMl: 3000 } });
  expect(await worker["water.log.v1"]({ ml: 250 }, host.ctx)).toEqual({ todayMl: 250, goalMl: 3000 });
  expect([...host.kv.values()]).toEqual([250]);
});
```

Pass your `manifest.json` and the test host reads the app's name and declared capabilities from it. Run it like any other test:

```sh
pnpm --filter @mini-app/water test
```

## What you get

| Member | What it is |
| --- | --- |
| `host.ctx` | The `ctx` to pass to a worker action |
| `host.run(worker, action, input)` | Calls one action as the host does: the input is copied as JSON first |
| `host.kv` | The stored values, as a `Map`. Read it to check a result; write to it to set a scene |
| `host.calls` | Every `ctx.cap` call: `{capability, op, args, at}` |
| `host.invoked` | Every `ctx.invoke` call: `{action, input, at}` |
| `host.logs` | Every `ctx.log` call |
| `host.grant(id)`, `host.revoke(id)` | Allow a capability or take it away, as a person does |
| `host.clock` | A clock you move: `now()`, `set(time)`, `advance(ms)`, `install()` |
| `host.ctxFor({actor, context, settings, task})` | A second caller on the same storage, for example an agent or another workspace |

## Options

```ts
const host = createTestHost({
  manifest,                                  // name and declared capabilities
  grants: ["storage.kv"],                    // what the person allowed; default: everything declared
  settings: { goalMl: 3000 },
  actor: { kind: "agent", agentId: "a1" },   // default: { kind: "user" }
  kv: { "2026-01-01": 500 },                 // what is stored at the start
  now: new Date("2026-03-29T00:59:00Z"),     // where the clock starts
  caps: { "net.fetch": (op, args) => ({ status: 200, body: "ok" }) },
  actions: { "notes.create.v1": (input) => ({ id: "n1" }) },
});
```

`storage.kv` is built in and follows the host's rules: values are stored as JSON, keys are 1 to 512 bytes, a value is at most 1 MB, and each workspace has its own storage. For any other capability, give an answer in `caps`. For actions of other apps, give an answer in `actions`; an action with no answer fails with `not_found`, as it does when no installed app provides it.

## Permissions

A call to a capability the person has not allowed fails with `capability_not_granted`. A call to one the manifest does not declare fails with `capability_not_declared`. The code and the message are the ones the real host gives.

Say an app named Feeds declares `net.fetch` in its manifest:

```ts
const host = createTestHost({ manifest, grants: [] });
await expect(host.ctx.cap("net.fetch", "request", { url })).rejects.toMatchObject({
  code: "capability_not_granted",
  message: "Feeds is not allowed to use the network. You can allow it on Feeds' page in the Library.",
});
host.grant("net.fetch");   // now the call goes through
```

Calling another app's action works the same way. It needs `actions.invoke`, and when your manifest lists `actions` there, one that names this action. Leave the capability out of `grants` to see what your app says when the person said no:

```ts
const host = createTestHost({ manifest, grants: [], actions: { "schedule.events.list.v1": () => ({ events: [] }) } });
await expect(host.run(worker, "standup.today.v1")).resolves.toMatchObject({ meetings: [], problem: "Standup cannot read your schedule." });
```

`storage.kv`, `storage.docs`, `notify` and `shell.sidebar` need no grant once they are declared, here and in Mini.

## What your actions answer

Other apps, Mini's agent and Builder read the `output` schema of your action to know what they will get, and Mini does not check it. `answerProblems(schema, answer)` does, in your test: it names a needed field that is missing and a value of another type.

```ts
import { answerProblems } from "@mini/sdk/testing";

const def = manifest.actions.find((a) => a.id === "water.log.v1");
expect(answerProblems(def.output, await host.run(worker, "water.log.v1", { ml: 250 }))).toEqual([]);
```

## Time

The clock starts at 1 January 2026 and only moves when you move it. `host.calls` and `host.invoked` are stamped with it. Your worker's `Date.now()` reads the real time until you install the clock:

```ts
const restore = host.clock.install();   // Date.now() and new Date() now read the test clock
host.clock.advance(24 * 60 * 60 * 1000);
// ... call actions ...
restore();                              // always put the real Date back
```

## What it does not do

The test host does not ask a person anything, check an action's input against its schema, or enforce a capability's limits (for example the hosts `net.fetch` may reach). To see those work, run against the real host: see [Testing](testing.md#4-the-real-host).
