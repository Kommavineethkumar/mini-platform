# FAQ

## Why does `ctx.invoke` not return the status?

You might expect `await ctx.invoke("notes.create.v1", ...)` to return `{status, output}` like the HTTP API, because the SDK types it as `InvokeResponse`. At run time it resolves to the action's **output** directly (`{ id: "n_9" }`), and on denial or failure it **rejects** with an `Error` whose `code` is the error code (`denied_by_rule`, `request_denied`, `timeout`...). For `timeout` while a person has not decided yet, `detail.request` names the request. This is how the host's worker runtime works, and the Capability Tour shows it:

```ts file=examples/cap-tour/src/worker.ts region=invoke
// ctx.invoke: another action, through the same dispatcher (rules and approvals apply). At run time it resolves to the
// action's output, and rejects with the error code when the call is denied. (The SDK types it as InvokeResponse; see the FAQ.)
async "captour.invoke.v1"(_input, ctx) {
  const out = (await ctx.invoke("captour.kv.v1", {})) as unknown as { count: number };
  return { count: out.count };
},
```

Cast the result until the SDK type is corrected, and wrap the call in `try`/`catch`. A view is different: `mini.invoke` returns the status object, `mini.call` returns the output or throws.

## Why can my app not read its `orgSettings`?

The portal serves the effective values, and an app reaches the portal only through `portal.api`, which is reserved for first-party apps. Admins can still set them in the Portal app. See [Storage and settings](storage-and-settings.md#organisation-settings).

## Can I build an app outside the Mini repository?

Yes. Pack Mini's three app packages once with `node tools/pack-sdk.mjs --out DIR` and start the project with `mini app new <name> --sdk DIR`: it is then an ordinary npm project in a folder of its own. See [Build outside the repository](outside.md). They are not on a public registry yet, so `npm install @mini/sdk` by name does not work.

## Can I use React, Vue or plain JavaScript?

Yes for the view: anything that builds to static files in `ui/` works, and the SDK is framework-free. The kit and the examples use Preact because it is small. The **worker** is different: it must be one file with no `import`s, and it runs in QuickJS, not in a browser or in Node. No `window`, no `fetch`, no `fs`, no Node modules; use `ctx.cap`.

## Why does my network request fail?

Your page can only connect to the local host and to hosts in your `net.fetch` declaration (the Content-Security-Policy says so), and `net.fetch` itself only allows those hosts. Declare the host, with a reason. A request to `localhost` or a private address needs an **exact** entry; wildcards never match them. In a worker use `ctx.cap("net.fetch", "request", ...)`. See [`net.fetch`](capabilities.md#netfetch).

## Why does `schedule` say "Only the app itself can manage its schedules"?

Something other than your app's own code called the `schedule` capability: a shell or agent token over HTTP, with no view or worker of yours behind it. Set schedules from a **view** (with the app token) or from your **worker** while it runs one of your actions; the worker may do so whoever called the action, another app included. See [`schedule`](capabilities.md#schedule).

## Why did my worker action time out?

A worker call has 30 seconds by default (an action can ask for up to 10 minutes). Long work should report progress through `notify` and finish in steps, or use a `host.service` helper. If the action called another action that needed an approval, the wait counts against the same time: `ctx.invoke` waits at most 120 seconds and then rejects with `timeout`.

## My UI-handled action says "Is its view open?"

Actions with `handler: "ui"` are answered by a view with `mini.handle`. When a Mini window is open the shell mounts a hidden instance of the view if none is open. When **nothing** hosts your view (a headless `mini serve` that no browser has opened) the call waits 30 seconds and fails with `timeout`. Use `handler: "worker"` for anything that must work with no window.

## Where do I see what my app did?

In Mini: **Activity** lists every call with the actor, the result and any rule or request that applied. In your code: `ctx.log` writes to the host's log (run the host with `RUST_LOG=mini_worker=debug`), and in a browser's developer tools for the view, when you use the dev host in a browser.

## Why does install say "by ?"

`mini app install` prints the publisher from the review, which is a display-name string, and the current build shows `?` for it. The Library shows the name from your manifest's `publisher.name`; set it anyway.

## Why does the review say "Run programs on this Mac" on Linux or Windows?

The review labels are fixed text for now. They describe the capability and are not tied to the platform.

## Which platforms does my app run on?

All three desktop platforms, plus `mini serve` in a browser. List them in `roles` (`desktop`, `server`); the default is `["desktop"]`. Mini records `roles` but does not enforce it yet, so `mini serve` still loads an app that lists only `desktop`. Anything that needs a native window (`host.webview`, `host.pty` UI niceties, windows) works only on the desktop; in `mini serve` the SDK falls back where it can. Do not hard-code paths or shells.

## Why do I see my widget in the app list but not on the Dashboard?

Check that the widget's `action` exists, has `sideEffect: "none"`, and returns valid `WidgetData`. The Dashboard shows nothing for data it cannot draw. Test with `checkWidgetData` (see [Testing](testing.md#testing-widgets)).

## Why is my action not visible to an agent?

Agents see actions of **installed and enabled** apps in the current context, and only the keys your `input` schema declares. The tool name is the id with `.` replaced by `__`. Call `mini_list_actions` from the agent to see what it sees. A new install appears after the agent's tool list refreshes.

## `mini.invoke`, `mini.call` or `mini.invokeOrWait`?

* `mini.call(id, input)`: the usual choice. Waits through an approval, returns the **output**, throws on failure.
* `mini.invoke(id, input)`: returns `{status, output?, request?}` immediately, including `pending`. Use it when you want to show your own "waiting for approval" state.
* `mini.invokeOrWait(id, input)`: like `invoke`, but if the status is `pending` waits for the decision and returns the final status.

## How big can my data be?

A `storage.kv` value is at most 1 MB and a key at most 512 bytes. A package is at most 50 MB. A `host.fs` read is at most 10 MB, a `net.fetch` body at most 10 MB, a `model/transcribe` clip at most 25 MB, and intent data at most 3 MB.

## How do I get help or report a bug in these docs?

Every code sample on these pages is generated from files that run against the real host (`node developer/examples/verify.mjs`). If a sample does not work, or a description disagrees with Mini, that is a bug in the documentation: please say so.
