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

export async function buildShellWithEsbuild(shellDir) {
  const distDir = join(shellDir, "dist");
  rmSync(distDir, { recursive: true, force: true });
  mkdirSync(distDir, { recursive: true });

  const state = { usedSharedKitCss: false };
  const [res, bootJson] = await Promise.all([
    esbuild.build({
      entryPoints: { index: join(shellDir, "src/main.tsx") },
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
      plugins: createMiniEsbuildPlugins(state),
      logLevel: "error",
    }),
    renderShellBootPacks(shellDir),
  ]);

  const { jsRel, cssRel } = findEntryOutputs(res.metafile, join(shellDir, "src/main.tsx"), distDir);
  if (!jsRel) throw new Error("esbuild did not emit shell entry JS");
  if (cssRel) for (const path of repeatedStyles(res.metafile, join(distDir, cssRel))) rmSync(path, { force: true });

  let html = readFileSync(join(shellDir, "index.html"), "utf8");
  if (html.includes(BOOT_PACKS_TOKEN)) html = html.replace(BOOT_PACKS_TOKEN, bootJson);
  html = html.replace(/<script\s+type="module"\s+src="\/src\/main\.tsx"\s*><\/script>/i, "");
  if (state.usedSharedKitCss) {
    html = injectHeadTag(html, `<link rel="stylesheet" href="${SHARED_KIT_CSS_HREF}" />`);
  }
  if (cssRel) {
    html = injectHeadTag(html, `<link rel="stylesheet" crossorigin href="/${cssRel}">`);
  }
  html = injectHeadTag(html, `<script type="module" crossorigin src="/${jsRel}"></script>`);
  writeFileSync(join(distDir, "index.html"), html);
}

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
// their package.json (`"mini": { "runtime": "everyday" }`, or `"tools"` for the larger apps) get those parts as files of their own: one build of what the
// group's apps use between them, byte for byte the same in each package. Every package still carries its own copy and
// runs alone; the Mini binary, which embeds a file that several packages share once, carries one (crates/mini-assets).

const RUNTIME_MODULES = ["@mini/kit", "@mini/sdk", "preact", "preact/hooks", "preact/jsx-runtime"];
const RUNTIME_RE = /^(?:@mini\/kit|@mini\/sdk|preact|preact\/hooks|preact\/jsx-runtime)$/;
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

/** The names a group's apps import from each module of the runtime, sorted: `{ "@mini/kit": ["Button", …], … }`. */
export function runtimeNames(appDirs) {
  const names = Object.fromEntries(RUNTIME_MODULES.map((m) => [m, new Set()]));
  for (const name of ["jsx", "jsxs", "Fragment"]) names["preact/jsx-runtime"].add(name); // the JSX transform's own imports
  const found = new Map();
  for (const dir of appDirs) sourcesOf(dir, found);
  for (const src of found.values()) {
    if (!existsSync(src)) continue;
    for (const file of readdirSync(src, { recursive: true })) {
      if (!/\.[jt]sx?$/.test(file) || /\.test\./.test(file)) continue;
      for (const [, clause, from] of readFileSync(join(src, file), "utf8").matchAll(NAMED_IMPORT_RE)) {
        if (!names[from]) continue;
        const list = /^\{([^}]*)\}$/.exec(clause.trim());
        if (!list) throw new Error(`[mini] ${join(src, file)}: import and export names from ${from} in braces; its app shares a runtime with others (docs/APPS.md)`);
        for (const item of list[1].split(",")) {
          const name = item.trim().split(/\s+as\s+/)[0];
          if (name && !name.startsWith("type ")) names[from].add(name);
        }
      }
    }
  }
  return Object.fromEntries(RUNTIME_MODULES.map((m) => [m, [...names[m]].sort()]));
}

const runtimeBuilds = new Map();

/** Builds the runtime of `appDir`'s group once per process: its files, entry names and the module text apps import it through. */
function groupRuntime(appDir) {
  const group = runtimeOf(appDir);
  if (!group) return null;
  const parent = dirname(resolve(appDir));
  const key = `${parent}\0${group}`;
  if (!runtimeBuilds.has(key)) runtimeBuilds.set(key, buildRuntime(parent, group));
  return runtimeBuilds.get(key);
}

async function buildRuntime(parent, group) {
  const appDirs = readdirSync(parent).sort().map((name) => join(parent, name)).filter((dir) => existsSync(join(dir, "package.json")) && runtimeOf(dir) === group);
  const names = runtimeNames(appDirs);
  // A type may be imported without saying so; it is no value, so there is none of that name to give. Of Preact, which is small,
  // everything is there: a library an app uses (preact/compat) may ask for any of it.
  await Promise.all(RUNTIME_MODULES.slice(0, 4).map(async (m) => {
    const all = await esbuild.build({ ...appUiOptions(join(parent, ".runtime"), createMiniEsbuildPlugins({ usedSharedKitCss: false })), stdin: { contents: `export * from "${m}";`, resolveDir: appDirs[0], loader: "js" }, write: false });
    const given = Object.values(all.metafile.outputs).find((o) => o.entryPoint).exports.sort();
    names[m] = m.startsWith("@") ? names[m].filter((name) => given.includes(name)) : given;
  }));
  const alias = (m, name) => `m${RUNTIME_MODULES.indexOf(m)}_${name}`;
  const list = (m) => names[m].map((name) => `${name} as ${alias(m, name)}`).join(", ");
  const state = { usedSharedKitCss: false };
  const outdir = join(parent, ".runtime"); // names only: nothing is written there
  const res = await esbuild.build({
    ...appUiOptions(outdir, createMiniEsbuildPlugins(state)),
    stdin: {
      contents: `import "@mini/kit";\n${RUNTIME_MODULES.map((m) => `export { ${list(m)} } from "${m}";`).join("\n")}`,
      resolveDir: appDirs[0],
      sourcefile: `runtime-${group}.js`,
      loader: "js",
    },
    entryNames: `assets/${group}-[hash]`,
    write: false,
  });
  const entry = Object.entries(res.metafile.outputs).find(([, o]) => o.entryPoint);
  const repeated = new Set(entry[1].cssBundle ? repeatedStyles(res.metafile, entry[1].cssBundle).map((path) => resolve(path)) : []);
  const files = res.outputFiles.filter((f) => !repeated.has(resolve(f.path))).map((f) => ({ rel: relative(outdir, f.path).replaceAll("\\", "/"), contents: f.contents }));
  const rel = (p) => relative(outdir, resolve(p)).replaceAll("\\", "/");
  const jsRel = rel(entry[0]);
  return {
    files,
    jsRel,
    /** The entry and every file it needs before it can run: the page asks for all of them at once. */
    startRel: [jsRel, ...entry[1].imports.filter((i) => i.kind === "import-statement" && !i.external).map((i) => rel(i.path))],
    cssRel: entry[1].cssBundle ? rel(entry[1].cssBundle) : "",
    usedSharedKitCss: state.usedSharedKitCss,
    moduleText: (m) => `export { ${names[m].map((name) => `${alias(m, name)} as ${name}`).join(", ")} } from "./${basename(jsRel)}";`,
  };
}

/** Points an app's own imports of the runtime's modules at the group's file. A name the runtime lacks fails the build. */
const runtimePlugin = (runtime) => ({
  name: "mini-group-runtime",
  setup(build) {
    const file = `./${basename(runtime.jsRel)}`;
    build.onResolve({ filter: /^\.\// }, (args) => (args.path === file && args.namespace === "mini-runtime" ? { path: file, external: true } : null));
    build.onResolve({ filter: RUNTIME_RE }, (args) => ({ path: args.path, namespace: "mini-runtime", sideEffects: false }));
    build.onLoad({ filter: /.*/, namespace: "mini-runtime" }, (args) => ({ contents: runtime.moduleText(args.path), loader: "js" }));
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
      const rawHtml = readFileSync(htmlPath, "utf8");
      const entryMatch = /<script\b[^>]*\btype=["']module["'][^>]*\bsrc=["']([^"']+)["'][^>]*><\/script>/i.exec(rawHtml);
      if (!entryMatch) throw new Error(`[mini] no module entry script found in ${htmlPath}`);
      const entryRel = entryMatch[1].replace(/^\//, "");
      const entryAbs = join(appDir, entryRel);

      const runtime = await groupRuntime(appDir);
      const state = { usedSharedKitCss: runtime?.usedSharedKitCss ?? false };
      const plugins = createMiniEsbuildPlugins(state);
      const res = await esbuild.build({
        entryPoints: { index: entryAbs },
        ...appUiOptions(uiOutDir, runtime ? [runtimePlugin(runtime), ...plugins] : plugins),
      });
      for (const file of runtime?.files ?? []) writeFileSync(join(uiOutDir, file.rel), file.contents);

      const { jsRel, cssRel } = findEntryOutputs(res.metafile, entryAbs, uiOutDir);
      if (!jsRel) throw new Error(`esbuild did not emit entry JS for ${appDir}`);
      if (cssRel) for (const path of repeatedStyles(res.metafile, join(uiOutDir, cssRel))) rmSync(path, { force: true });

      writeFileSync(join(uiOutDir, "mini-boot.js"), BOOT_SCRIPT);
      let html = rawHtml.replace(entryMatch[0], "");
      html = injectHeadTag(html, `<script src="./mini-boot.js"></script>`, { prepend: true });
      if (state.usedSharedKitCss) {
        html = injectHeadTag(html, `<link rel="stylesheet" href="${SHARED_KIT_CSS_HREF}">`);
      }
      for (const css of [runtime?.cssRel, cssRel]) {
        if (css) html = injectHeadTag(html, `<link rel="stylesheet" crossorigin href="./${css}">`);
      }
      for (const js of runtime?.startRel ?? []) html = injectHeadTag(html, `<link rel="modulepreload" crossorigin href="./${js}">`);
      html = injectHeadTag(html, `<script type="module" crossorigin src="./${jsRel}"></script>`);
      writeFileSync(join(uiOutDir, "index.html"), html);
    })());
  }

  // 2. Worker bundle (when src/worker.ts or src/worker.js exists), and the small one its widgets read from (manifest `entry.widgetWorker`)
  for (const name of ["worker", "widget-worker"]) {
    const workerEntry = [`src/${name}.ts`, `src/${name}.js`].map((f) => join(appDir, f)).find(existsSync);
    if (!workerEntry) continue;
    tasks.push((async () => {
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
