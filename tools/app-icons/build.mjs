#!/usr/bin/env node
// Owns the Jelly icon files: flattens each icon's layers into its `icon.svg`, checks the layer rules, writes the
// Mini mark's brand files, and prints the tones for a hue.
//
//   node tools/app-icons/build.mjs            rewrite every icon.svg from its layers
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
// Nothing here writes under apps/.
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

/**
 * Checks every folder of layers and flattens the clean ones.
 * Returns the problems found and the `icon.svg` each clean folder should hold, by repo-relative path.
 */
export function build(root) {
  const problems = [];
  const files = {};
  for (const { dir, rules } of sources(root)) {
    const layers = readLayers(join(root, dir));
    const found = checkLayers(dir, layers, rules);
    problems.push(...found);
    if (!found.length) files[`${dir}/icon.svg`] = flatten(layers);
  }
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

  console.log(`icon.svg: ${write(root, files)} of ${Object.keys(files).length} written.`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
