// What the dev host adds for a person at work on one app: the app's own folder in place of a package (loaded again after every
// build), its `dev.json`, and the page at `/` with the screen, the widgets, the launcher and the switches.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");

/** Capabilities a person is not asked about (mini-contract `AUTO_GRANTED`), so there is no "no" to try. */
export const ALWAYS_ALLOWED = ["storage.kv", "storage.docs", "notify", "shell.sidebar"];

const isMap = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * `dev.json` beside manifest.json: what an app starts with here, so a team shares one scene.
 * `data`: storage keys and values. `answers`: what other apps' actions, and capability calls ("net.fetch/request"), answer. `refused`: capabilities the person said no to.
 */
export function readScene(folder) {
  const file = join(folder, "dev.json");
  const none = { data: {}, answers: {}, refused: [] };
  if (!existsSync(file)) return none;
  let raw;
  try { raw = JSON.parse(readFileSync(file, "utf8")); } catch (e) { throw new Error(`${file} is not valid JSON: ${e.message}`); }
  if (!isMap(raw)) throw new Error(`${file} must be an object: { "data": {}, "answers": {}, "refused": [] }`);
  for (const k of Object.keys(raw)) if (!Object.hasOwn(none, k)) throw new Error(`${file} has "${k}", which means nothing here. Use "data", "answers" and "refused".`);
  if (raw.data !== undefined && !isMap(raw.data)) throw new Error(`${file}: "data" must be an object of storage keys and values.`);
  if (raw.answers !== undefined && !isMap(raw.answers)) throw new Error(`${file}: "answers" must be an object of action ids and what they answer.`);
  if (raw.refused !== undefined && !(Array.isArray(raw.refused) && raw.refused.every((c) => typeof c === "string"))) throw new Error(`${file}: "refused" must be a list of capability ids.`);
  return { ...none, ...raw };
}

/** The built package of an app folder: its `dist/`, or the folder itself when nothing is built (a `--script` service). */
export function builtRoot(folder) {
  return existsSync(join(folder, "package.json")) ? join(folder, "dist") : folder;
}

/** The manifest of a built folder, or null while there is none that can be read. */
export function builtManifest(folder) {
  try {
    const m = JSON.parse(readFileSync(join(builtRoot(folder), "manifest.json"), "utf8"));
    return typeof m?.id === "string" && typeof m?.version === "string" ? { ...m, actions: m.actions ?? [], capabilities: m.capabilities ?? [] } : null;
  } catch { return null; }
}

/** Changes whenever a built file does. A build in progress changes it again, so the caller waits for two equal readings. */
export function stamp(folder) {
  const parts = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name.startsWith(".")) continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else { const s = statSync(p); parts.push(`${p}:${s.mtimeMs}:${s.size}`); }
    }
  };
  try { walk(builtRoot(folder)); } catch { return ""; }
  return parts.sort().join("\n");
}

/** Whether `actions.invoke` as declared reaches this action (mini_contract::invoke_scope `allows_call`). */
export function reaches(declared, action, readsOnly) {
  if (declared.actions === undefined) return true;
  return Array.isArray(declared.actions) && declared.actions.some((p) => (typeof p === "string" && p.startsWith("*.") ? readsOnly && action.endsWith(p.slice(1)) : p === action));
}

const WHERE_KEYS = ["url", "href", "path", "cwd", "domain", "host"];
const TYPES = { string: (v) => typeof v === "string", number: (v) => typeof v === "number", integer: (v) => Number.isInteger(v), boolean: (v) => typeof v === "boolean", array: Array.isArray, object: isMap };
/**
 * What is wrong with an action's input, in the words of crates/mini-host/src/dispatch.rs (`validate_input`, `check_undeclared`),
 * or null. As there, only the outermost fields are looked at: enums, limits and what is inside a list are the worker's to check.
 * A person may send a field the action does not list; an app may too, unless it names a place (a `url`, a `path`).
 */
export function inputProblem(def, input, fromApp) {
  const schema = def.input ?? {};
  if (schema.type === "object") {
    if (input !== null && input !== undefined && !isMap(input)) return `${def.id} expects an object as input.`;
    const given = input ?? {};
    for (const k of Array.isArray(schema.required) ? schema.required : []) if (!Object.hasOwn(given, k)) return `${def.id} needs ${k}.`;
    for (const [k, v] of Object.entries(given)) {
      const t = isMap(schema.properties) && Object.hasOwn(schema.properties, k) ? schema.properties[k]?.type : undefined;
      if (typeof t === "string" && v !== null && TYPES[t] && !TYPES[t](v)) return `${k} must be a ${t}.`;
    }
  }
  const place = fromApp && isMap(input) && Object.keys(input).find((k) => WHERE_KEYS.includes(k) && !Object.hasOwn(schema.properties ?? {}, k));
  return place ? `${def.id} does not take ${place}.` : null;
}

let bundled;
/** The page's script and styles, built from the kit in this working tree the first time they are asked for. */
export function workbenchFiles() {
  bundled ??= (async () => {
    const fromSdk = createRequire(join(root, "sdk/js/package.json"));
    const esbuild = createRequire(fromSdk.resolve("vite/package.json"))("esbuild");
    const { outputFiles } = await esbuild.build({
      entryPoints: [join(here, "workbench/page.tsx")], bundle: true, write: false, outdir: "out", format: "esm", target: "es2022", jsx: "automatic", jsxImportSource: "preact",
      alias: { "@mini/kit": join(root, "ui/kit/src/index.ts"), "@mini/sdk": join(root, "sdk/js/src/index.ts") },
      nodePaths: ["ui/kit", "sdk/js"].map((p) => join(root, p, "node_modules")), loader: { ".woff2": "dataurl", ".svg": "dataurl", ".png": "dataurl" }, logLevel: "error",
      define: { "process.env.NODE_ENV": '"production"' },
    });
    const file = (ext) => outputFiles.find((f) => f.path.endsWith(ext))?.text ?? "";
    return { "page.js": file(".js"), "page.css": file(".css") };
  })();
  return bundled;
}
export const workbenchHtml = () => readFileSync(join(here, "workbench/page.html"), "utf8");
