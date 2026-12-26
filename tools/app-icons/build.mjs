#!/usr/bin/env node
// Owns the Jelly icon files: flattens each icon's layers into its `icon.svg`, lists the pack's files for the shell,
// checks the layer rules, writes the Mini mark's brand files, and prints the tones for a hue.
//
//   node tools/app-icons/build.mjs            rewrite every icon.svg from its layers, and the pack's two lists
//   node tools/app-icons/build.mjs --check    write nothing; exit 1 naming each file and rule that fails
//   node tools/app-icons/build.mjs --brand    write the Mini mark's brand files from its layers: assets/brand/Mini.icon/,
//                                             the brand SVGs, the About page's two SVGs, and (on a Mac with Icon
//                                             Composer) Assets.car, mini.icns and apple-build.json
//   node tools/app-icons/build.mjs --ramp 250 print the four tones for a hue (an angle from 0 to 360, or "orange")
//   node tools/app-icons/build.mjs --dir icon --flat icon.svg
//                                             check one folder of layers as an app icon (your own app's), and
//                                             write the flat file; with --check, only compare it
//   --root DIR                                work on another copy of the repository (the tests do)
//
// Layers live in ui/shell/src/iconPacks/jelly/<app id>/ (apps) and assets/brand/mini/ (the Mini mark).
// Beside the app folders sit icons.ts and layers.ts: every file of the pack as a plain import, which is how the shell
// reaches them. They are written here because a bundler has to be told each file by name (only Vite can be handed a
// pattern, and Mini is also built with esbuild). Nothing here writes under apps/.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { appleProblems, compileApple } from "./apple.mjs";
import { brandSvgs } from "./brand.mjs";
import { composerFiles } from "./composer.mjs";
import { APP_RULES, MARK_RULES, checkLayers, flatten, readLayers } from "./layers.mjs";
import { describe } from "./ramp.mjs";

export const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const PACK_DIR = "ui/shell/src/iconPacks/jelly";
/** The same icons for the host, which serves them to apps: `/api/v1/apps/<id>/icon` is the picture that the sidebar shows. */
export const HOST_LIST = "crates/mini-host/src/icon_pack_list.rs";
export const MARK_DIR = "assets/brand/mini";
export const BRAND_DOCUMENT = "assets/brand/Mini.icon";

/** App ids that may use the reserved orange. */
const ORANGE_APPS = new Set(["dev.mini.agent"]);

/** Every folder of layers under `root`: one per app in the pack, then the Mini mark. */
export function sources(root) {
  const pack = join(root, PACK_DIR);
  const apps = existsSync(pack)
    ? readdirSync(pack)
        .filter((name) => statSync(join(pack, name)).isDirectory())
        .sort()
        .map((id) => ({ dir: `${PACK_DIR}/${id}`, rules: { ...APP_RULES, orange: ORANGE_APPS.has(id) } }))
    : [];
  const mark = existsSync(join(root, MARK_DIR)) ? [{ dir: MARK_DIR, rules: MARK_RULES }] : [];
  return [...apps, ...mark];
}

const LIST_HEAD = [
  "// Written by `node tools/app-icons/build.mjs` from the folders beside this file; `--check` fails when it is stale.",
  "// Do not edit it by hand.",
  '/// <reference types="vite/client" />',
];

/** A module that imports `files` (each `{ id, file }`, a path under the pack) as text and exports them by app id. */
function listModule(about, name, type, files, value) {
  const names = new Map(files.map((entry, i) => [entry, `f${i}`]));
  const ids = [...new Set(files.map((entry) => entry.id))];
  return [
    ...LIST_HEAD,
    ...files.map((entry) => `import ${names.get(entry)} from "./${entry.id}/${entry.file}?raw";`),
    "",
    `/** ${about} */`,
    `export const ${name}: Readonly<Record<string, ${type}>> = {`,
    ...ids.map((id) => `  ${JSON.stringify(id)}: ${value(files.filter((entry) => entry.id === id).map((entry) => names.get(entry)))},`),
    "};",
    "",
  ].join("\n");
}

/** The host's list: each app's icon as text, sorted by app id so that it can be searched by halves. */
function hostList(apps) {
  const ids = apps.map(({ id }) => id).sort();
  return [
    "// Written by `node tools/app-icons/build.mjs` from the folders of the icon pack; `--check` fails when it is stale.",
    "// Do not edit it by hand.",
    "#[rustfmt::skip]",
    "pub static ICONS: &[(&str, &str)] = &[",
    ...ids.map((id) => `    (${JSON.stringify(id)}, include_str!("../../../${PACK_DIR}/${id}/icon.svg")),`),
    "];",
    "",
  ].join("\n");
}

/** The pack's lists, by repo-relative path: each app's icon (for the shell and for the host), and each app's layers, back first. */
function packLists(apps) {
  const icons = apps.map(({ id }) => ({ id, file: "icon.svg" }));
  const layers = apps.flatMap(({ id, layers }) => layers.map(({ file }) => ({ id, file })));
  return {
    [`${PACK_DIR}/icons.ts`]: listModule("Each app's icon in this pack, as SVG text, by app id.", "ICONS", "string", icons, ([icon]) => icon),
    [HOST_LIST]: hostList(apps),
    [`${PACK_DIR}/layers.ts`]: listModule(
      "Each app's icon in this pack cut into layers, back first, as SVG text, by app id.",
      "LAYERS",
      "readonly string[]",
      layers,
      (ofApp) => `[${ofApp.join(", ")}]`,
    ),
  };
}

/**
 * Checks every folder of layers and flattens the clean ones.
 * Returns the problems found and what each generated file should hold, by repo-relative path: the `icon.svg` of every
 * clean folder, and the pack's lists of its clean apps.
 */
export function build(root) {
  const problems = [];
  const files = {};
  const apps = [];
  for (const { dir, rules } of sources(root)) {
    const layers = readLayers(join(root, dir));
    const found = checkLayers(dir, layers, rules);
    problems.push(...found);
    if (found.length) continue;
    files[`${dir}/icon.svg`] = flatten(layers);
    if (dir.startsWith(`${PACK_DIR}/`)) apps.push({ id: dir.slice(PACK_DIR.length + 1), layers });
  }
  if (apps.length) Object.assign(files, packLists(apps));
  return { problems, files };
}

/** The Icon Composer document for the Mini mark, by repo-relative path. Empty when the mark has no clean layers. */
export function brandFiles(root) {
  if (!existsSync(join(root, MARK_DIR))) return {};
  const layers = readLayers(join(root, MARK_DIR));
  if (checkLayers(MARK_DIR, layers, MARK_RULES).length) return {};
  const files = {};
  for (const [path, text] of Object.entries(composerFiles(layers))) files[`${BRAND_DOCUMENT}/${path}`] = text;
  return files;
}

/** The brand SVGs for the Mini mark, by repo-relative path. Empty when the mark has no clean layers. */
export function brandSvgFiles(root) {
  if (!existsSync(join(root, MARK_DIR))) return {};
  const layers = readLayers(join(root, MARK_DIR));
  if (checkLayers(MARK_DIR, layers, MARK_RULES).length) return {};
  return brandSvgs(layers);
}

const read = (root, path) => (existsSync(join(root, path)) ? readFileSync(join(root, path), "utf8") : null);

/** Every file under a folder, as repo-relative paths. */
function listFiles(root, dir) {
  const base = join(root, dir);
  if (!existsSync(base)) return [];
  return readdirSync(base, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split("\\").join("/"));
}

/** Sentences for each generated file that is missing, different, or left over. */
function staleFiles(root, files, command, folder) {
  const problems = [];
  for (const [path, text] of Object.entries(files)) {
    const current = read(root, path);
    if (current === null) problems.push(`${path}: is missing; run ${command}`);
    else if (current !== text) problems.push(`${path}: is not what its layers produce; run ${command}`);
  }
  if (folder) {
    for (const path of listFiles(root, folder)) {
      if (!(path in files) && Object.keys(files).length) problems.push(`${path}: is not part of the document; run ${command}`);
    }
  }
  return problems;
}

/** Everything `--check` looks at: the layer rules, each icon.svg, the Mini document, the brand SVGs and Apple's build. */
export function check(root) {
  const { problems, files } = build(root);
  const brand = brandFiles(root);
  return [
    ...problems,
    ...staleFiles(root, files, "node tools/app-icons/build.mjs"),
    ...staleFiles(root, brand, "node tools/app-icons/build.mjs --brand", BRAND_DOCUMENT),
    ...staleFiles(root, brandSvgFiles(root), "node tools/app-icons/build.mjs --brand"),
    ...appleProblems(root),
  ];
}

function write(root, files) {
  let changed = 0;
  for (const [path, text] of Object.entries(files)) {
    if (read(root, path) === text) continue;
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
    changed += 1;
  }
  return changed;
}

/** Checks one folder of layers as an app icon, and writes or compares the flat file when `--flat` names one. */
function checkFolder(argv, folder, flatPath) {
  if (!folder || !existsSync(folder)) {
    console.error(`--dir needs a folder of layer files; "${folder ?? ""}" does not exist`);
    return 1;
  }
  const layers = readLayers(resolve(folder));
  const problems = checkLayers(folder, layers, APP_RULES);
  for (const problem of problems) console.error(problem);
  if (problems.length) return 1;
  if (flatPath) {
    const flat = flatten(layers);
    const current = existsSync(flatPath) ? readFileSync(flatPath, "utf8") : null;
    if (argv.includes("--check")) {
      if (current !== flat) {
        console.error(`${flatPath}: is not what its layers produce; run the same command without --check`);
        return 1;
      }
    } else if (current !== flat) writeFileSync(flatPath, flat);
  }
  console.log(`${folder}: ${layers.length} layers, no problems.`);
  return 0;
}

function main(argv) {
  const option = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const root = option("--root") ?? REPO;

  if (argv.includes("--dir")) return checkFolder(argv, option("--dir"), option("--flat"));

  if (argv.includes("--ramp")) {
    const hue = option("--ramp");
    const value = hue === "orange" ? hue : Number(hue);
    if (value !== "orange" && !(Number.isFinite(value) && value >= 0 && value <= 360)) {
      console.error('--ramp takes a hue from 0 to 360, or "orange"');
      return 1;
    }
    console.log(describe(value).join("\n"));
    return 0;
  }

  if (argv.includes("--check")) {
    const problems = check(root);
    for (const problem of problems) console.error(problem);
    if (problems.length) return 1;
    console.log(`Icons are current: ${sources(root).length} folders of layers.`);
    return 0;
  }

  const { problems, files } = build(root);
  for (const problem of problems) console.error(problem);
  if (problems.length) return 1;

  if (argv.includes("--brand")) {
    const brand = brandFiles(root);
    for (const path of listFiles(root, BRAND_DOCUMENT)) if (!(path in brand)) rmSync(join(root, path));
    console.log(`Mini.icon: ${write(root, brand)} of ${Object.keys(brand).length} files written.`);
    const svgs = brandSvgFiles(root);
    console.log(`Brand SVGs: ${write(root, svgs)} of ${Object.keys(svgs).length} files written.`);
    try {
      console.log(compileApple(root));
    } catch (error) {
      console.error(error.message);
      return 1;
    }
    return 0;
  }

  console.log(`Icon files: ${write(root, files)} of ${Object.keys(files).length} written.`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
