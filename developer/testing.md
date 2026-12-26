# Testing

Test an app in four layers, from fast and many to slow and few. The examples on this page are the Water app from [Examples](examples.md), which has all four.

| Layer | Proves | Runs | Speed |
| --- | --- | --- | --- |
| 1. Pure logic | Your rules are right | vitest | milliseconds |
| 2. Worker actions with a fake `ctx` | Actions validate, store and return what the manifest promises | vitest | milliseconds |
| 3. The dev host | The UI works in the sandboxed iframe with the real bridge | Headless Chrome + the dev host | seconds |
| 4. The real host | The package installs, the permissions review is right, `mini call` works | The real `mini` binary | tens of seconds |

## 1. Pure logic

Put decisions in plain functions with no imports (Water keeps its in `src/core.ts`: `dayKey`, `goalOf`, `requireMl`, `todayWidget`). The worker and the view both import them, and the build bundles them into `worker.js`. Testing them needs nothing special.

```sh
pnpm --filter @mini-app/water test
```

## 2. Worker actions with a fake ctx

A worker is a plain object of async functions `(input, ctx)`, so you can call it directly. The only host-provided thing is `ctx`, and a small fake is enough. The SDK ships one that follows the host's rules for storage and permissions: see [The test host](test-host.md). You can also write your own. This one answers `storage.kv` from a `Map`:

```ts file=examples/water/test/worker.test.ts lines=7-15
/** A fake ctx with an in-memory storage.kv: enough to test actions without the host. */
function fakeCtx(settings: Record<string, unknown> = {}) {
  const kv = new Map<string, unknown>();
  const ctx = {
    log: () => {}, settings, actor: { kind: "user" }, context: { workspace: "local:test" },
    cap: async (_c: string, op: string, a: any) => (op === "get" ? { value: kv.get(a.key) ?? null } : (kv.set(a.key, a.value), {})),
  } as unknown as WorkerCtx;
  return { ctx, kv };
}
```

Then test what a caller sees:

```ts file=examples/water/test/worker.test.ts lines=17-33
describe("water actions", () => {
  it("adds up what is logged today", async () => {
    const { ctx } = fakeCtx();
    await worker["water.log.v1"]({ ml: 250 }, ctx);
    expect(await worker["water.log.v1"]({ ml: 500 }, ctx)).toEqual({ todayMl: 750, goalMl: 2000 });
    expect(await worker["water.today.v1"]({}, ctx)).toEqual({ todayMl: 750, goalMl: 2000 });
  });
  it("uses the goal from settings", async () => {
    const { ctx } = fakeCtx({ goalMl: 3000 });
    expect((await worker["water.today.v1"]({}, ctx)).goalMl).toBe(3000);
  });
  it("rejects amounts that make no sense", async () => {
    const { ctx } = fakeCtx();
    await expect(worker["water.log.v1"]({ ml: 0 }, ctx)).rejects.toThrow(/between 1 and 5000/);
    expect(() => requireMl(1.5)).toThrow();
  });
});
```

What to test in every action:

1. The happy path and the exact output.
2. Each bad input produces a message a person can read (`rejects.toThrow(/between 1 and 5000/)`). The error message is what an agent sees, so assert on it.
3. Settings: pass `fakeCtx({ goalMl: 3000 })` and check the effect, and check a junk value falls back.
4. For capabilities other than `storage.kv`, record the calls and assert that you asked for **only** what the manifest declares: that the `host.process` call names `echo`, that `net.fetch` uses a declared host. The Capability Tour's test does this with a recording fake.

A fake cannot tell you the host agrees. Layer 4 does.

## Testing widgets

Widget actions return a plain object, so test them like any action, and additionally check the **shape** with the SDK's validator. `checkWidgetData` returns `null` for valid data, or a sentence naming the first problem:

```ts file=examples/water/test/worker.test.ts lines=54-60
  it("passes the SDK's shape check (null means valid)", async () => {
    const { ctx } = fakeCtx();
    await worker["water.log.v1"]({ ml: 300 }, ctx);
    expect(checkWidgetData(await worker["water.widget.today.v1"]({}, ctx))).toBeNull();
    expect(checkWidgetData(await worker["water.widget.week.v1"]({ days: 7 }, ctx))).toBeNull();
    expect(checkWidgetData({ kind: "chart" })).toMatch(/series/);
  });
```

The Dashboard drops data that does not fit, so a shape error shows up as an empty card with no explanation. Catch it here. Also test the cases a card must survive: nothing stored yet, a huge value, and an empty list (return `kind: "empty"`).

## 3. The dev host

`tools/dev-host/server.mjs` is a stand-in for the host and the shell. It unpacks your `.minipkg`, serves it with the real Content-Security-Policy in the same sandboxed iframe, does the `hello` and `init` handshake, runs your worker's actions in Node, and implements `storage.kv`, `host.fs`, `host.pty` and `net.fetch`, with a made-up `vault`. It refuses an action's input that does not fit its schema, in Mini's words, and reads a widget from its `source` or its action. It does not do approvals, `model`, `host.webview`, accounts or the portal.

```sh
node tools/dev-host/server.mjs --app apps/water --build "pnpm watch"
# open http://127.0.0.1:7411
```

It shows the app again after every save that builds. `--app` takes any folder, also one [outside the repository](outside.md). The page has four parts:

* **Screen**: your view, wide, narrow or as a side panel, in light or dark. Toasts work, with their buttons.
* **Widgets**: each widget at each of its sizes, drawn with Mini's own cards. What Mini could not draw is said in words.
* **Launcher**: your commands with their arguments, and the screens they answer with.
* **Data and access**: turn a capability off to see your app when the person said no, write what another app's action or a service answers, and read, change or reset what is stored.

The log at the bottom has every action with its time, every error and your `ctx.log` lines.

To start from the same scene every time, put a `dev.json` next to `manifest.json`. It is never part of the package.

```json
{
  "data": { "item:a1": { "id": "a1", "title": "The Dispossessed" } },
  "answers": {
    "schedule.events.list.v1": { "events": [] },
    "net.fetch/request": { "$error": { "code": "upstream_error", "message": "The site did not answer." } }
  },
  "refused": ["host.fs"]
}
```

For a script there is a bare page with one view: `/shell?app=dev.acme.water&theme=dark&slot=pane`. Its query accepts `app`, `view`, `slot`, `theme`, `w`, `h` and `params` (JSON).

The query takes `app`, `view`, `slot` (try `sidebar-panel` for the narrowest), `theme`, `w`, `h` and `params`. Use it to see your view in both themes and at narrow widths.

To drive it from a script, use the helpers in `tools/e2e/lib.mjs`: `setup()` starts a dev host and a headless Chrome (path in `CHROME`, default `/usr/bin/google-chrome`), `t.open(appId)` returns the page and the app's frame, and `check`, `snap` and `done` run, screenshot and report. Water's check is short:

```js file=examples/water/e2e/water.e2e.mjs
// Browser check of Water in the dev host's fake shell. Run from the repo root after `pnpm --filter @mini-app/water build`
// and `node tools/pack-apps.mjs --apps water`:   node apps/water/e2e/water.e2e.mjs
import assert from "node:assert/strict";
import { check, done, setup, snap } from "../../../tools/e2e/lib.mjs";

const t = await setup();
try {
  const { page, frame } = await t.open("dev.acme.water");

  await check("starts empty, with a next step", async () => {
    await frame.waitForSelector("text=Nothing logged yet");
    await snap(page, "water-empty");
  });

  await check("a glass is logged through water.log.v1 and shown", async () => {
    await frame.click("button:has-text('+ Glass 250 ml')");
    await frame.waitForSelector("text=250");
    assert.match(await frame.locator(".num").first().innerText(), /250/);
    await snap(page, "water-250");
  });

  await check("a custom amount needs a positive number", async () => {
    assert.equal(await frame.getByRole("button", { name: "Log", exact: true }).isDisabled(), true);
    await frame.getByLabel("Other amount (ml)").fill("400");
    await frame.getByRole("button", { name: "Log", exact: true }).click();
    await frame.waitForSelector("text=650");
  });
} finally {
  await t.close();
}
done(t.errors);
```

It fails the run if the browser logged an error or warning, which is the point: most UI bugs show up as a console message first. Screenshots go to `/tmp/mini-sdk-shots` (`MINI_SHOTS` to change; `MINI_NOSNAP=1` to skip). Prefer queries by role and label (`getByRole`, `getByLabel`); they test what an assistive technology would see, and they survive restyling.

## 4. The real host

Everything above runs against a mock. Before you publish, run once against the real binary, in a **throwaway profile** so you do not touch your own data. This is also what the `developer/examples/verify.mjs` script in the Mini repository does for every example in this documentation:

```sh
mini serve --port 17410 --profile /tmp/try --dev &
pnpm --filter @mini-app/water build && node tools/pack-apps.mjs --apps water
mini app install packages/.local/dev.acme.water.minipkg --yes --profile /tmp/try
mini call water.log.v1 '{"ml":250}' --profile /tmp/try
mini call water.log.v1 '{"ml":0}' --profile /tmp/try
```

```text
{ "goalMl": 2000, "todayMl": 250 }
mini: "ml" must be a whole number between 1 and 5000 (worker_error)
```

Check, in this order:

1. **Install without `--yes`.** Read the permission review as a person would. Is every `reason` clear? Is anything listed that you do not need?
2. **Call every action** with good input and with each kind of bad input.
3. **Call as an agent**: `mini call <id> '<json>' --as-agent Test --no-wait`. Local, external and destructive actions should ask; read the request that appears in Mini. An approval for one input must not cover another.
4. **Revoke a capability** in the app's page and call again: you should get `capability_not_granted`, and your UI should say so in words. Then press **Allow** there: the next call works, with no reload.
5. **Settings**: change one in the app's settings page and call an action that uses it.
6. **Uninstall and reinstall** (with and without removing data) and make sure the empty state works.

`mini call` talks to whichever host the profile's `runtime.json` names, so use `--profile` consistently. For debugging a call that behaves unexpectedly, read the app's **Activity**: every call, allow, deny and request is there with its result.

### Collab harness

For team rooms (`mini.collab`), `tools/e2e/collab.e2e.mjs` runs a real portal and two real hosts as two people in one org and checks that they converge: concurrent field edits, a delete racing a late write, a portal crash and restart, offline writes and reconnect, a self-registered org, and commit-to-peer latency.

```sh
pnpm install && pnpm build && cargo build -p mini
node tools/e2e/collab.e2e.mjs --out /tmp/mini-collab-e2e/run1          # all checks
node tools/e2e/collab.e2e.mjs --only converge-props --app dev.mini.teamboard  # another app's rooms (needs packages/.local/<id>.minipkg)
```

Read `summary.txt` in `--out`; `metrics.json` has every number. See `tools/README.md` for the flags.

## Build-time checks you get for free

`vite build` with the `defineMiniApp` preset fails when the manifest is invalid, when an action routed to a worker has no matching function in `worker.js`, and when `worker.js` contains an `import` (workers run in an isolated runtime; bundle your code into one file). `node tools/pack-apps.mjs` then validates the package (manifest, files named by `entry` and `icon`, no symlinks, under 50 MB) and produces the same bytes every time.

## In continuous integration

Layers 1 and 2 need only Node and run anywhere. A typical job:

```yaml
steps:
  - uses: actions/checkout@v4
  - uses: pnpm/action-setup@v4
  - run: pnpm install --frozen-lockfile
  - run: pnpm --filter @mini-app/water typecheck
  - run: pnpm --filter @mini-app/water test
  - run: pnpm --filter @mini-app/water build
  - run: node tools/pack-apps.mjs --apps water
```

Layer 3 needs Chrome (`CHROME=/path/to/chrome`, with `--no-sandbox` already set by the helper for containers). Layer 4 needs the `mini` binary for your platform.

## What to leave to humans

Look at your app yourself in light and dark, narrow and wide, with Reduce Motion on, and with the keyboard only. Automated checks tell you it works; only you can tell whether it feels like Mini. See [UI guidelines](ui-guidelines.md).

## Inspecting Mini's own frames

Turn on Settings › Advanced › Developer > Developer mode (an organisation can lock it off). With it on, right-click Inspect Element works in the shell and in your app's frames, so you can use the platform inspector on your UI in the real host. Inspect on a Browser page asks to turn it on if it is off. Agents can never turn it on.
