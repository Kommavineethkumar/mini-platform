# Building a mini app (first-party and third-party)

## Folder layout

```
apps/<name>/
  package.json        "name": "@mini-app/<name>", scripts: build (→ dist/), typecheck, test
  manifest.json       see CONTRACT.md § 2
  icon.svg            16-px-grid stroke icon, stroke="currentColor"
  index.html          Vite entry for the UI (if the app has views)
  src/main.tsx        UI code (Preact recommended; any framework that builds to static files works)
  src/worker.ts       optional; built to dist/worker.js as a single ES module with no imports
  vite.config.ts      uses the shared preset from @mini/sdk/vite (base "./", outDir dist/ui)
dist/                 build output = package root: manifest.json, icon.svg, worker.js?, ui/**
```

`node tools/pack-apps.mjs` zips every `apps/*/dist` into `packages/.local/<appId>.minipkg` and writes `packages/.local/catalog.json` (`[{packageId, version, sha256, size, manifest}]`). The host embeds these files as the **local catalog**; `mini portal --seed-demo` publishes the same files to a portal. `packages/.local/` is ignored by Git. Catalog entries carry `publisher` as a display-name string (the manifest keeps `{id, name}`).

**What apps share is embedded once.** A package is whole on its own, but the binary cuts the embedded packages at the edges of their files and keeps equal pieces once (`crates/mini-assets/src/pieces.rs`); joined again they are the same bytes, with the same SHA-256. Apps make the most of it by naming a group in their `package.json`: `"mini": { "runtime": "everyday" }` for a small app, `"tools"` for one with many parts. The build then makes one set of files of the parts of the kit, the SDK and Preact that the group's apps use between them, and each package carries the ones its app needs: byte for byte the same in each package that has them, so another small app adds about 50 KB to the binary instead of about 200 KB. In such an app import names in braces (`import { Button } from "@mini/kit"`), not `* as kit`, also from a file of the kit or the SDK (`@mini/kit/src/platform`): a page then has one copy of what listens or remembers there; an edit in one of the apps rebuilds the group. What the app imports from its start (`src/main.tsx` and all it imports with `import … from`) is read before it shows anything; what only a part loaded later uses (`import("./Export")`) comes with that part. The build cuts between the functions and plain values of a file too (`tools/esbuild-split.mjs`): what only later parts use of a file the start needs is loaded with them, so a file need not be cut by hand for that. So put what few people open, and every large part of it, behind an `import()`: `laterPart` (`@mini/kit`) makes a component of one, read when it is first drawn, or with `{ soon: true }` once the first screen is up. Name an app's parts in one file (`apps/creative/src/later.ts`) and import it where the part was imported, so the stylesheet keeps its order. The stylesheet is the group's: one for all its apps.

## SDK (`@mini/sdk`) at a glance

```ts
import { mini } from "@mini/sdk";

const init = await mini.ready();                 // handshake with the shell; init.context, init.view, init.theme
mini.ui.setTitle("Notes", "3 notes");
const notes = (await mini.kv.get("notes")) ?? [];
await mini.kv.set("notes", notes);
const r = await mini.invoke("notes.create.v1", { text: "hi" });   // typed action through the dispatcher
for await (const chunk of mini.model.complete({ messages })) { … } // streaming, keys never visible; pass { signal } as a second argument to cancel
const term = await mini.pty.spawn({ cols: 80, rows: 24 }); const conn = mini.pty.connect(term.id);
mini.handle("notes.open.v1", async (input) => ({ ok: true }));    // handler "ui" actions
mini.on("theme", (t) => …); mini.on("context", (c) => …);
```

Workers:

```ts
import type { WorkerCtx } from "@mini/sdk/worker";
export default {
  async "notes.create.v1"(input: { text: string }, ctx: WorkerCtx) { … return { id }; },
};
```

## Menu bar and notch island

While Mini runs in the background its menu bar popover (and, on a MacBook with the setting on, the notch island) shows what your app is doing. You contribute data; the shell draws it, so there is no frame and nothing to style. The window opens on one box (Chat, Build, Note), what waits for the person, what is at work and what to go back to; its control panel holds switches and the actions the person pinned.

- **A widget**: add `"menubar"` to its `placements`. The person can then place it with "Add to menu bar" in the Widget Gallery. It is drawn as one line: the title and the text of the widget's `glance` (at most 24 characters, no names or titles). The first of the widget's `actions` is a button on the row ("Pause", "Lock now"), pressed without opening Mini; give it a short label, which is cut at 24 characters. A widget with rows, a second button or an `add` box opens in place when its row is pressed: at most four rows with their tick boxes and buttons, the widget's buttons, the box, and "Open <app>" (one widget at a time; a press on any other row opens the app). A row marked `private: true` is never named there, only counted ("2 more, with private names"), and so is every row of a widget whose data is `private` as a whole or whose `privacy` is `secret`; mark what should not be read over a shoulder. Return `kind: "empty"` when there is nothing to say and the row is left out. Three widgets are there from the start, each until the person turns it off in Settings › Menu bar: Schedule's next event, Focus's timer and Team board's open tasks.

  ```jsonc
  { "id": "summary", "title": "System", "action": "sysmon.widget.summary.v1", "placements": ["sidebar", "topbar", "menubar", "dashboard"] }
  ```

- **Quick actions**: nothing new. The actions you declare under `topbar.actions` can be pinned to the menu bar by the person and run the same way.
- **Live activities and status items** (`mini.notify.activity`, `mini.notify.status`): they appear on their own, with their buttons. The person can hide them per app in Settings › Menu bar.
- **Runs, chats and sessions**: nothing new. A sidebar entry of kind `run` that is going and offers a `stop` action is listed under Working now with Stop; entries of kind `chat` or `session` with a time are offered under Pick up where you left off, with at most one live session that is on or over. A private entry's title is never shown there.

Everything shown is redacted while Mini is locked or Presenting, and quiet under Do Not Disturb. Contract: `docs/CONTRACT.md` § 3.7.

## Publishing

Pack with `node tools/pack-apps.mjs --apps notes` (→ `packages/.local/<appId>.minipkg`); scaffold a new app with `node tools/create-app.mjs <name>`. Install locally with `mini app install <file.minipkg> [--scope user|workspace|project] [--yes]`. Publish from Library › Publish in the shell, or `POST /api/v1/packages/publish` with `scope: {kind, id}` (kind `personal`/`user`, `project`, `workspace`, `org`, `public`; `id` as shown in the contexts tree; HOST_API § Apps). `mini app new|dev|pack|publish` are not implemented yet. User scope is private to you; project, workspace and org scopes wait for an approver (PORTAL_API.md § Roles). For hot reload, start `mini serve --dev` and `POST /api/v1/dev/link {path}`.

Regression: `python3 tools/e2e-demo.py` (end-to-end through the real binary) and `node tools/shell-shots.mjs` (shell screenshots); per-app browser tests live in `tools/e2e/`.
