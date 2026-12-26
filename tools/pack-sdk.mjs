#!/usr/bin/env node
// Packs Mini's app packages (@mini/types, @mini/sdk and @mini/kit) as three ordinary npm tarballs, so an app can be built in a
// folder of its own, outside this repository:
//
//   node tools/pack-sdk.mjs [--out DIR]                 # default packages/.local/sdk
//   mini app new hello --dir ~/apps --sdk DIR           # the new project depends on those three files
//
// Inside the repository the three packages are TypeScript sources that the workspace links. An installed copy has to be
// JavaScript, because Node loads parts of it by itself (the Vite preset, the test host) and does not read TypeScript inside
// node_modules. So each source file becomes a .js and a .d.ts at the same path, with full file names in its imports; the
// stylesheets, the fonts and their licences are copied as they are. The layout stays `src/...`, which is how the Vite preset
// recognises the kit's shared stylesheets in an installed copy.
//
// This only writes files. The packages stay `"private": true`, so `npm publish` refuses them: putting them on a public registry
// is the owner's decision.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The list the scaffolder reads (`--sdk DIR`): which tarball is which package. */
export const INDEX_FILE = "mini-sdk.json";

/** The three packages, in the order they depend on each other. `src`: the folder whose sources are shipped. */
export const PACKAGES = [
  { name: "@mini/types", dir: "sdk/types", src: "." },
  { name: "@mini/sdk", dir: "sdk/js", src: "src" },
  { name: "@mini/kit", dir: "ui/kit", src: "src" },
];

const slash = (p) => p.replaceAll("\\", "/");
const isTest = (rel) => /\.(test|bench|browser|ui\.test)\.[cm]?[jt]sx?$/.test(rel) || /(^|\/)(testing|test|node_modules|dist)\//.test(rel);
const isSource = (rel) => /\.tsx?$/.test(rel) && !rel.endsWith(".d.ts");

function walk(dir, base = dir) {
  return readdirSync(dir).sort().flatMap((n) => {
    if (n === "node_modules" || n === "dist") return [];
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p, base) : [slash(relative(base, p))];
  });
}

/** What of a package goes into its tarball: `sources` are compiled, `assets` are copied. */
export function shippedFiles(pkg, at = root) {
  const all = walk(join(at, pkg.dir, pkg.src)).filter((rel) => !isTest(rel));
  return {
    sources: all.filter(isSource),
    assets: all.filter((rel) => [".css", ".woff2", ".txt"].includes(extname(rel)) || rel === "manifest.schema.json"),
  };
}

/**
 * The compiled text with the whole file name in every relative import (`./icons` → `./icons.js`, `./parts` → `./parts/index.js`):
 * Node and `moduleResolution: "nodenext"` need it. `has(rel)` says whether that source exists. Stylesheets are left alone.
 */
export function fullSpecifiers(code, fromRel, has) {
  return code.replace(/(\bfrom\s*|\bimport\s*\(?\s*)(["'])(\.{1,2}\/[^"'\n]+)\2/g, (whole, lead, quote, spec) => {
    const base = slash(join(dirname(fromRel), spec.replace(/\.tsx?$/, "")));
    const bare = spec.replace(/\.tsx?$/, "");
    if (has(`${base}.ts`) || has(`${base}.tsx`)) return `${lead}${quote}${bare}.js${quote}`;
    if (has(`${base}/index.ts`)) return `${lead}${quote}${bare}/index.js${quote}`;
    return whole;
  });
}

/** `./src/vite.ts` → `{types: "./src/vite.d.ts", default: "./src/vite.js"}`. */
const compiled = (file) => ({ types: file.replace(/\.tsx?$/, ".d.ts"), default: file.replace(/\.tsx?$/, ".js") });

/** The package.json of the tarball, from the workspace's own. */
export function packedManifest(source, versions, extra = {}) {
  const workspace = (deps = {}) => Object.fromEntries(Object.entries(deps).map(([k, v]) => [k, String(v).startsWith("workspace:") ? versions[k] : v]));
  const out = {
    name: source.name, version: source.version, private: true, license: source.license, type: "module",
    description: source.description ?? extra.description,
    sideEffects: Array.isArray(source.sideEffects) ? source.sideEffects.map((s) => s.replace(/\.tsx?$/, ".js")) : source.sideEffects,
    exports: extra.exports, files: extra.files,
    dependencies: workspace(source.dependencies), peerDependencies: source.peerDependencies,
  };
  // The app brings these itself, so they are peers. One Preact in an app: the kit uses the app's copy. And one Mini package from
  // the same set: as a plain dependency, an installer would look for "@mini/types" on a public registry, where Mini has none and
  // somebody else could put one.
  for (const [k, v] of Object.entries(out.dependencies ?? {})) {
    if (k !== "preact" && !(k in versions)) continue;
    out.peerDependencies = { ...out.peerDependencies, [k]: k === "preact" ? `^${v}` : v };
    delete out.dependencies[k];
  }
  return JSON.parse(JSON.stringify(out)); // drops the undefined ones
}

/** The `exports` of a packed package. */
export function exportsOf(name, source) {
  if (name === "@mini/types") {
    // Imported by file (`@mini/types/kinds`), by the Vite preset with the extension too. Every file by its own name, no patterns:
    // Vite reads the dot of a "./*.ts" pattern as any letter, so `pointParts` would match it and not be found.
    const files = shippedFiles(PACKAGES[0]).sources.filter((f) => f !== "index.ts").map((f) => f.replace(/\.tsx?$/, ""));
    return {
      ".": compiled("./index.ts"), "./manifest.schema.json": "./manifest.schema.json", "./package.json": "./package.json",
      ...Object.fromEntries(files.flatMap((f) => [[`./${f}`, compiled(`./${f}.ts`)], [`./${f}.ts`, `./${f}.js`]])),
    };
  }
  if (!source.exports) return { ".": compiled(`./${source.main}`), "./package.json": "./package.json" };
  const out = {};
  for (const [key, to] of Object.entries(source.exports)) {
    if (typeof to === "string" && to.startsWith("./dist/")) continue; // the shell's own build output, no part of an app
    out[key] = typeof to === "string" ? to : compiled(to.default);
  }
  if (name === "@mini/sdk") out["./tsconfig.app.json"] = "./tsconfig.app.json";
  return out;
}

/** What an app's own tsconfig.json extends: this repository's base options, for a project outside it. */
function appTsconfig() {
  const base = JSON.parse(readFileSync(join(root, "tsconfig.base.json"), "utf8"));
  return { compilerOptions: { ...base.compilerOptions, types: ["vite/client", "node"] } };
}

/** One program over every source of `packages`, so the files they share are read and checked once. */
function programFor(ts, packages) {
  const base = JSON.parse(readFileSync(join(root, "tsconfig.base.json"), "utf8")).compilerOptions;
  const { options } = ts.convertCompilerOptionsFromJson({ ...base, noEmit: false, declaration: true, sourceMap: false, removeComments: false, allowImportingTsExtensions: false, rewriteRelativeImportExtensions: false, rootDir: root, outDir: join(root, "packages/.local") }, root);
  return ts.createProgram(packages.flatMap((pkg) => shippedFiles(pkg).sources.map((s) => join(root, pkg.dir, pkg.src, s))), options);
}

function compile(ts, program, pkg, stage) {
  const srcDir = join(root, pkg.dir, pkg.src);
  const { sources, assets } = shippedFiles(pkg);
  const own = new Set(sources);
  const problems = [];
  for (const rel of sources) {
    const file = program.getSourceFile(join(srcDir, rel));
    problems.push(...program.getDeclarationDiagnostics(file));
    const res = program.emit(file, (name, text) => {
      const ext = name.endsWith(".d.ts") ? ".d.ts" : ".js";
      const to = join(stage, pkg.src, rel.replace(/\.tsx?$/, ext));
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, fullSpecifiers(text, rel, (f) => own.has(f)));
    });
    if (res.emitSkipped) throw new Error(`${pkg.name}: ${rel} could not be compiled`);
  }
  if (problems.length) throw new Error(`${pkg.name}: some types cannot be written down for other projects:\n${ts.formatDiagnostics(problems.slice(0, 10), { getCanonicalFileName: (f) => f, getCurrentDirectory: () => root, getNewLine: () => "\n" })}`);
  for (const rel of assets) {
    const to = join(stage, pkg.src, rel);
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(join(srcDir, rel), to);
  }
}

/** Build the three tarballs into `out`. Returns the index that is also written to `out/mini-sdk.json`. */
export function packSdk({ out, packages = PACKAGES, ts = createRequire(import.meta.url)("typescript"), log = () => {} }) {
  mkdirSync(out, { recursive: true });
  const read = (p) => JSON.parse(readFileSync(join(root, p.dir, "package.json"), "utf8"));
  const versions = Object.fromEntries(PACKAGES.map((p) => [p.name, read(p).version]));
  const files = {};
  const program = programFor(ts, packages);
  for (const pkg of packages) {
    const source = read(pkg);
    const stage = join(out, ".stage", pkg.name.slice("@mini/".length));
    rmSync(stage, { recursive: true, force: true });
    mkdirSync(stage, { recursive: true });
    compile(ts, program, pkg, stage);
    for (const f of ["LICENSE", "NOTICE"]) copyFileSync(join(root, f), join(stage, f));
    if (existsSync(join(root, pkg.dir, "README.md"))) copyFileSync(join(root, pkg.dir, "README.md"), join(stage, "README.md"));
    if (pkg.name === "@mini/sdk") writeFileSync(join(stage, "tsconfig.app.json"), `${JSON.stringify(appTsconfig(), null, 2)}\n`);
    const description = { "@mini/types": "Types and shared rules of Mini's app platform.", "@mini/kit": "Mini's web UI kit: tokens, icons and Preact components, light and dark." }[pkg.name];
    writeFileSync(join(stage, "package.json"), `${JSON.stringify(packedManifest(source, versions, { description, exports: exportsOf(pkg.name, source) }), null, 2)}\n`);
    // npm's own packer: the same bytes for the same files, and what an install expects.
    const res = spawnSync("npm", ["pack", "--ignore-scripts", "--json", "--pack-destination", resolve(out)], { cwd: stage, encoding: "utf8", shell: process.platform === "win32" });
    if (res.status !== 0) throw new Error(`npm pack failed for ${pkg.name}:\n${res.stderr || res.error}`);
    const parsed = JSON.parse(res.stdout);
    const made = Array.isArray(parsed) ? parsed[0] : (parsed[pkg.name] ?? Object.values(parsed)[0]);
    files[pkg.name] = made.filename.replace(/^@/, "").replace("/", "-");
    log(`${pkg.name} ${source.version}  ${files[pkg.name]}  ${Math.round(made.size / 1024)} KB, ${made.entryCount} files`);
  }
  rmSync(join(out, ".stage"), { recursive: true, force: true });
  const index = { schema: 1, packages: files };
  writeFileSync(join(out, INDEX_FILE), `${JSON.stringify(index, null, 2)}\n`);
  return index;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf("--out");
  if (i > 0 && !process.argv[i + 1]) { console.error("usage: node tools/pack-sdk.mjs [--out DIR]"); process.exit(2); }
  const out = resolve(i > 0 ? process.argv[i + 1] : join(root, "packages/.local/sdk"));
  try {
    packSdk({ out, log: (l) => console.log(l) });
    console.log(`\nWritten to ${relative(process.cwd(), out) || "."}. Start a project with:\n  mini app new <name> --dir <folder> --sdk ${relative(process.cwd(), out) || "."}`);
  } catch (e) { console.error(e.message); process.exit(1); }
}
