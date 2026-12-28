// What an app's worker may not name: a worker runs in Mini's own engine (docs/CONTRACT.md § "What a worker has"), not on a page and
// not in Node, but its unit tests run in Node, where all of this exists. So a worker that names `fetch` passes every test and fails
// for the person, and often in silence, because the line stands in a try. This bundles every worker as it ships and lists each such
// name that the code reaches for. `node tools/worker-globals.mjs` prints them; the test beside it fails on one.
import { existsSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const req = createRequire(import.meta.url);
const esbuild = createRequire(req.resolve("vite/package.json"))("esbuild");

/** On a page or in Node, and not in a worker. */
export const MISSING = [
  "fetch", "Headers", "Request", "Response", "FormData", "Blob", "File", "FileReader", "WebSocket", "EventSource", "XMLHttpRequest",
  "atob", "btoa", "setInterval", "clearInterval", "setImmediate", "requestAnimationFrame", "requestIdleCallback", "performance",
  "Event", "EventTarget", "CustomEvent", "MessageChannel", "BroadcastChannel", "ReadableStream", "TextDecoderStream", "DOMException", "DOMParser",
  "window", "document", "navigator", "location", "localStorage", "sessionStorage", "indexedDB", "alert", "confirm",
  "process", "Buffer", "require", "WebAssembly", "eval",
];

/** Files that may name one: the file, then the names. */
export const ALLOWED = {
  // Both are handed another way in a worker, before they come to these (ui/filetext/src/headless.ts).
  "ui/filetext/src/office.ts": ["DOMParser"],
  "ui/filetext/src/zip.ts": ["ReadableStream"],
  // They ask first (`typeof performance`) and have another way.
  "apps/moldable/src/core/clock.ts": ["performance"],
  "ui/tables/src/file/plain.ts": ["performance"],
  // Without a page it counts a middling width for each letter.
  "ui/boardkit/src/still.ts": ["document"],
  "ui/tables/src/file/work.ts": ["MessageChannel"],
  // Reached only where there is a `DecompressionStream`, which a worker has not (plain.ts unpacks there).
  "ui/tables/src/file/zip.ts": ["ReadableStream"],
  // Tries it, and keeps the value in memory where there is none; inside Mini it uses the app's own storage.
  "apps/creative/src/kept.ts": ["localStorage"],
  // Never run by the worker: Builder writes this function's text into the page of the app it makes.
  "apps/builder/src/core/visualRuntime.ts": ["FormData", "document"],
};

const mark = (name) => `__notInAWorker_${name}`;

function scanBundleText(text) {
  const found = [];
  let file = "";
  for (const line of text.split("\n")) {
    const at = /^\/\/ (\S+\.\w+)$/.exec(line);
    if (at) file = at[1];
    for (const [, name] of line.matchAll(/__notInAWorker_(\w+)/g)) if (!ALLOWED[file]?.includes(name)) found.push({ file, name, line: line.trim().replaceAll("__notInAWorker_", "") });
  }
  return found;
}

const DEFINE_MISSING = Object.fromEntries(MISSING.map((n) => [n, mark(n)]));
const RAW_PLUGIN = {
  name: "raw",
  setup(b) {
    b.onResolve({ filter: /\?raw$/ }, (a) => ({ path: join(a.resolveDir, a.path.slice(0, -4)), namespace: "raw" }));
    b.onLoad({ filter: /.*/, namespace: "raw" }, () => ({ contents: "", loader: "text" }));
  },
};

/** `[{ file, name, line }]` for one worker's source. */
export async function missingIn(entry, base = root) {
  const out = await esbuild.build({
    entryPoints: [entry], bundle: true, write: false, format: "esm", logLevel: "silent", absWorkingDir: base, legalComments: "none",
    // Only a name that nothing in the bundle declares is replaced, so an app's own `confirm` or `location` is left alone.
    define: DEFINE_MISSING,
    plugins: [RAW_PLUGIN],
    loader: { ".md": "text", ".css": "empty", ".svg": "text" },
  });
  return scanBundleText(out.outputFiles[0].text);
}

/** Every app that has a worker, and what it names. */
export async function allWorkers(base = root) {
  const apps = readdirSync(join(base, "apps")).filter((a) => existsSync(join(base, "apps", a, "src/worker.ts")));
  if (apps.length === 0) return [];
  const entryPoints = Object.fromEntries(apps.map((app) => [app, join(base, "apps", app, "src/worker.ts")]));
  const out = await esbuild.build({
    entryPoints, outdir: "__virtual__", bundle: true, write: false, format: "esm", logLevel: "silent", absWorkingDir: base, legalComments: "none",
    define: DEFINE_MISSING,
    plugins: [RAW_PLUGIN],
    loader: { ".md": "text", ".css": "empty", ".svg": "text" },
  });
  const byApp = new Map();
  for (const f of out.outputFiles) {
    const app = f.path.split(/[\\/]/).pop().replace(/\.js$/, "");
    byApp.set(app, scanBundleText(f.text));
  }
  return apps.map((app) => ({ app, missing: byApp.get(app) ?? [] }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const bad = (await allWorkers()).flatMap(({ app, missing }) => missing.map((m) => `${app}: ${m.name} in ${m.file}\n    ${m.line.slice(0, 160)}`));
  console.log(bad.length ? bad.join("\n") : "No worker names what a worker does not have.");
  process.exitCode = bad.length ? 1 : 0;
}
