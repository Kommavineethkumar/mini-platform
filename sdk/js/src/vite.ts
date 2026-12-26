/// <reference types="node" />
/// <reference types="vitest/config" />
// `@mini/sdk/vite` — one-line Vite config for a mini app:
//
//   // vite.config.ts
//   import { defineMiniApp } from "@mini/sdk/vite";
//   export default defineMiniApp({ root: import.meta.dirname });
//
// Builds the UI into dist/ui (base "./"), copies manifest.json + icon.svg into dist/, and bundles
// src/worker.ts (if present) into one dependency-free, fully minified ES module dist/worker.js. `dist/` is the package root.
// The kit's base stylesheets and fonts are not copied into the app: its pages link the host's `/shared/v1/` copies.
//
// Headless kinds (services, plugins, packs, extensions; docs/design/app-kinds.md) pass `headless: true`: there is no index.html, no
// UI build, only the worker. Files under `static/` (skills/, extension/, artifacts) are copied into dist/ as they are, in any mode.
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mergeConfig, type Plugin, type UserConfig } from "vite";
// Explicit .ts, and no import of the SDK's other files but themeLook.ts (which imports nothing, for the boot script's names): Node loads this file itself when it reads a vite.config.ts, and does not guess extensions.
// (The version-range grammar of extends[].range is left to `mini app check` and the host.)
import { kindProblems } from "@mini/types/kinds.ts";
import { satisfies, validRange } from "./semver.ts";
import { widgetProblems } from "@mini/types/widgets.ts";
import { needsComputerProblem } from "@mini/types/needsComputer.ts";
import { requiresProblem } from "@mini/types/requires.ts";
import { launcherProblem } from "@mini/types/launcher.ts";
import { installHome } from "@mini/types/homeBoot.ts";
import { LOOK_PROPS } from "./themeLook.ts";

export interface MiniAppOptions {
  /** The app folder (the one holding manifest.json). Pass `import.meta.dirname` (or `import.meta.url`). */
  root: string;
  /** Worker source relative to root. Default: `src/worker.ts` (or `.js`) when it exists. */
  worker?: string;
  /** Build a complete package somewhere other than dist/. Use a new or empty directory, resolved from root. */
  packageDir?: string;
  /** Extra Vite config merged over the preset. */
  vite?: UserConfig;
  /** No UI: build only the worker and copy the manifest, icon and `static/`. For services, plugins, packs and extensions. */
  headless?: boolean;
  /** Rewrite @mini/kit woff2 fonts to host-shared `/shared/v1/fonts/*` at build time (default true). */
  sharedFonts?: boolean;
  /**
   * Leave the kit's base stylesheets (tokens, tactile, keyboard, flow, linux) out of the app's CSS and link the host's shared
   * `/shared/v1/kit.css` from each page that uses them (default true). Pass false for a build that must carry its own copy
   * (a page served by something other than a Mini host).
   */
  sharedKitCss?: boolean;
}

/**
 * JSX for Preact, and the names a React library asks for. Vite's own compiler does it; Preact's preset brought six more packages
 * into every app's build (a page prerenderer and an HTML parser among them) for a hot reload that an app inside Mini does not have.
 */
function preactJsx(): Plugin {
  return {
    name: "mini-preact-jsx",
    config: () => ({
      esbuild: { jsx: "automatic", jsxImportSource: "preact" },
      resolve: { alias: { "react-dom/test-utils": "preact/test-utils", "react-dom": "preact/compat", "react/jsx-runtime": "preact/jsx-runtime", react: "preact/compat" } },
      optimizeDeps: { include: ["preact", "preact/jsx-runtime", "preact/jsx-dev-runtime"] },
    }),
  };
}

const SHARED_FONT_RE = /(?:\.\/)?fonts\/(GoogleSans(?:Code)?-Variable-Latin\.woff2)/g;

/** Rewrites kit `@font-face` font URLs to the host's shared `/shared/v1/fonts/*` endpoint so apps do not duplicate 71 KB of woff2 per bundle. */
function miniSharedFonts(): Plugin {
  return {
    name: "mini-shared-fonts",
    apply: "build",
    enforce: "pre",
    transform(code, id) {
      const cleanId = id.split("?", 1)[0];
      if (!cleanId.endsWith(".css") || !code.includes("GoogleSans")) return null;
      const rewritten = code.replace(SHARED_FONT_RE, "/shared/v1/fonts/$1");
      return rewritten === code ? null : { code: rewritten, map: null };
    },
  };
}

/** Where a Mini host serves the kit's base stylesheets, as one file shared by every app. */
export const SHARED_KIT_CSS_HREF = "/shared/v1/kit.css";
/** The five stylesheets `@mini/kit` loads for every app, by resolved path (the workspace's `ui/kit`, or an installed `@mini/kit`). Not `widgets.css`. */
const KIT_BASE_CSS_RE = /\/(?:ui\/kit|@mini\/kit)\/src\/(?:tokens|tactile|keyboard|flow|linux)\.css$/;
const STYLESHEET_LINK_RE = /([ \t]*)<link\b[^>]*\brel=["']?stylesheet\b[^>]*>/i;

/** True for a module id that is one of the kit's base stylesheets imported as CSS. An id with a query (`?raw`, `?inline`, `?url`) asks for the text or a URL, and keeps it. */
export function isKitBaseCss(id: string): boolean {
  return !id.includes("?") && KIT_BASE_CSS_RE.test(id.replaceAll("\\", "/"));
}

/**
 * Keeps the kit's base stylesheets (about 77 KB) out of every app's bundle: each one becomes an empty module, and a page whose
 * modules reach one links the host's shared copy instead. The link goes right before the page's first stylesheet link (Vite's
 * own, at the end of `<head>`), which is where the kit's rules stood when they led the app's bundle, so the cascade is the
 * same. A page that reaches none of them (a second entry without the kit) gets no link.
 */
function miniSharedKitCss(): Plugin {
  /** Ids of the kit stylesheets emptied so far. Kept across a watch rebuild, which does not transform an unchanged file again. */
  const emptied = new Set<string>();
  /** Every module that reaches an emptied stylesheet, through imports now or later: the pages among them need the link. */
  let reaching = new Set<string>();
  return {
    name: "mini-shared-kit-css",
    apply: "build",
    enforce: "pre",
    transform(_code, id) {
      if (!isKitBaseCss(id)) return null;
      emptied.add(id);
      return { code: "", map: null };
    },
    // Walked on the module graph, not the chunks: an emptied stylesheet is dropped from the chunk that imported it.
    buildEnd() {
      reaching = new Set();
      const queue = [...emptied];
      for (const id of queue) {
        const info = reaching.has(id) ? null : this.getModuleInfo(id);
        if (!info) continue;
        reaching.add(id);
        queue.push(...info.importers, ...info.dynamicImporters);
      }
    },
    transformIndexHtml: {
      order: "post",
      handler(html, ctx) {
        if (!reaching.has(ctx.filename.replaceAll("\\", "/"))) return html;
        const link = `<link rel="stylesheet" href="${SHARED_KIT_CSS_HREF}">`;
        const headEnd = html.search(/<\/head\s*>/i);
        const first = STYLESHEET_LINK_RE.exec(headEnd < 0 ? "" : html.slice(0, headEnd));
        if (first) return `${html.slice(0, first.index)}${first[1]}${link}\n${html.slice(first.index)}`;
        return [
          { tag: "link", attrs: { rel: "stylesheet", href: SHARED_KIT_CSS_HREF }, injectTo: "head" },
        ];
      },
    },
  };
}

/**
 * The page's first frame in the shell's scheme and pack. The shell opens a frame on an address with `mb={"d":1|0,"t":{token:colour}}`
 * (ui/shell AppFrame `withBoot`); this classic script, loaded first in `<head>` and blocking, sets the `dark` class, `color-scheme`
 * and the pack's custom properties on the root before anything paints. It is a file of the app's own package, not inline, because
 * the host's CSP for an app allows no inline script. The SDK writes the same values when `init`/`pack` arrive, so nothing changes.
 * A page opened without `mb` (a tab, a dev server) is left as it is. `h` in it is where the person is (`Home`, @mini/types/homeBoot):
 * the script makes that the page's own way to write days, times and numbers, before a module of the app has made a formatter.
 */
export const BOOT_SCRIPT_FILE = "mini-boot.js";
export const BOOT_SCRIPT = `(function(){try{var q=new URLSearchParams(location.search).get("mb");if(!q)return;var b=JSON.parse(q),r=document.documentElement;
if(b.d===1)r.classList.add("dark");r.style.colorScheme=b.d===1?"dark":"light";var t=b.t;
if(t&&typeof t==="object")for(var k in t){var v=t[k];if(/^[a-z][a-z0-9-]{0,40}$/.test(k)&&typeof v==="string"&&v.length<80&&/^[#a-zA-Z0-9(),.%\\s/+-]+$/.test(v))r.style.setProperty("--"+k,v)}
if(b.c||b.m){var mm=typeof matchMedia==="function"?matchMedia("(prefers-contrast: more)"):null;
if(mm&&!mm.matches&&(r.dataset||{}).contrast!=="more"){var N=${JSON.stringify(LOOK_PROPS.map((p) => p.slice("--c-".length)))},c=b.c,ok=0,ms=[],i,x;
if(c&&typeof c==="object")for(var n in c){var w=c[n];if(N.indexOf(n)>=0&&typeof w==="string"&&w.length<80&&/^[#a-zA-Z0-9%\\s,-]+$/.test(w)){r.style.setProperty("--c-"+n,w);ok=1}}
if(Array.isArray(b.m))for(i=0;i<b.m.length&&ms.length<12;i++){x=b.m[i];if(typeof x==="string"&&/^[a-z][a-z0-9-]{0,20}$/.test(x)&&ms.indexOf(x)<0)ms.push(x)}
if((ok||ms.length)&&r.setAttribute)r.setAttribute("data-look",ms.join(" "))}}}catch(e){}})();
(function(){try{var h=JSON.parse(new URLSearchParams(location.search).get("mb")).h;if(!h)return;new Intl.DateTimeFormat(h.dates);new Intl.NumberFormat(h.numbers);
(${installHome})(window,h)}catch(e){}})();
`;
function miniBootScript(): Plugin {
  return {
    name: "mini-boot-script",
    apply: "build",
    generateBundle() { this.emitFile({ type: "asset", fileName: BOOT_SCRIPT_FILE, source: BOOT_SCRIPT }); },
    transformIndexHtml: { order: "post", handler: () => [{ tag: "script", attrs: { src: `./${BOOT_SCRIPT_FILE}` }, injectTo: "head-prepend" }] },
  };
}

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const ID = /^[a-z0-9.-]{3,100}$/;

/** True for a plain relative `.svg` path: no `.`/`..`/empty segments, no absolute, drive or backslash paths. */
function isIconLayerPath(v: unknown): boolean {
  return typeof v === "string" && v.length > 4 && v.length <= 200 && /\.svg$/i.test(v) && !v.startsWith("/")
    && !/[\\:\0]/.test(v) && !v.split("/").some((seg) => seg === "" || seg === "." || seg === "..");
}

/** Problems with a manifest that the host would reject at install time. Empty array = fine. */
export function checkManifest(m: any): string[] {
  const p: string[] = [];
  if (!m || typeof m !== "object") return ["manifest.json is not an object"];
  if (m.schema !== "mini.app/v1") p.push('schema must be "mini.app/v1"');
  if (typeof m.id !== "string" || !ID.test(m.id)) p.push("id must be reverse-DNS: [a-z0-9.-], 3-100 chars");
  if (typeof m.name !== "string" || !m.name) p.push("name is required");
  if (typeof m.version !== "string" || !SEMVER.test(m.version)) p.push("version must be semver (1.0.0)");
  if (!m.publisher || typeof m.publisher.id !== "string" || typeof m.publisher.name !== "string") p.push("publisher {id, name} is required");
  // Icon layers: the same rules as mini-contract's Manifest::validate (1 to 12 distinct .svg files inside the package).
  if (m.iconLayers !== undefined) {
    const layers = m.iconLayers;
    if (!Array.isArray(layers) || layers.length < 1 || layers.length > 12) p.push("iconLayers needs 1 to 12 entries");
    else {
      for (const l of layers) if (!isIconLayerPath(l)) p.push(`iconLayers entry ${JSON.stringify(l)} must be an .svg file inside the package (no .., no absolute path)`);
      if (new Set(layers).size !== layers.length) p.push("iconLayers lists a file twice");
    }
  }
  // `entry` may be left out: packs and extensions have no UI and no worker.
  if (m.entry !== undefined && (!m.entry || typeof m.entry !== "object")) p.push("entry must be an object {ui?, worker?}");
  for (const [i, v] of (Array.isArray(m.views) ? m.views : []).entries()) if (!v?.id || !Array.isArray(v.slots) || !v.slots.length) p.push(`views[${i}] needs id and slots`);
  const seen = new Set<string>();
  for (const [i, a] of (Array.isArray(m.actions) ? m.actions : []).entries()) {
    if (!a?.id || !/^[a-z0-9_.-]+\.v\d+$/i.test(a.id)) p.push(`actions[${i}].id must look like "notes.create.v1"`);
    else if (seen.has(a.id)) p.push(`duplicate action id ${a.id}`);
    else seen.add(a.id);
    if (!["none", "local", "external", "destructive"].includes(a?.sideEffect)) p.push(`actions[${i}].sideEffect must be none|local|external|destructive`);
    if (!["worker", "ui"].includes(a?.handler)) p.push(`actions[${i}].handler must be worker|ui`);
  }
  // Widgets (CONTRACT § 3.7) and intents (§ 3.8): the same rules as mini-contract's Manifest::validate.
  const actions = new Map<string, any>((Array.isArray(m.actions) ? m.actions : []).map((a: any) => [a?.id, a]));
  const views = new Set((Array.isArray(m.views) ? m.views : []).map((v: any) => v?.id));
  const wseen = new Set<string>();
  for (const [i, w] of (Array.isArray(m.widgets) ? m.widgets : []).entries()) {
    if (!w?.id || !/^[A-Za-z0-9._-]{1,100}$/.test(w.id)) p.push(`widgets[${i}].id must be 1-100 characters of a-z, 0-9, . - _`);
    else if (wseen.has(w.id)) p.push(`duplicate widget ${w.id}`);
    else wseen.add(w.id);
    if (typeof w?.title !== "string" || !w.title.trim()) p.push(`widgets[${i}].title is required`);
    if (!(w?.source && !w?.action)) {
      const a = actions.get(w?.action);
      if (!a) p.push(`widgets[${i}].action ${w?.action} is not one of this app's actions`);
      else if (a.sideEffect !== "none") p.push(`widgets[${i}].action ${w.action} must have sideEffect "none"`);
    }
    p.push(...widgetProblems(m, w, `widgets[${i}]`)); // placements, preview, detail, source, needs (AK8, AK19)
    const sizes: unknown[] = Array.isArray(w?.sizes) ? w.sizes : [];
    if (sizes.some((s) => !["s", "m", "l", "xl"].includes(s as string))) p.push(`widgets[${i}].sizes must be s, m, l or xl`);
    if (w?.defaultSize !== undefined && !(sizes.length ? sizes : ["s", "m", "l", "xl"]).includes(w.defaultSize)) p.push(`widgets[${i}].defaultSize must be one of its sizes`);
    if (w?.refreshSec !== undefined && !(typeof w.refreshSec === "number" && w.refreshSec >= 30)) p.push(`widgets[${i}].refreshSec must be at least 30`);
  }
  for (const [i, it] of (Array.isArray(m.intents) ? m.intents : []).entries()) {
    if (typeof it?.intent !== "string" || !/^[a-z0-9][a-z0-9._-]{1,98}[a-z0-9]$/.test(it.intent) || !it.intent.includes(".")) p.push(`intents[${i}].intent must look like share.url`);
    if (typeof it?.title !== "string" || !it.title.trim()) p.push(`intents[${i}].title is required`);
    if (!!it?.action === !!it?.view) p.push(`intents[${i}] needs exactly one of action or view`);
    else if (it.action && !actions.has(it.action)) p.push(`intents[${i}].action ${it.action} is not one of this app's actions`);
    else if (it.view && !views.has(it.view)) p.push(`intents[${i}].view ${it.view} is not one of this app's views`);
    if (it?.map !== undefined && it?.view) p.push(`intents[${i}].map only applies to an action`);
  }
  // Kinds (AK1) and packs (AK13): the same install errors the host reports, from the same fixture-tested rules.
  p.push(...kindProblems(m, { validRange, satisfies }));
  // Needs a computer (CONTRACT § 2): optional, a boolean when present.
  const nc = needsComputerProblem(m);
  if (nc) p.push(nc);
  // Requires (CONTRACT § 2): optional, only capabilities the manifest declares, once each.
  const rq = requiresProblem(m);
  if (rq) p.push(rq);
  // Launcher commands (CONTRACT § 2): the host's rules and words, from the same fixture.
  const lp = launcherProblem(m);
  if (lp) p.push(lp);
  return p;
}

function rootDir(root: string): string {
  return root.startsWith("file:") ? dirname(fileURLToPath(root)) : resolve(root);
}

/** Bundles one worker source into the single module `out`, and answers its table of actions and the files it was made from. */
async function bundleWorker(entry: string, out: string): Promise<{ table: Record<string, unknown>; inputs: string[] }> {
  // Bundle and minify the worker directly with esbuild (~15ms vs ~300ms for a nested Vite/Rollup build + re-minify).
  const req = createRequire(import.meta.url);
  const esbuild = createRequire(req.resolve("vite/package.json"))("esbuild");
  const built = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    format: "esm",
    target: "es2020",
    minify: true,
    charset: "utf8",
    sourcemap: false,
    metafile: true,
    write: false,
    logLevel: "warning",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [
      {
        name: "mini-worker-raw-query",
        setup(b: {
          onResolve: (
            opts: { filter: RegExp },
            cb: (args: { path: string; resolveDir: string }) => { path: string; namespace: string },
          ) => void;
          onLoad: (
            opts: { filter: RegExp; namespace: string },
            cb: (args: { path: string }) => { contents: string; loader: string },
          ) => void;
        }) {
          b.onResolve({ filter: /\?raw$/ }, (args: { path: string; resolveDir: string }) => ({
            path: resolve(args.resolveDir, args.path.slice(0, -4)),
            namespace: "mini-raw",
          }));
          b.onLoad({ filter: /.*/, namespace: "mini-raw" }, (args: { path: string }) => ({
            contents: readFileSync(args.path, "utf8"),
            loader: "text",
          }));
        },
      },
    ],
  });
  // Sanity check: the worker must import nothing (the caller checks that it exports every action the manifest routes to it).
  const outputs = Object.values(built.metafile.outputs) as Array<{ imports?: Array<{ path: string }> }>;
  const imported = outputs.flatMap((o) => (o.imports ?? []).map((i) => i.path));
  if (imported.length) throw new Error(`[mini] dist/${basename(out)} has an import statement (${imported.join(", ")}): workers must be dependency-free single modules`);
  const inputs = Object.keys(built.metafile.inputs).map((f) => resolve(f)).filter((f) => !f.includes("node_modules") && existsSync(f));
  writeFileSync(out, built.outputFiles[0].contents);
  return { table: (await import(pathToFileURL(out).href + `?t=${Date.now()}`)).default ?? {}, inputs };
}

/** The icon files the manifest names, wherever they are. None while the manifest cannot be read: the build says why. */
function packageIcons(root: string): string[] {
  try {
    const m = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
    return [m.icon ?? "icon.svg", ...(Array.isArray(m.iconLayers) ? m.iconLayers : [])].filter((f) => typeof f === "string").map((f) => join(root, f)).filter((f) => existsSync(f));
  } catch { return []; }
}

/** Every file under `dir`, or none when it does not exist. */
function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(join(dir, e.name)) : e.isFile() ? [join(dir, e.name)] : []));
}

function miniPackage(root: string, outDir: string, uiOutDir: string, isolated: boolean, workerOpt?: string): Plugin {
  /** What the worker was last bundled from, for a file it shares that lives outside `src/`. */
  let workerInputs: string[] = [];
  let watching = false;
  let failed = false;
  async function pack() {
    const dist = outDir;
    mkdirSync(dist, { recursive: true });
    const manifestPath = join(root, "manifest.json");
    if (!existsSync(manifestPath)) throw new Error(`[mini] ${manifestPath} not found`);
    let manifest: ReturnType<typeof JSON.parse>;
    try { manifest = JSON.parse(readFileSync(manifestPath, "utf8")); } catch (e) { throw new Error(`[mini] manifest.json is not valid JSON: ${(e as Error).message}`); }
    const problems = checkManifest(manifest);
    if (problems.length) throw new Error(`[mini] manifest.json is invalid:\n  - ${problems.join("\n  - ")}`);
    copyFileSync(manifestPath, join(dist, "manifest.json"));
    const icon = join(root, manifest.icon ?? "icon.svg");
    if (existsSync(icon)) copyFileSync(icon, join(dist, manifest.icon ?? "icon.svg"));
    else console.warn(`[mini] no ${manifest.icon ?? "icon.svg"} found: the app will get a default icon`);
    // A listed layer that is missing fails the build, naming the file: a layered icon with a hole is never shipped.
    for (const layer of Array.isArray(manifest.iconLayers) ? (manifest.iconLayers as string[]) : []) {
      const from = join(root, layer);
      if (!existsSync(from)) throw new Error(`[mini] manifest.iconLayers lists ${layer} but ${from} does not exist`);
      mkdirSync(dirname(join(dist, layer)), { recursive: true });
      copyFileSync(from, join(dist, layer));
    }

    const staticDir = join(root, "static");
    if (existsSync(staticDir)) cpSync(staticDir, dist, { recursive: true });

    const entry = [workerOpt, "src/worker.ts", "src/worker.js"].filter(Boolean).map((f) => join(root, f!)).find((f) => existsSync(f));
    const workerOut = join(dist, "worker.js");
    // A watch keeps the last worker that built until the next one does.
    if (!entry || !watching) rmSync(workerOut, { force: true });
    const declared = manifest.entry?.worker as string | undefined;
    if (!entry) {
      if (declared) throw new Error(`[mini] manifest.entry.worker is "${declared}" but there is no src/worker.ts`);
      const needs = (manifest.actions ?? []).filter((a: any) => a.handler === "worker");
      if (needs.length) throw new Error(`[mini] actions with handler "worker" (${needs.map((a: any) => a.id).join(", ")}) need src/worker.ts`);
      return;
    }
    if (!declared) console.warn('[mini] src/worker.ts exists but manifest.entry.worker is not set: add "worker": "worker.js"');
    const { table, inputs } = await bundleWorker(entry, workerOut);
    workerInputs = inputs;
    const missing = (manifest.actions ?? []).filter((a: any) => a.handler === "worker" && typeof table[a.id] !== "function").map((a: any) => a.id);
    if (missing.length) throw new Error(`[mini] worker.js does not implement: ${missing.join(", ")}`);

    // The small worker the app's own widgets read from, when the manifest names one.
    const small = manifest.entry?.widgetWorker as string | undefined;
    if (!small) return;
    if (small !== "widget-worker.js") throw new Error(`[mini] manifest.entry.widgetWorker must be "widget-worker.js", which is built from src/widget-worker.ts`);
    const smallEntry = ["src/widget-worker.ts", "src/widget-worker.js"].map((f) => join(root, f)).find((f) => existsSync(f));
    if (!smallEntry) throw new Error(`[mini] manifest.entry.widgetWorker is "${small}" but there is no src/widget-worker.ts`);
    const read = await bundleWorker(smallEntry, join(dist, small));
    workerInputs = [...new Set([...workerInputs, ...read.inputs])];
    const asked = ((manifest.widgets ?? []) as { action?: string; source?: { app?: string; action?: string } }[]).map((w) => (w.source ? (w.source.app ? undefined : w.source.action) : w.action));
    const absent = [...new Set(asked)].filter((id) => id && typeof read.table[id] !== "function");
    if (absent.length) throw new Error(`[mini] widget-worker.js does not implement: ${absent.join(", ")}`);
  }
  return {
    name: "mini-app-package",
    apply: "build",
    buildStart() {
      watching = this.meta.watchMode;
      failed = false;
      // A watch keeps the last build that worked, so an open view does not go blank over a typing mistake.
      if (!isolated && !watching) rmSync(outDir, { recursive: true, force: true });
      // The page's own modules are watched already. The rest of the package is not part of them: the worker, the manifest, the
      // icons and `static/`. Without this, `vite build --watch` never noticed a change to an action.
      if (watching) for (const f of [join(root, "manifest.json"), ...["src", "static", "icon"].flatMap((d) => filesUnder(join(root, d))), ...workerInputs, ...packageIcons(root)]) this.addWatchFile(f);
    },
    buildEnd(error) { failed = !!error; },
    async closeBundle() {
      if (!watching) return pack();
      if (failed) return;
      // An error thrown here would end the watch: Vite closes a watched bundle with nobody waiting for the answer.
      try { await pack(); } catch (e) { console.error(`${(e as Error).message}\nThe last build that worked stays. Waiting for the next change.`); }
    },
    configResolved(c) {
      if (resolve(c.root, c.build.outDir) !== uiOutDir) {
        throw new Error("[mini] Set defineMiniApp({ packageDir }) to relocate a complete package, not Vite's build.outDir.");
      }
      if (isolated && existsSync(outDir) && readdirSync(outDir).length > 0) {
        throw new Error("[mini] The isolated packageDir must be empty.");
      }
    },
  };
}

/** Vite config for a mini app. */
/** Vitest setup files every mini app's tests run with: a working `localStorage` on every Node version
 *  (`@mini/types/testStorage.ts`). Resolved from here, so an app need not depend on `@mini/types` itself. */
export const TEST_SETUP_FILES: string[] = [createRequire(import.meta.url).resolve("@mini/types/testStorage.ts")];

/** An installed `@mini/kit` imports its own stylesheets, which Node cannot load: Vitest has to run it through Vite, as it does in the workspace. */
const TEST_SERVER = { deps: { inline: [/@mini[\\/]kit/] } };

function testPrebundleConfig(): { aliases: { find: RegExp; replacement: string }[]; server: { deps: { inline: RegExp[]; external?: RegExp[] } } } {
  const dir = process.env.VITEST ? process.env.MINI_TEST_PREBUNDLE_DIR : "";
  if (!dir) return { aliases: [], server: TEST_SERVER };
  const candidates: [RegExp, string][] = [
    [/^@mini\/types$/, join(dir, "types.mjs")],
    [/^@mini\/sdk$/, join(dir, "sdk.mjs")],
    [/^@mini\/kit$/, join(dir, "kit.mjs")],
  ];
  const aliases = candidates.filter(([, p]) => existsSync(p)).map(([find, replacement]) => ({ find, replacement }));
  if (!aliases.length) return { aliases: [], server: TEST_SERVER };
  return { aliases, server: { deps: { inline: [/@mini[\\/]kit/], external: [/mini-test-bundles/] } } };
}

export function defineMiniApp(opts: MiniAppOptions): UserConfig {
  const root = rootDir(opts.root);
  const packageDir = resolve(root, opts.packageDir ?? "dist");
  const outDir = join(packageDir, opts.headless ? ".headless" : "ui");
  const pack = miniPackage(root, packageDir, outDir, opts.packageDir !== undefined, opts.worker);
  const pre = testPrebundleConfig();
  const testCfg = { setupFiles: TEST_SETUP_FILES, css: false, server: pre.server };
  if (opts.headless) {
    // Vite wants something to bundle: a virtual empty module, not written to disk. The plugin does the packaging.
    const EMPTY = "\0mini-headless-empty";
    const empty: Plugin = { name: "mini-headless-empty", resolveId: (id) => (id === "mini-headless:empty" ? EMPTY : null), load: (id) => (id === EMPTY ? "export {};" : null) };
    const headless: UserConfig = {
      root, base: "./", plugins: [empty, pack],
      ...(pre.aliases.length ? { resolve: { alias: pre.aliases } } : {}),
      build: { outDir, emptyOutDir: false, write: false, rollupOptions: { input: "mini-headless:empty" } },
      test: testCfg,
    };
    return opts.vite ? mergeConfig(headless, opts.vite) : headless;
  }
  const base: UserConfig = {
    root,
    base: "./",
    plugins: [miniBootScript(), ...(opts.sharedKitCss !== false ? [miniSharedKitCss()] : []), ...(opts.sharedFonts !== false ? [miniSharedFonts()] : []), preactJsx(), pack],
    ...(process.env.VITEST ? { esbuild: { sourcemap: false } } : {}),
    resolve: {
      dedupe: ["preact", "preact/hooks", "@preact/signals"],
      ...(pre.aliases.length ? { alias: pre.aliases } : {}),
    },
    build: { outDir, emptyOutDir: true, target: "es2022", sourcemap: false, reportCompressedSize: false, chunkSizeWarningLimit: 1600, assetsInlineLimit: 8192 },
    server: { host: "127.0.0.1" },
    test: testCfg,
  };
  return opts.vite ? mergeConfig(base, opts.vite) : base;
}
