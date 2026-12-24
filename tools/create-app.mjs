#!/usr/bin/env node
// Scaffold a new mini package from tools/templates: an app (a working view and one worker action), a plugin ("Add-on"), a service,
// a pack or a browser extension. Same templates and rules as `mini app new` (crates/mini/src/appdev.rs); options live in
// tools/templates/kinds.json.
//
//   node tools/create-app.mjs <name> [--kind app|plugin|service|pack|extension] [--for <host app id>] [--point <id>] [--script]
//        [--start list] [--surfaces widget,status] [--pack-type language|theme|skills]
//        [--id dev.acme.<name>] [--title "My App"] [--publisher acme:Acme] [--dir apps] [--sdk DIR]
//
// --start list: an app that already keeps, finds and edits a list, in place of one button. See tools/templates/app-list.
//
// --sdk DIR: a project that lives outside this repository. DIR is what `node tools/pack-sdk.mjs --out DIR` wrote; the project
// depends on those files instead of the workspace.
//
// Then:  pnpm install && pnpm --filter @mini-app/<name> build && node tools/pack-apps.mjs --apps <name>
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const templatesDir = join(dirname(fileURLToPath(import.meta.url)), "templates");

const opt = (n) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : undefined; };
const name = process.argv[2];

export function substitutions({ name, id, title, publisherId, publisherName, kind = "app", host = "", point = "", counterKey = "count" }) {
  return {
    __NAME__: name, __ID__: id, __TITLE__: title, __PUBLISHER_ID__: publisherId, __PUBLISHER_NAME__: publisherName,
    __NS__: name.replace(/[^a-z0-9]/g, ""), // action id prefix: "my-app" → "myapp.greet.v1"
    __KIND__: kind, __HOST__: host, __POINT__: point, __COUNTER_KEY__: counterKey,
  };
}

export function validate({ name, id }) {
  if (!/^[a-z][a-z0-9-]{1,38}[a-z0-9]$/.test(name ?? "")) return `App name "${name ?? ""}" must be lowercase letters, digits and dashes (3-40 chars), starting with a letter.`;
  if (!/^[a-z0-9.-]{3,100}$/.test(id) || !id.includes(".")) return `App id "${id}" must be reverse-DNS ([a-z0-9.-], 3-100 chars, e.g. dev.acme.${name}).`;
  return null;
}

const plain = (what, v) => (!v || /["\\\u0000-\u001f]/.test(v) ? `${what} "${v}" cannot be empty or contain quotes, backslashes or line breaks.` : null);
const hostOk = (id) => /^[a-z0-9.-]{3,100}$/.test(id) && id.includes(".");
const pointOk = (p) => p.length <= 64 && /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/.test(p);

function walk(dir) {
  return readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));
}

export function config() {
  return JSON.parse(readFileSync(join(templatesDir, "kinds.json"), "utf8"));
}

/** The packed packages in `dir` (`mini-sdk.json`, written by tools/pack-sdk.mjs) as `file:` dependencies. */
export function sdkFiles(dir) {
  const at = resolve(dir);
  let index;
  try { index = JSON.parse(readFileSync(join(at, "mini-sdk.json"), "utf8")); } catch { index = undefined; }
  if (index?.schema !== 1) throw new Error(`--sdk "${dir}" has no packed Mini packages. Make them in a Mini checkout: node tools/pack-sdk.mjs --out ${dir}`);
  return Object.fromEntries(Object.entries(index.packages).map(([name, file]) => {
    if (!/^[A-Za-z0-9._-]+\.tgz$/.test(file) || !existsSync(join(at, file))) throw new Error(`--sdk "${dir}" is missing ${file}. Pack the packages again.`);
    return [name, `file:${join(at, file).split("\\").join("/")}`];
  }));
}

/** What a project of its own keeps out of git. The same text as in crates/mini/src/appdev.rs. */
const OUTSIDE_GITIGNORE = "node_modules/\ndist/\n*.minipkg\n";

/** A template file for a project outside the repository: the packed packages in package.json, and the base options in tsconfig.json. */
export function outsideFile(rel, text, sdk) {
  if (rel === "package.json") {
    for (const [name, at] of Object.entries(sdk)) text = text.replace(`"${name}": "workspace:*"`, `"${name}": ${JSON.stringify(at)}`);
    // The preset's types name Node, which the workspace has at its root.
    return text.replace('"devDependencies": {\n', '"devDependencies": {\n    "@types/node": "^22",\n');
  }
  return rel === "tsconfig.json" ? text.replace('"../../tsconfig.base.json"', '"@mini/sdk/tsconfig.app.json"') : text;
}

export function scaffold({ name, id, title, publisherId, publisherName, parent, kind = "app", host, point, surfaces = [], packType, script = false, start, sdk }) {
  const problem = validate({ name, id }) ?? plain("The title", title) ?? plain("The publisher", publisherName) ?? plain("The publisher id", publisherId);
  if (problem) throw new Error(problem);
  const cfg = config();
  const kc = cfg.kinds[kind];
  if (!kc) throw new Error(`--kind "${kind}" must be one of ${Object.keys(cfg.kinds).join(", ")}.`);

  // --for / --point: plugins and packs attach to a host app; nothing else has one.
  const needsHost = kc.host === "required";
  if (needsHost && !host) throw new Error(`a ${kind} attaches to a host app: add --for <host app id>, for example --for dev.mini.editor.`);
  if (needsHost && !hostOk(host)) throw new Error(`--for "${host}" must be the id of the host app, like dev.mini.editor.`);
  if (!needsHost && host) throw new Error(`--for does not apply to ${/^[aeiou]/.test(kind) ? "an" : "a"} ${kind}: only plugins and packs attach to a host app.`);
  if (!needsHost && point) throw new Error("--point only applies to a plugin or a pack.");
  if (needsHost && point && !pointOk(point)) throw new Error(`--point "${point}" must look like editor.keymap (lowercase, dotted).`);
  let pointId = point ?? "";
  if (needsHost && !point) {
    const short = host.split(".").pop().replace(/[^a-z0-9-]/g, "");
    pointId = kc.points?.[host] ?? `${/^[a-z]/.test(short) ? short : "host"}.extension`; // `points`: what Mini's own apps declare
  }

  // --start: a fuller template of the same kind (the kind's `starts`).
  const startCfg = start === undefined ? undefined : kc.starts?.[start];
  if (start !== undefined && !kc.starts) throw new Error("--start only applies to an app.");
  if (start !== undefined && !startCfg) throw new Error(`unknown start "${start}": use ${Object.keys(kc.starts).join(" or ")}, or leave --start out for a small app with one button.`);

  // --surfaces: `view` is always there for an app.
  const known = Object.keys(cfg.surfaces);
  const chosen = [];
  for (const s of surfaces) {
    if (s === "view") {
      if (kind !== "app") throw new Error(`--surfaces view only applies to an app: a ${kind} has no screen of its own.`);
      continue;
    }
    if (!known.includes(s)) throw new Error(`unknown surface "${s}": use ${known.join(" or ")} (an app always has its view).`);
    if (!kc.surfaces) throw new Error(`--surfaces does not apply to a ${kind}.`);
    if (!chosen.includes(s) && !startCfg?.surfaces?.includes(s)) chosen.push(s);
  }

  // --script: a service as one plain worker.js (the template named by the kind's `script` entry).
  if (script && !kc.script) throw new Error(`--script only applies to a service: ${/^[aeiou]/.test(kind) ? "an" : "a"} ${kind} needs a build step of its own.`);
  if (script && chosen.length) throw new Error("--surfaces does not apply to a --script service: add the widget or status action to worker.js and manifest.json by hand.");

  // --pack-type
  if (packType && kind !== "pack") throw new Error("--pack-type only applies to a pack.");
  const pt = kind === "pack" ? packType ?? kc.defaultPackType : "";
  const packCfg = kind === "pack" ? cfg.packTypes[pt] : undefined;
  if (kind === "pack" && !packCfg) throw new Error(`unknown pack type "${pt}": use ${Object.keys(cfg.packTypes).join(", ")}.`);

  const packed = sdk && !script ? sdkFiles(sdk) : undefined;
  const target = join(parent, name);
  if (existsSync(target)) throw new Error(`${relative(process.cwd(), target) || target} already exists; pick another name.`);
  const subs = substitutions({ name, id, title, publisherId, publisherName, kind, host: host ?? "", point: pointId, counterKey: kc.counterKey });
  const joinField = (f) => chosen.map((s) => cfg.surfaces[s][f] ?? "").join("");
  // Text placeholders first: the fragments use tokens too.
  const placeholders = {
    __MANIFEST_ACTIONS__: joinField("manifestActions"), __MANIFEST_CAPABILITIES__: joinField("manifestCapabilities"), __MANIFEST_WIDGETS__: joinField("manifestWidgets"),
    __SURFACE_TYPES__: joinField("types"), __SURFACE_ACTIONS__: joinField("actions"),
    __PACK_SKILLS__: packCfg?.packSkills ?? "", __PACK__: packCfg?.pack ?? "", __CATEGORY__: packCfg?.category ?? "",
  };
  const render = (text) => {
    for (const [k, v] of Object.entries(placeholders)) text = text.replaceAll(k, v);
    for (const [k, v] of Object.entries(subs)) text = text.replaceAll(k, v);
    return text;
  };

  const templateDir = join(templatesDir, script ? kc.script.dir : (startCfg ?? kc).dir);
  const entries = walk(templateDir).map((file) => [relative(templateDir, file), readFileSync(file, "utf8")]);
  for (const [path, text] of Object.entries(packCfg?.files ?? {})) entries.push([path, text]);
  if (packed) entries.push([".gitignore", OUTSIDE_GITIGNORE]);
  const files = [];
  for (const [rel, text] of entries) {
    const out = join(target, render(rel));
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, packed ? outsideFile(rel.split("\\").join("/"), render(text), packed) : render(text));
    files.push(relative(target, out).split("\\").join("/"));
  }
  return { target, files: files.sort() };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!name || name.startsWith("--")) {
    console.error('usage: node tools/create-app.mjs <name> [--kind app|plugin|service|pack|extension] [--for <host app id>] [--start list] [--surfaces widget,status] [--script] [--id dev.acme.<name>] [--title "My App"] [--publisher acme:Acme] [--dir apps] [--sdk DIR]');
    process.exit(2);
  }
  const [pid, ...pname] = (opt("publisher") ?? "local:Local").split(":");
  try {
    const kind = opt("kind") ?? "app";
    const r = scaffold({
      name, id: opt("id") ?? `dev.local.${name}`, parent: resolve(opt("dir") ?? join(root, "apps")), publisherId: pid, publisherName: pname.join(":") || pid,
      title: opt("title") ?? name.split("-").map((w) => w[0].toUpperCase() + w.slice(1)).join(" "),
      kind, host: opt("for"), point: opt("point"), packType: opt("pack-type"), script: process.argv.includes("--script"), start: opt("start"), sdk: opt("sdk"),
      surfaces: (opt("surfaces") ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    });
    const shown = relative(process.cwd(), r.target);
    if (process.argv.includes("--script")) {
      console.log(`Created ${kind} ${shown}:\n  ${r.files.join("\n  ")}\n\nNext: edit worker.js, then\n  mini app check ${shown}\n  mini app pack ${shown}   # nothing to install or build`);
      process.exit(0);
    }
    if (opt("sdk")) {
      console.log(`Created ${kind} ${shown}:\n  ${r.files.join("\n  ")}\n\nNext:\n  cd ${shown}\n  npm install\n  npm test && npm run build\n  mini app check .\n  mini app pack dist`);
      process.exit(0);
    }
    console.log(`Created ${kind} ${relative(process.cwd(), r.target)}:\n  ${r.files.join("\n  ")}\n\nNext:\n  pnpm install\n  pnpm --filter @mini-app/${name} test build\n  mini app check ${relative(process.cwd(), r.target)}   # the install errors, before you install\n  node tools/pack-apps.mjs --apps ${name}   # → packages/.local/<id>.minipkg`);
  } catch (e) { console.error(e.message); process.exit(1); }
}
