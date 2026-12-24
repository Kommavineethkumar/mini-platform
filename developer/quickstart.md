# Quickstart

In about ten minutes you will scaffold an app, run it in the dev host, install it into a real Mini, call its action from the command line, and know how to publish it. Commands assume a checkout of the Mini repository as the working directory and a built `mini` binary at `target/debug/mini` (use `target/release/mini` if that is what you built). To build in a folder of your own instead, see [Build outside the repository](outside.md).

## 1. Scaffold

```sh
node tools/create-app.mjs hello --id dev.acme.hello --title "Hello" --publisher acme:Acme
pnpm install
```

`create-app` copies `tools/templates/app` into `apps/hello` and fills in the names. The app id must be reverse-DNS (`[a-z0-9.-]`, 3 to 100 characters); the folder name becomes the action prefix, so `hello` gives you `hello.greet.v1`. It refuses to overwrite an existing folder.

To start from something nearer to a real app, add `--start list`: a list with typed storage, search, edit, delete with undo, an empty state, a widget, launcher commands and tests, to change into yours. This page follows the small one.

You now have a working app:

| File | What it is |
| --- | --- |
| `manifest.json` | Identity, views, actions, capabilities |
| `src/main.tsx` | The view: Preact with the Mini kit |
| `src/worker.ts` | The `hello.greet.v1` action, run headless by the host |
| `test/worker.test.ts` | A vitest test that runs the worker with a fake `ctx` |
| `vite.config.ts` | One line: `defineMiniApp({ root: import.meta.dirname })` |
| `icon.svg` | A 16-pixel-grid stroke icon in `currentColor` |

The worker is the heart of it. Agents, the command line, other apps and your own view all call it the same way:

```ts file=examples/hello/src/worker.ts
// Headless actions: run in the host (QuickJS), so the agent, the CLI and your own UI all call the same code.
// Only `ctx.cap(...)` reaches the outside world, and only for capabilities declared in manifest.json.
import { defineWorker } from "@mini/sdk/worker";

export type Actions = {
  "hello.greet.v1": { input: { name: string }; output: { message: string; count: number } };
};

export default defineWorker<Actions>({
  async "hello.greet.v1"(input, ctx) {
    const name = String(input?.name ?? "").trim();
    if (!name) throw new Error('"name" is required');
    const cur = await ctx.cap<{ value?: number | null }>("storage.kv", "get", { key: "count" });
    const count = (cur?.value ?? 0) + 1;
    await ctx.cap("storage.kv", "set", { key: "count", value: count });
    ctx.log("greeted", name);
    return { message: `Hello, ${name}!`, count };
  },
});
```

## 2. Test and build

```sh
pnpm --filter @mini-app/hello test
pnpm --filter @mini-app/hello build
```

The build produces `apps/hello/dist/`, which is exactly what a package contains: `manifest.json`, `icon.svg`, `worker.js` and `ui/`. The Vite preset also checks your manifest the way the host will (ids, slots, handlers) and fails the build if a worker action is declared but not exported.

## 3. Try it in the dev host

The dev host is a small stand-in for Mini, so you can see your app and click through it without installing anything.

```sh
node tools/dev-host/server.mjs --app apps/hello --build "pnpm watch"
```

Open `http://127.0.0.1:7411`. Save a file and the page shows it a moment later. The page also has your widgets, your launcher commands, a switch for every permission and what is stored: see [Testing](testing.md#3-the-dev-host). The dev host implements storage, files, terminals, `net.fetch`, action calls and events; it does **not** do approvals, models, accounts or portals, and its vault is made up. It is for the inner loop, and the real host is the product.

## 4. Install it into Mini

Start a host (the desktop app, or headless with `mini serve`), then install the package:

```sh
node tools/pack-apps.mjs --apps hello          # writes packages/.local/dev.acme.hello.minipkg
target/debug/mini serve --port 7410 &          # or just open the Mini desktop app
target/debug/mini app install packages/.local/dev.acme.hello.minipkg --yes
```

```text
Installed Hello 0.1.0 (user)
```

Without `--yes`, `mini app install` prints the permission review and asks `Allow and install? [y/N]`. Hello only asks for `storage.kv`, which Mini grants automatically, so there is nothing to review. An app that asks for more shows each request with your `reason`, in plain words.

Now call the action, exactly as an agent would:

```sh
target/debug/mini call hello.greet.v1 '{"name":"Ada"}'
```

```json
{
  "count": 1,
  "message": "Hello, Ada!"
}
```

Call it again and `count` is 2: `storage.kv` persisted it. Call it with an empty name and you get the error message from your worker, in plain words:

```text
mini: "name" is required (worker_error)
```

In the desktop app, your view is in the Library; open it in a pane. If you installed from a running desktop, `mini call` talks to it through `<profile>/runtime.json` (see the repository's `docs/dev/DEBUGGING.md`).

### Hot reload

Start the host with `--dev`, then let `mini app dev` link the folder, run your build and keep it linked:

```sh
target/debug/mini serve --dev &
target/debug/mini app dev apps/hello --build "pnpm build --watch"
```

Save a file and look at the open view: it shows the change two or three seconds later. The build watches the screen, the worker, `manifest.json`, the icons and `static/`. While something does not build, the message says what and the last version that worked stays on the screen.

It checks the folder the way an install would, links it, and links it again after every settled save of its built files. The host then reloads the app's open views by itself, so a link shows your change without reopening anything. A broken manifest is reported in plain words and the last good link stays. Add `--json` to get one JSON object per line (`linked`, `changed`, `relinked`, `invalid`, `refused`) for an editor or a coding agent. Without `--build` it waits for a build you run yourself. Linking grants every declared capability without a review (it is a development shortcut), so test the real install path before you publish. On macOS the profile is `~/Library/Application Support/Mini`; set `MINI_HOME` to use another.

## 5. Publish

There are three levels, each one a step wider than the last:

1. **Keep it local.** `mini app install` with the default `--scope user` is private to you. Done.
2. **Share a file.** Send the `.minipkg`; anyone can run the same `mini app install`. They see the permission review.
3. **Publish to a portal.** In Mini, open **Library › Publish**, pick a portal account and a scope (just me, a project, a workspace, the organisation, or public), and choose the `.minipkg`. Your organisation's approver decides; see [Packaging and publishing](publishing.md).

## Where next

- Add a second action and see how agents find it: [Actions and agents](actions-and-agents.md).
- Add a capability such as files or the network: [Capabilities guide](capabilities.md).
- Appear on the Dashboard with a widget: [the widget walkthrough](examples.md#build-a-tiny-widget-app-end-to-end).
