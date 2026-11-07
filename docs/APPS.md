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

`node tools/pack-apps.mjs` zips every `apps/*/dist` into `packages/<appId>.minipkg` and writes `packages/catalog.json` (`[{packageId, version, sha256, size, manifest}]`). The host embeds `packages/` as the **local catalog**; `mini portal --seed-demo` publishes the same files to a portal. Catalog entries carry `publisher` as a display-name string (the manifest keeps `{id, name}`).

## SDK (`@mini/sdk`) at a glance

```ts
import { mini } from "@mini/sdk";

const init = await mini.ready();                 // handshake with the shell; init.context, init.view, init.theme
mini.ui.setTitle("Notes", "3 notes");
const notes = (await mini.kv.get("notes")) ?? [];
await mini.kv.set("notes", notes);
const r = await mini.invoke("notes.create.v1", { text: "hi" });   // typed action through the dispatcher
for await (const chunk of mini.model.complete({ messages })) { … } // streaming, keys never visible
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

## Publishing

Pack with `node tools/pack-apps.mjs --apps notes` (→ `packages/<appId>.minipkg`); scaffold a new app with `node tools/create-app.mjs <name>`. Install locally with `mini app install <file.minipkg> [--scope user|workspace|project] [--yes]`. Publish from Library › Publish in the shell, or `POST /api/v1/packages/publish` with `scope: {kind, id}` (kind `personal`/`user`, `project`, `workspace`, `org`, `public`; `id` as shown in the contexts tree; HOST_API § Apps). `mini app new|dev|pack|publish` are not implemented yet. User scope is private to you; project, workspace and org scopes wait for an approver (PORTAL_API.md § Roles). For hot reload, start `mini serve --dev` and `POST /api/v1/dev/link {path}`.

Regression: `python3 tools/e2e-demo.py` (end-to-end through the real binary) and `node tools/shell-shots.mjs` (shell screenshots); per-app browser tests live in `tools/e2e/`.
