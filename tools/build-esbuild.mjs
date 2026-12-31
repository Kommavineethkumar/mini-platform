// Ultra-fast native-Go esbuild bundler for Mini's JS/TS workspace (sdk/js, ui/shell, and all apps/*).
//
// Replaces 28 slow Rollup/Vite builds (~50-95s cold) with concurrent native esbuild calls over a
// single shared esbuild service (~3-6s true-cold from zero cache), while preserving exact Mini
// semantics: shared /shared/v1/kit.css & /shared/v1/fonts/*, mini-boot.js, ui/shell BOOT_PACKS,
// ?raw imports, import.meta.env.VITE_*, manifest/icon/static copying, and single-file worker.js.
import { Buffer } from "node:buffer";
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, relative, resolve } from "node:path";
import { barrelNames, barrelPlugin, narrowed, namesAskedBy, runsAlone } from "./esbuild-barrels.mjs";
import { graphOf, partsPlugin, planParts, readEntries, withoutEmpty } from "./esbuild-parts.mjs";
import { planSplit, splitPlugin } from "./esbuild-split.mjs";
import { installHome } from "../sdk/types/homeBoot.ts";

const req = createRequire(import.meta.url);
const esbuild = createRequire(req.resolve("vite/package.json"))("esbuild");

const SHARED_FONT_RE = /(?:\.\/)?fonts\/(GoogleSans(?:Code)?-Variable-Latin\.woff2)/g;
const KIT_BASE_CSS_RE = /\/(?:ui\/kit|@mini\/kit)\/src\/(?:tokens|tactile|keyboard|flow|linux)\.css$/;
const SHARED_KIT_CSS_HREF = "/shared/v1/kit.css";
const BOOT_PACKS_TOKEN = "/*__MINI_BOOT_PACKS__*/{}";
const LOOK_PROPS = [
  "--c-bg",
  "--c-bg-sunk",
  "--c-surface",
  "--c-surface-raised",
  "--c-hover",
  "--c-active",
  "--c-border",
  "--c-border-strong",
  "--c-fg",
  "--c-fg-muted",
  "--c-fg-subtle",
  "--c-accent",
  "--c-accent-fg",
  "--c-accent-soft",
  "--c-ok",
  "--c-warn",
  "--c-err",
  "--c-radius-sm",
  "--c-radius",
  "--c-radius-lg",
  "--c-frame-radius",
];
const BOOT_SCRIPT = `(function(){try{var q=new URLSearchParams(location.search).get("mb");if(!q)return;var b=JSON.parse(q),r=document.documentElement;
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

function viteEnvDefines(baseUrl) {
  const envObj = {
    MODE: "production",
    PROD: true,
    DEV: false,
    SSR: false,
    BASE_URL: baseUrl,
  };
  const defines = {
    "process.env.NODE_ENV": '"production"',
    "import.meta.env.MODE": '"production"',
    "import.meta.env.PROD": "true",
    "import.meta.env.DEV": "false",
    "import.meta.env.SSR": "false",
    "import.meta.env.BASE_URL": JSON.stringify(baseUrl),
    "import.meta.vitest": "undefined",
  };
  for (const [k, v] of Object.entries(process.env)) {
    if (k.startsWith("VITE_") && v !== undefined) {
      envObj[k] = v;
      defines[`import.meta.env.${k}`] = JSON.stringify(v);
    }
  }
  defines["import.meta.env"] = JSON.stringify(envObj);
  return defines;
}

function createMiniEsbuildPlugins(state) {
  return [
    {
      name: "mini-raw-query",
      setup(build) {
        build.onResolve({ filter: /\?raw$/ }, async (args) => {
          const clean = args.path.slice(0, -4);
          const resolved = await build.resolve(clean, { resolveDir: args.resolveDir, kind: "import-statement" });
          if (resolved.errors.length) {
            return { path: resolve(args.resolveDir, clean), namespace: "mini-raw" };
          }
          return { path: resolved.path, namespace: "mini-raw" };
        });
        build.onLoad({ filter: /.*/, namespace: "mini-raw" }, (args) => ({
          contents: readFileSync(args.path, "utf8"),
          loader: "text",
        }));
      },
    },
    {
      // Vite's `?worker&inline`: a script bundled on its own, kept as text and started from a blob: URL. An app's frame has no
      // origin of its own, so a worker cannot be started from a file of its package.
      name: "mini-inline-worker",
      setup(build) {
        build.onResolve({ filter: /\?worker&inline$/ }, async (args) => {
          const resolved = await build.resolve(args.path.replace(/\?.*$/, ""), { resolveDir: args.resolveDir, kind: "import-statement" });
          return resolved.errors.length ? { errors: resolved.errors } : { path: resolved.path, namespace: "mini-inline-worker" };
        });
        build.onLoad({ filter: /.*/, namespace: "mini-inline-worker" }, async (args) => {
          const built = await esbuild.build({ entryPoints: [args.path], bundle: true, write: false, format: "iife", platform: "browser", target: "es2022", minify: true, charset: "utf8", legalComments: "none", define: viteEnvDefines("./") });
          return { contents: `let url;\nexport default function () { return new Worker((url ??= URL.createObjectURL(new Blob([${JSON.stringify(built.outputFiles[0].text)}], { type: "text/javascript" })))); }`, loader: "js" };
        });
      },
    },
    {
      name: "mini-shared-kit-and-fonts",
      setup(build) {
        build.onLoad({ filter: /\.css$/ }, (args) => {
          const norm = args.path.replaceAll("\\", "/");
          if (KIT_BASE_CSS_RE.test(norm)) {
            state.usedSharedKitCss = true;
            return { contents: "", loader: "css" };
          }
          const raw = readFileSync(args.path, "utf8");
          if (raw.includes("GoogleSans")) {
            return {
              contents: raw.replace(SHARED_FONT_RE, "/shared/v1/fonts/$1"),
              loader: "css",
            };
          }
          return null;
        });
      },
    },
    {
      // esbuild leaves Vite's import.meta.glob untouched, which ships a bundle that throws on load
      // (a blank Mini window). Fail the build instead, pointing at the file to fix.
      name: "mini-no-import-meta-glob",
      setup(build) {
        build.onLoad({ filter: /\.[cm]?[jt]sx?$/ }, (args) => {
          if (args.path.includes("node_modules")) return null;
          if (!/\bimport\.meta\.glob\s*[(<]/.test(readFileSync(args.path, "utf8"))) return null;
          return {
            errors: [
              {
                text: `import.meta.glob is not supported by the esbuild build; use static imports (or MINI_USE_VITE=1)`,
                location: { file: relative(process.cwd(), args.path) },
              },
            ],
          };
        });
      },
    },
  ];
}

async function renderShellBootPacks(shellDir) {
  const built = await esbuild.build({
    entryPoints: [join(shellDir, "src/state/themePack.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    write: false,
    logLevel: "silent",
    plugins: [
      {
        name: "mini-boot-packs-ignore-assets",
        setup(build) {
          // Only drawing the packs runs here. What the file loads later (the store, to show a notice) stays out, with all of the shell behind it.
          build.onResolve({ filter: /.*/ }, (args) => (args.kind === "dynamic-import" ? { path: args.path, external: true } : undefined));
          build.onResolve({ filter: /\.(?:css|woff2?|png|jpe?g|webp|avif|svg\?raw)$/ }, (args) => ({
            path: args.path,
            namespace: "empty-asset",
          }));
          build.onLoad({ filter: /.*/, namespace: "empty-asset" }, () => ({
            contents: 'export default "";',
            loader: "js",
          }));
        },
      },
    ],
  });
  const source = Buffer.from(built.outputFiles[0].contents).toString("base64");
  const mod = await import(`data:text/javascript;base64,${source}`);
  const out = {};
  for (const pack of mod.BUILTIN_PACKS) {
    const attrs = {};
    const root = { setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: (k) => { delete attrs[k]; } };
    const style = { textContent: "" };
    mod.paintPack(pack, root, style, []);
    out[pack.id] = { css: style.textContent, attrs };
  }
  return JSON.stringify(out).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

/**
 * The stylesheets of `metafile` that only repeat the page's own. esbuild writes one beside every `import()` target,
 * with all the CSS that part reaches, but nothing ever loads it: the page's stylesheet already holds the same files.
 * One with a file of its own is kept.
 */
export function repeatedStyles(metafile, pageCss) {
  const sheets = Object.entries(metafile.outputs).filter(([path]) => path.endsWith(".css"));
  const page = sheets.find(([path]) => resolve(path) === resolve(pageCss));
  if (!page) return [];
  return sheets.filter((s) => s !== page && Object.keys(s[1].inputs).every((file) => file in page[1].inputs)).map(([path]) => path);
}

/**
 * Find the JS and CSS outputs of one entry file. With `splitting: true` every
 * dynamic `import()` target is also marked as an entryPoint in the metafile,
 * so match on the entry's own path rather than taking any entry output.
 */
function findEntryOutputs(metafile, entryAbs, outDir) {
  const want = resolve(entryAbs);
  for (const [outPath, meta] of Object.entries(metafile.outputs)) {
    if (!meta.entryPoint || !outPath.endsWith(".js")) continue;
    if (resolve(meta.entryPoint) !== want) continue;
    const toRel = (p) => relative(outDir, resolve(p)).replaceAll("\\", "/");
    return { jsRel: toRel(outPath), cssRel: meta.cssBundle ? toRel(meta.cssBundle) : "" };
  }
  return { jsRel: "", cssRel: "" };
}

function injectHeadTag(html, tag, { prepend = false } = {}) {
  if (prepend) return html.replace(/<head\b[^>]*>/i, (open) => `${open}\n${tag}`);
  return html.replace(/<\/head\s*>/i, (close) => `${tag}\n${close}`);
}

export async function buildSdkJsWithEsbuild(pkgDir) {
  const outDir = join(pkgDir, "dist");
  mkdirSync(outDir, { recursive: true });
  const iife = (entry, globalName, file) => esbuild.build({
    entryPoints: [join(pkgDir, entry)],
    bundle: true,
    format: "iife",
    globalName,
    target: "es2022",
    minify: true,
    sourcemap: false,
    outfile: join(outDir, file),
    logLevel: "error",
  });
  await Promise.all([
    iife("src/layoutEditIife.ts", "miniLayoutEditBundle", "layout-edit.iife.js"),
    iife("src/teamRecordsIife.ts", "miniTeamRecordsBundle", "team-records.iife.js"),
  ]);
}

/** Where a Mini host serves `documentsEntry`'s build (crates/mini-host/src/assets.rs), and its file in the shell's `dist`. */
export const SHARED_DOCUMENTS_HREF = "/shared/v1/documents.js";
const SHARED_DOCUMENTS_FILE = "shared/documents.js";

/** Mini's one copy of pdf.js, with what shows a document in a made app: a file on its own that the shell asks for too. */
export async function buildSharedDocuments(shellDir, distDir) {
  // What reads an Office file away from the page, carried as text: the page starts it from there.
  const worker = await esbuild.build({ entryPoints: [join(shellDir, "../filetext/src/show/officeWorker.ts")], bundle: true, format: "iife", target: "es2022", minify: true, write: false, logLevel: "error" });
  await esbuild.build({
    // An app's page finds it by its name on the page: it loads the file with a script tag, which is what a page with no origin may do.
    stdin: { contents: `export * from "./index";\nimport { show } from "./index";\nglobalThis.miniDocuments = { show };`, resolveDir: join(shellDir, "../filetext/src/show") },
    bundle: true,
    format: "esm",
    target: "es2022",
    minify: true,
    sourcemap: false,
    legalComments: "inline",
    outfile: join(distDir, SHARED_DOCUMENTS_FILE),
    external: ["fs", "http", "https", "url", "path", "zlib", "stream", "node:*"],
    define: { MINI_OFFICE_WORKER: JSON.stringify(worker.outputFiles[0].text) },
    plugins: createMiniEsbuildPlugins({}),
    logLevel: "error",
  });
}

/** The shell's import of pdf.js (ui/filetext/src/pdf.ts) goes to the shared file, so Mini carries it once. */
export const sharedDocumentsPlugin = {
  name: "mini-shared-documents",
  setup(build) {
    build.onResolve({ filter: /^\.\/pdf-engine$/ }, (args) => (/[\\/]filetext[\\/]src$/.test(args.resolveDir) ? { path: SHARED_DOCUMENTS_HREF, external: true } : null));
  },
};

export async function buildShellWithEsbuild(shellDir) {
  const distDir = join(shellDir, "dist");
  rmSync(distDir, { recursive: true, force: true });
  mkdirSync(distDir, { recursive: true });

  const state = { usedSharedKitCss: false };
  const entry = join(shellDir, "src/main.tsx");
  const options = {
  bundle: true,
  format: "esm",
  splitting: true,
  target: "es2022",
  jsx: "automatic",
  jsxImportSource: "preact",
  minify: true,
  sourcemap: false,
  metafile: true,
  outdir: distDir,
  entryNames: "assets/[name]-[hash]",
  chunkNames: "assets/[name]-[hash]",
  assetNames: "assets/[name]-[hash]",
  publicPath: "/",
  external: ["/shared/*", "fs", "http", "https", "url", "path", "zlib", "stream", "node:*"],
  loader: { ".svg": "dataurl", ".png": "dataurl", ".webp": "dataurl", ".woff2": "file" },
  define: viteEnvDefines("/"),
  plugins: [sharedDocumentsPlugin, ...createMiniEsbuildPlugins(state)],
  logLevel: "error",
  };
  const inParts = async () => {
    const first = await esbuild.build({ entryPoints: { index: entry }, ...options, write: false });
    // A main window loads its own code (windowModule.ts) right after the entry's, so both are its start.
    const { graph, split } = await inHalves(first.metafile, [entry, join(shellDir, "src/frame/WindowApp.tsx")]);
    return buildInParts(entry, distDir, options, { first, graph, front: split.front, plugins: [sharedDocumentsPlugin, ...halfPlugins(split)] });
  };
  const [{ jsRel, cssRel, files, preload }, bootJson] = await Promise.all([
    inParts(),
    renderShellBootPacks(shellDir),
    buildSharedDocuments(shellDir, distDir),
  ]);
  writeFiles(distDir, files);

  let html = readFileSync(join(shellDir, "index.html"), "utf8");
  if (html.includes(BOOT_PACKS_TOKEN)) html = html.replace(BOOT_PACKS_TOKEN, bootJson);
  html = html.replace(/<script\s+type="module"\s+src="\/src\/main\.tsx"\s*><\/script>/i, "");
  if (state.usedSharedKitCss) {
    html = injectHeadTag(html, `<link rel="stylesheet" href="${SHARED_KIT_CSS_HREF}" />`);
  }
  if (cssRel) {
    html = injectHeadTag(html, `<link rel="stylesheet" crossorigin href="/${cssRel}">`);
  }
  for (const js of preload) html = injectHeadTag(html, `<link rel="modulepreload" crossorigin href="/${js}">`);
  html = injectHeadTag(html, `<script type="module" crossorigin src="/${jsRel}"></script>`);
  writeFileSync(join(distDir, "index.html"), html);
}

/** How a page's files hang together, and what of them its start does without (esbuild-split.mjs). `starts` are the files it starts with. */
async function inHalves(metafile, starts) {
  const { inputs } = metafile, graph = { ...graphOf(metafile), imports: await narrowed(esbuild, inputs) };
  const roots = Object.keys(inputs).filter((file) => starts.some((s) => resolve(s) === resolve(file)));
  const split = planSplit({ inputs, imports: graph.imports, roots, entries: graph.entries, asked: namesAskedBy, barrel: await barrelNames(esbuild, inputs), runsAlone });
  return { graph: split.graphWith(graph), split };
}

/** What a module of a page in halves asks of each module it imports: `(namespace, path) => Map`. */
const askedIn = (split, narrow) => (namespace, path) => narrow.get(path)?.asked ?? split.asks(namespace, path) ?? (namespace === "file" ? namesAskedBy(path) : undefined);

/** The plugins that narrow every import of a page's second build to the names it asks for, and give it its halves. */
function halfPlugins(split, narrow = new Map()) {
  return [barrelPlugin(esbuild, { narrow, asks: split.asks }), splitPlugin(split, askedIn(split, narrow))];
}

/**
 * Builds a page a second time, with what it loads together put together (esbuild-parts.mjs). `first` is its first build, and
 * `graph` how the files of that one hang together. `plugins` are for the second time alone. Nothing is written.
 */
async function buildInParts(entry, outdir, options, { first, graph, front, plugins = [] }) {
  const res = await esbuild.build({
    entryPoints: { index: entry },
    ...options,
    plugins: [partsPlugin(first.metafile, planParts(graph), { front }), ...plugins, ...createMiniEsbuildPlugins({})],
    write: false,
  });
  // The scripts are this build's. The styles are the first one's, whose order is that of the sources.
  const { jsRel } = findEntryOutputs(res.metafile, entry, outdir), { cssRel } = findEntryOutputs(first.metafile, entry, outdir);
  if (!jsRel) throw new Error(`esbuild did not emit entry JS for ${entry}`);
  const repeated = new Set((cssRel ? repeatedStyles(first.metafile, join(outdir, cssRel)) : []).map((path) => resolve(path)));
  const scripts = withoutEmpty(res.outputFiles).filter((f) => !f.path.endsWith(".css"));
  const files = [
    ...scripts,
    ...first.outputFiles.filter((f) => f.path.endsWith(".css") && !repeated.has(resolve(f.path))),
  ].map((f) => ({ rel: relative(outdir, f.path), contents: f.contents }));
  /** The files the page's script needs before it can run, for the page to ask for all of them at once. */
  const preload = importsOf(res.metafile, jsRel, outdir).filter((rel) => rel !== jsRel && files.some((f) => f.rel === rel));
  return { jsRel, cssRel, files, preload };
}

/** A file of a build and all it imports from the start, as paths from `outdir`. */
function importsOf({ outputs }, rel, outdir) {
  const found = new Set(), queue = [Object.keys(outputs).find((path) => resolve(path) === resolve(outdir, rel))];
  while (queue.length) {
    const path = queue.pop();
    if (found.has(path)) continue;
    found.add(path);
    for (const i of outputs[path].imports) if (i.kind === "import-statement" && !i.external && outputs[i.path]) queue.push(i.path);
  }
  return [...found].map((path) => relative(outdir, resolve(path)).replaceAll("\\", "/"));
}

const writeFiles = (dir, files) => {
  mkdirSync(join(dir, "assets"), { recursive: true });
  for (const { rel, contents } of files) writeFileSync(join(dir, rel), contents);
};

/** esbuild options of everything that ends up in an app's `dist/ui/assets/`. */
const appUiOptions = (outdir, plugins) => ({
  bundle: true,
  format: "esm",
  splitting: true,
  target: "es2022",
  jsx: "automatic",
  jsxImportSource: "preact",
  minify: true,
  sourcemap: false,
  metafile: true,
  outdir,
  entryNames: "assets/[name]-[hash]",
  chunkNames: "assets/[name]-[hash]",
  assetNames: "assets/[name]-[hash]",
  // No publicPath: apps are served under a per-install URL, so chunk imports must stay
  // relative to the importing file. A publicPath of "./" is prefixed onto "assets/…"
  // and resolves to ui/assets/assets/… from inside ui/assets/ (every split app blank).
  external: ["/shared/*", "fs", "http", "https", "url", "path", "zlib", "stream", "node:*"],
  loader: { ".svg": "dataurl", ".png": "dataurl", ".webp": "dataurl", ".woff2": "file" },
  define: viteEnvDefines("./"),
  plugins,
  logLevel: "error",
});

// ---------------------------------------------------------------- a common runtime for a group of apps
//
// Most of a small app's package is the parts of the kit, the SDK and Preact it uses. Apps that name the same group in
// their package.json (`"mini": { "runtime": "everyday" }`, or `"tools"` for the larger apps) get those parts from one build of what the
// group's apps use between them. That build is cut into files by which apps need what (esbuild-parts.mjs), and a package has the
// files its app needs: what it uses at start is loaded with it, the rest when a later part of the app asks. A file that
// several apps need is byte for byte the same in each package. Every package still carries its own copy and runs alone;
// the Mini binary, which embeds a file that several packages share once, carries one (crates/mini-assets).

const RUNTIME_MODULES = ["@mini/kit", "@mini/sdk", "preact", "preact/hooks", "preact/jsx-runtime"];
const RUNTIME_RE = /^(?:@mini\/kit|@mini\/sdk|preact|preact\/hooks|preact\/jsx-runtime)$/;
/** One file of the kit or the SDK, asked for by its path (`sharedFiles` says which of them are in the runtime too). */
const RUNTIME_FILE_RE = /^@mini\/(?:kit\/src|sdk)\/[\w/-]+$/;
/** `import { … } from "x"` and `export { … } from "x"` statements of a source file, each at the start of a line (a comment may say "import"); `import type` ones do not match. */
const NAMED_IMPORT_RE = /^[ \t]*(?:import|export)\s+(?!type\b)([^;"'()]*?)\s*from\s*["']([^"']+)["']/gm;

const runtimeOf = (appDir) => JSON.parse(readFileSync(join(appDir, "package.json"), "utf8")).mini?.runtime ?? null;

/** The source folders of an app and of the workspace's libraries it uses (a kit name may be asked for by one of those alone). */
function sourcesOf(appDir, found = new Map()) {
  const dir = realpathSync(appDir);
  if (found.has(dir)) return found;
  found.set(dir, join(dir, "src"));
  for (const [name, version] of Object.entries(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).dependencies ?? {})) {
    const at = join(dir, "node_modules", name);
    if (String(version).startsWith("workspace:") && !RUNTIME_MODULES.includes(name) && name !== "@mini/types" && existsSync(join(at, "package.json"))) sourcesOf(at, found);
  }
  return found;
}

/** The names a group's apps import from each module of the runtime, sorted: `{ "@mini/kit": ["Button", …], …, "@mini/kit/src/platform": […] }`. */
export function runtimeNames(appDirs) {
  const names = Object.fromEntries(RUNTIME_MODULES.map((m) => [m, new Set()]));
  for (const name of ["jsx", "jsxs", "Fragment"]) names["preact/jsx-runtime"].add(name); // the JSX transform's own imports
  const found = new Map();
  for (const dir of appDirs) sourcesOf(dir, found);
  const files = new Map();
  for (const src of found.values()) {
    if (!existsSync(src)) continue;
    for (const file of readdirSync(src, { recursive: true })) {
      if (!/\.[jt]sx?$/.test(file) || /\.test\./.test(file)) continue;
      for (const [, clause, from] of readFileSync(join(src, file), "utf8").matchAll(NAMED_IMPORT_RE)) {
        const isFile = RUNTIME_FILE_RE.test(from);
        if (!names[from] && !isFile) continue;
        const list = /^\{([^}]*)\}$/.exec(clause.trim());
        if (isFile && !list) continue; // the app's own build has that file
        if (!list) throw new Error(`[mini] ${join(src, file)}: import and export names from ${from} in braces; its app shares a runtime with others (docs/APPS.md)`);
        for (const item of list[1].split(",")) {
          const name = item.trim().split(/\s+as\s+/)[0];
          if (!name || name.startsWith("type ")) continue;
          if (isFile && !files.has(from)) files.set(from, new Set());
          (isFile ? files.get(from) : names[from]).add(name);
        }
      }
    }
  }
  return Object.fromEntries([...Object.entries(names), ...[...files].sort(([a], [b]) => (a < b ? -1 : 1))].map(([m, of]) => [m, [...of].sort()]));
}

/** The names each of `modules` gives, sorted. */
async function namesGiven(modules, from, outdir) {
  const entry = { name: "mini-given", setup(b) {
    b.onResolve({ filter: /^mini-given:/ }, ({ path }) => ({ path: path.slice("mini-given:".length), namespace: "mini-given" }));
    b.onLoad({ filter: /.*/, namespace: "mini-given" }, ({ path }) => ({ contents: `export * from "${path}";`, resolveDir: from, loader: "js" }));
  } };
  const res = await esbuild.build({ ...appUiOptions(outdir, [entry, ...createMiniEsbuildPlugins({ usedSharedKitCss: false })]), entryPoints: Object.fromEntries(modules.map((m, i) => [`given${i}`, `mini-given:${m}`])), write: false });
  return new Map(Object.values(res.metafile.outputs).filter((o) => o.entryPoint?.startsWith("mini-given:")).map((o) => [o.entryPoint.slice("mini-given:".length), o.exports.sort()]));
}

const groupOf = (parent, group) => readdirSync(parent).sort().map((name) => join(parent, name)).filter((dir) => existsSync(join(dir, "package.json")) && runtimeOf(dir) === group);
const sharedBuilds = new Map();

/**
 * The files of the kit and the SDK that the runtime of `appDir`'s group has beside what it takes through their `index.ts`: the
 * ones an app asks for by their path that are, or use, a file which every app of the group has anyway and which does something
 * when it is read, and the large ones that every app has. In the app's own build they would bring a second copy, which listens
 * on its own beside the first. Any other stays with the app that asks for it, where what only a later part uses of it can come
 * later (esbuild-split.mjs).
 */
function sharedFiles(appDir) {
  const group = runtimeOf(appDir), parent = dirname(resolve(appDir)), key = `${parent}\0${group}`;
  if (!sharedBuilds.has(key)) sharedBuilds.set(key, (async () => {
    const dirs = groupOf(parent, group), each = dirs.map((dir) => runtimeNames([dir])), base = ["@mini/kit", "@mini/sdk"];
    const byPath = [...new Set(each.flatMap((names) => Object.keys(names).filter((m) => RUNTIME_FILE_RE.test(m))))].sort();
    if (!byPath.length) return new Set();
    const contents = `import "@mini/kit";\nimport "@mini/sdk";\n${byPath.map((m, i) => `export * as f${i} from "${m}";`).join("\n")}`;
    const { metafile: { inputs } } = await esbuild.build({ ...appUiOptions(join(parent, ".runtime"), createMiniEsbuildPlugins({ usedSharedKitCss: false })), stdin: { contents, resolveDir: dirs[0], sourcefile: "shared.js", loader: "js" }, write: false });
    const resolved = Object.fromEntries(inputs[Object.keys(inputs).find((f) => f.endsWith("shared.js"))].imports.map((i) => [i.original, i.path]));
    const everyones = Object.fromEntries(base.map((m) => [m, new Set(each[0][m].filter((name) => each.every((names) => names[m].includes(name))))]));
    const imports = await narrowed(esbuild, inputs, { resolved, extra: { everyone: everyones } });
    const reached = (from, found = new Set()) => {
      for (const i of imports[from] ?? []) if (i.kind === "import-statement" && !i.external && !found.has(i.path) && /\.[jt]sx?$/.test(i.path)) reached(i.path, found.add(i.path));
      return found;
    };
    const has = reached("everyone");
    const acts = (f) => has.has(f) && runsAlone(realpathSync(resolve(f)));
    return new Set(byPath.filter((m) => acts(resolved[m]) || (has.has(resolved[m]) && inputs[resolved[m]].bytes > 2 * BYTES_PER_FILE) || [...reached(resolved[m])].some(acts)));
  })());
  return sharedBuilds.get(key);
}

const runtimeBuilds = new Map();

/** The runtime of `appDir`'s group, built once per process: the files `appDir` needs of it, and where each name is. */
function groupRuntime(appDir) {
  const group = runtimeOf(appDir);
  if (!group) return null;
  const parent = dirname(resolve(appDir));
  const key = `${parent}\0${group}`;
  if (!runtimeBuilds.has(key)) runtimeBuilds.set(key, buildRuntime(parent, group));
  return runtimeBuilds.get(key).then((of) => of(appDir));
}

/** A file fewer to read at start is worth about this many bytes of kit and SDK code an app loads without using (measured on Linux). */
const BYTES_PER_FILE = 8 * 1024;

const pageEntry = (appDir) => {
  const html = readFileSync(join(appDir, "index.html"), "utf8");
  const tag = /<script\b[^>]*\btype=["']module["'][^>]*\bsrc=["']([^"']+)["'][^>]*><\/script>/i.exec(html);
  if (!tag) throw new Error(`[mini] no module entry script found in ${join(appDir, "index.html")}`);
  return { html, tag: tag[0], entry: join(appDir, tag[1].replace(/^\//, "")) };
};

const firstBuilds = new Map();

/**
 * A first build of an app's page: its stylesheet, and how its files hang together. The build that is kept (buildAppWithEsbuild)
 * is cut by what this one tells. The runtime's modules are left out where the app shares them.
 */
function firstBuild(appDir) {
  const key = resolve(appDir);
  if (!firstBuilds.has(key)) firstBuilds.set(key, (async () => {
    const shared = runtimeOf(appDir) ? await sharedFiles(appDir) : new Set();
    const { entry } = pageEntry(appDir), state = { usedSharedKitCss: false }, outdir = join(appDir, "dist/ui");
    const apart = { name: "mini-runtime-apart", setup(b) {
      b.onResolve({ filter: RUNTIME_RE }, ({ path }) => ({ path, external: true, sideEffects: false }));
      b.onResolve({ filter: RUNTIME_FILE_RE }, ({ path, importer, kind }) => (kind === "import-statement" && shared.has(path) && namesAskedBy(importer).get(path) ? { path, external: true, sideEffects: false } : null));
    } };
    const res = await esbuild.build({ entryPoints: { index: entry }, ...appUiOptions(outdir, [...(runtimeOf(appDir) ? [apart] : []), ...createMiniEsbuildPlugins(state)]), write: false });
    return { res, state, entry, ...await inHalves(res.metafile, [entry]) };
  })());
  return firstBuilds.get(key);
}

/** What an app asks of the runtime's modules: at start, and in all. */
async function runtimeUse(appDir) {
  const [{ graph, split, entry }, shared] = await Promise.all([firstBuild(appDir), sharedFiles(appDir)]), { reach } = readEntries(graph), asked = askedIn(split, new Map());
  const start = 1n << BigInt(graph.entries.findIndex((e) => resolve(e) === resolve(entry)));
  const use = { start: {}, all: {} };
  for (const m of RUNTIME_MODULES) { use.start[m] = new Set(); use.all[m] = new Set(); }
  for (const [file, mask] of reach) for (const [m, names] of file.startsWith("mini-rest:") ? asked("mini-rest", resolve(file.slice("mini-rest:".length))) : asked("file", resolve(file))) {
    if (!names || !(use.all[m] || shared.has(m))) continue;
    use.all[m] ??= new Set();
    use.start[m] ??= new Set();
    for (const name of names) { use.all[m].add(name); if (mask & start) use.start[m].add(name); }
  }
  return use;
}

async function buildRuntime(parent, group) {
  const appDirs = groupOf(parent, group), shared = await sharedFiles(appDirs[0]);
  const names = Object.fromEntries(Object.entries(runtimeNames(appDirs)).filter(([m]) => RUNTIME_MODULES.includes(m) || shared.has(m))), modules = Object.keys(names), byPath = modules.slice(RUNTIME_MODULES.length);
  // A type may be imported without saying so; it is no value, so there is none of that name to give. Of Preact, which is small,
  // everything is there: a library an app uses (preact/compat) may ask for any of it.
  await Promise.all([...RUNTIME_MODULES.slice(0, 4).map((m) => [m]), byPath].map(async (list) => {
    const given = await namesGiven(list, appDirs[0], join(parent, ".runtime"));
    for (const m of list) names[m] = m.startsWith("@") ? names[m].filter((name) => given.get(m).includes(name)) : given.get(m);
  }));
  const alias = (m, name) => `m${modules.indexOf(m)}_${name}`;
  const text = (of) => `import "@mini/kit";\n${modules.filter((m) => of[m].length || RUNTIME_MODULES.includes(m)).map((m) => `export { ${of[m].map((name) => `${name} as ${alias(m, name)}`).join(", ")} } from "${m}";`).join("\n")}`;
  const state = { usedSharedKitCss: false };
  const outdir = join(parent, ".runtime"); // names only: nothing is written there
  const rel = (p) => relative(outdir, resolve(p)).replaceAll("\\", "/");

  // One build of all of it: the group's stylesheet, and how the files hang together.
  const whole = await esbuild.build({ ...appUiOptions(outdir, createMiniEsbuildPlugins(state)), stdin: { contents: text(names), resolveDir: appDirs[0], sourcefile: `runtime-${group}.js`, loader: "js" }, entryNames: `assets/${group}-[hash]`, write: false });
  const sheet = Object.values(whole.metafile.outputs).find((o) => o.entryPoint).cssBundle;
  const styles = whole.outputFiles.filter((f) => !/\.js$/.test(f.path) && !(sheet && repeatedStyles(whole.metafile, sheet).some((p) => resolve(p) === resolve(f.path)))).map((f) => ({ rel: rel(f.path), contents: f.contents }));

  // The build that is kept has two entries for each app: what it uses at start, and all it uses.
  const entries = {}, own = {};
  for (const [dir, use] of await Promise.all(appDirs.filter((d) => existsSync(join(d, "index.html"))).map(async (d) => [d, await runtimeUse(d)]))) {
    const of = (used) => Object.fromEntries(modules.map((m) => [m, m.startsWith("@") ? names[m].filter((name) => used[m]?.has(name)) : names[m]]));
    const start = `${basename(dir)}.js`, later = `${basename(dir)}.later.js`;
    own[basename(dir)] = { start, later, atStart: of(use.start), inAll: of(use.all) };
    entries[start] = own[basename(dir)].atStart;
    entries[later] = own[basename(dir)].inAll;
  }
  const at = (name) => `mini-runtime-entry:${name}`;
  const wholeEntry = Object.keys(whole.metafile.inputs).find((f) => f.endsWith(`runtime-${group}.js`));
  const resolved = Object.fromEntries(whole.metafile.inputs[wholeEntry].imports.map((i) => [i.original, i.path]));
  const imports = await narrowed(esbuild, whole.metafile.inputs, { resolved, extra: Object.fromEntries(Object.entries(entries).map(([name, of]) => [at(name), Object.fromEntries(modules.filter((m) => of[m].length || RUNTIME_MODULES.includes(m)).map((m) => [m, new Set(of[m])]))])) });
  // A later entry finds what its app has from the start.
  for (const { start, later } of Object.values(own)) imports[at(start)].push({ path: at(later), kind: "dynamic-import" });
  const sizes = new Map(graphOf(whole.metafile).sizes);
  for (const name of Object.keys(entries)) sizes.set(at(name), 0);
  const parts = planParts({ entries: [...Object.keys(entries).map(at), ...graphOf(whole.metafile).entries.filter((e) => resolve(e) !== resolve(wholeEntry))].sort(), sizes, imports }, { perFile: BYTES_PER_FILE });
  const tied = (name) => parts.flatMap((p, i) => (p.entries.includes(at(name)) ? [`import "mini-part:${i}";`] : [])).join("\n");
  const res = await esbuild.build({
    ...appUiOptions(outdir, [
      partsPlugin(whole.metafile, parts),
      {
        name: "mini-runtime-entries",
        setup(b) {
          b.onResolve({ filter: /^mini-runtime-entry:/ }, (args) => ({ path: args.path.slice(at("").length), namespace: "mini-runtime-entry" }));
          b.onLoad({ filter: /.*/, namespace: "mini-runtime-entry" }, (args) => ({ contents: `${text(entries[args.path])}\n${tied(args.path)}`, resolveDir: appDirs[0], loader: "js" }));
        },
      },
      barrelPlugin(esbuild, { made: { "mini-runtime-entry": (name) => text(entries[name]) } }),
      ...createMiniEsbuildPlugins({}),
    ]),
    entryPoints: Object.fromEntries(Object.keys(entries).map((name) => [name.replace(/\.js$/, ""), at(name)])),
    entryNames: `assets/${group}-[hash]`,
    write: false,
  });
  const { outputs } = res.metafile, contents = new Map(withoutEmpty(res.outputFiles).map((f) => [resolve(f.path), f.contents]));
  /** An output and all it imports, with (`later`) or without what those load later. */
  const files = (path, later, found = new Set()) => {
    if (found.has(path)) return found;
    found.add(path);
    for (const i of outputs[path].imports) if (!i.external && outputs[i.path] && (later || i.kind === "import-statement")) files(i.path, later, found);
    return found;
  };
  const outputOf = (name) => Object.keys(outputs).find((path) => path.endsWith(".js") && outputs[path].entryPoint === at(name));
  return (appDir) => {
    const { start, later, atStart, inAll } = own[basename(appDir)], first = outputOf(start), rest = outputOf(later);
    const needsRest = modules.some((m) => inAll[m].length > atStart[m].length);
    return {
      files: [...styles, ...[...new Set([...files(first, true), ...(needsRest ? files(rest, true) : [])])].filter((path) => contents.has(resolve(path))).map((path) => ({ rel: rel(path), contents: contents.get(resolve(path)) }))],
      /** The entry and every file it needs before it can run: the page asks for all of them at once. */
      startRel: [...files(first, false)].filter((path) => contents.has(resolve(path))).map(rel),
      cssRel: sheet ? rel(sheet) : "",
      usedSharedKitCss: state.usedSharedKitCss,
      /** Where each name of a module is: in the file read at start, or in the one for later. */
      has: (m) => modules.includes(m),
      from: (m) => [[`./${basename(first)}`, atStart[m]], [`./${basename(rest)}`, inAll[m].filter((name) => !atStart[m].includes(name))]],
      alias,
    };
  };
}

/**
 * Points an app's own imports of the runtime's modules at the group's files. A name the runtime lacks fails the build.
 * `asks` says what an importer asks of each module.
 */
const runtimePlugin = (runtime, asks) => ({
  name: "mini-group-runtime",
  setup(build) {
    build.onResolve({ filter: /^\.\// }, (args) => (args.namespace === "mini-runtime" ? { path: args.path, external: true, sideEffects: false } : null));
    build.onResolve({ filter: /^(?:@mini\/|preact)/ }, ({ path: m, importer, namespace, kind }) => {
      if (!RUNTIME_RE.test(m) && !(RUNTIME_FILE_RE.test(m) && kind === "import-statement" && asks(namespace, importer)?.get(m) && runtime.has(m))) return null;
      // What asks for nothing but names of the start gets a module that knows of no other file. The JSX transform's imports are of the start too.
      const asked = asks(namespace, importer)?.get(m), [, start] = runtime.from(m)[0];
      const all = asked && [...asked].some((name) => !start.includes(name));
      return { path: all ? m : `${m}?start`, namespace: "mini-runtime", sideEffects: false };
    });
    build.onLoad({ filter: /.*/, namespace: "mini-runtime" }, (args) => {
      const [m, startOnly] = args.path.split("?"), from = runtime.from(m).slice(0, startOnly ? 1 : 2);
      return { contents: from.map(([file, names]) => `export { ${names.map((name) => `${runtime.alias(m, name)} as ${name}`).join(", ")} } from "${file}";`).join("\n"), loader: "js" };
    });
  },
});

export async function buildAppWithEsbuild(appDir) {
  const distDir = join(appDir, "dist");
  const uiOutDir = join(distDir, "ui");
  rmSync(distDir, { recursive: true, force: true });
  mkdirSync(distDir, { recursive: true });

  const manifestPath = join(appDir, "manifest.json");
  if (!existsSync(manifestPath)) throw new Error(`[mini] ${manifestPath} not found`);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  copyFileSync(manifestPath, join(distDir, "manifest.json"));
  const iconName = manifest.icon ?? "icon.svg";
  const iconPath = join(appDir, iconName);
  if (existsSync(iconPath)) copyFileSync(iconPath, join(distDir, iconName));
  const staticDir = join(appDir, "static");
  if (existsSync(staticDir)) cpSync(staticDir, distDir, { recursive: true });

  const tasks = [];

  // 1. UI bundle (when index.html exists)
  const htmlPath = join(appDir, "index.html");
  if (existsSync(htmlPath)) {
    tasks.push((async () => {
      mkdirSync(uiOutDir, { recursive: true });
      const { html: rawHtml, tag, entry: entryAbs } = pageEntry(appDir);
      const narrow = new Map(), [first, runtime] = await Promise.all([firstBuild(appDir), groupRuntime(appDir)]);
      const { jsRel, cssRel, files, preload } = await buildInParts(entryAbs, uiOutDir, appUiOptions(uiOutDir), {
        first: first.res,
        graph: first.graph,
        front: first.split.front,
        plugins: [...(runtime ? [runtimePlugin(runtime, askedIn(first.split, narrow))] : []), ...halfPlugins(first.split, narrow)],
      });
      writeFiles(uiOutDir, [...files, ...(runtime?.files ?? [])]);
      const usedSharedKitCss = first.state.usedSharedKitCss || runtime?.usedSharedKitCss;

      writeFileSync(join(uiOutDir, "mini-boot.js"), BOOT_SCRIPT);
      let html = rawHtml.replace(tag, "");
      html = injectHeadTag(html, `<script src="./mini-boot.js"></script>`, { prepend: true });
      if (usedSharedKitCss) {
        html = injectHeadTag(html, `<link rel="stylesheet" href="${SHARED_KIT_CSS_HREF}">`);
      }
      for (const css of [runtime?.cssRel, cssRel]) {
        if (css) html = injectHeadTag(html, `<link rel="stylesheet" crossorigin href="./${css}">`);
      }
      for (const js of [...(runtime?.startRel ?? []), ...preload]) html = injectHeadTag(html, `<link rel="modulepreload" crossorigin href="./${js}">`);
      html = injectHeadTag(html, `<script type="module" crossorigin src="./${jsRel}"></script>`);
      writeFileSync(join(uiOutDir, "index.html"), html);
    })());
  }

  // 2. Worker bundle (when src/worker.ts or src/worker.js exists), the small one its widgets read from (manifest `entry.widgetWorker`), and the one the host asks for website data (webdata.rs)
  for (const name of ["worker", "widget-worker", "data-worker"]) {
    const workerEntry = [`src/${name}.ts`, `src/${name}.js`].map((f) => join(appDir, f)).find(existsSync);
    if (!workerEntry) continue;
    tasks.push((async () => {
      // A worker's own stand-in for a part it does not need, when the app has one: apps/browser/src/siteData/noShop.ts says why.
      const noShop = join(appDir, "src/siteData/noShop.ts");
      const without = name === "data-worker" && existsSync(noShop) ? [{ name: "no-shop", setup(b) { b.onResolve({ filter: /^\.\/shop$/ }, (a) => (a.importer.endsWith("health.ts") ? { path: noShop } : undefined)); } }] : [];
      const built = await esbuild.build({
        entryPoints: [workerEntry],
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
          ...without,
          {
            name: "mini-worker-raw-query",
            setup(b) {
              b.onResolve({ filter: /\?raw$/ }, (args) => ({
                path: resolve(args.resolveDir, args.path.slice(0, -4)),
                namespace: "mini-raw",
              }));
              b.onLoad({ filter: /.*/, namespace: "mini-raw" }, (args) => ({
                contents: readFileSync(args.path, "utf8"),
                loader: "text",
              }));
            },
          },
        ],
      });
      const outputs = Object.values(built.metafile.outputs);
      const imported = outputs.flatMap((o) => (o.imports ?? []).map((i) => i.path));
      if (imported.length) {
        throw new Error(`[mini] dist/${name}.js has an import statement (${imported.join(", ")}): workers must be dependency-free single modules`);
      }
      writeFileSync(join(distDir, `${name}.js`), built.outputFiles[0].contents);
    })());
  }

  await Promise.all(tasks);
}

/** True when `pkg` can be built directly by our native-Go esbuild pipeline. */
export function canBuildWithEsbuild(pkg) {
  if (process.env.MINI_USE_VITE === "1") return false;
  if (pkg.relDir === "sdk/js") return existsSync(join(pkg.dir, "src/layoutEditIife.ts"));
  if (pkg.relDir === "ui/shell") return existsSync(join(pkg.dir, "src/main.tsx")) && existsSync(join(pkg.dir, "index.html"));
  if (pkg.group === "apps") return existsSync(join(pkg.dir, "manifest.json"));
  return false;
}

export async function buildPackageWithEsbuild(pkg) {
  if (pkg.relDir === "sdk/js") return buildSdkJsWithEsbuild(pkg.dir);
  if (pkg.relDir === "ui/shell") return buildShellWithEsbuild(pkg.dir);
  if (pkg.group === "apps") return buildAppWithEsbuild(pkg.dir);
  throw new Error(`Unsupported esbuild package: ${pkg.relDir}`);
}
