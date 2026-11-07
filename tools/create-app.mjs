#!/usr/bin/env node
// Scaffold a new mini app from tools/templates/app: a working view and one worker action.
//
//   node tools/create-app.mjs <name> [--id dev.acme.<name>] [--title "My App"] [--publisher acme:Acme] [--dir apps]
//
// Then:  pnpm install && pnpm --filter @mini-app/<name> build && node tools/pack-apps.mjs --apps <name>
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const templateDir = join(dirname(fileURLToPath(import.meta.url)), "templates/app");

const opt = (n) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : undefined; };
const name = process.argv[2];

export function substitutions({ name, id, title, publisherId, publisherName }) {
  return {
    __NAME__: name, __ID__: id, __TITLE__: title, __PUBLISHER_ID__: publisherId, __PUBLISHER_NAME__: publisherName,
    __NS__: name.replace(/[^a-z0-9]/g, ""), // action id prefix: "my-app" → "myapp.greet.v1"
  };
}

export function validate({ name, id }) {
  if (!/^[a-z][a-z0-9-]{1,38}[a-z0-9]$/.test(name ?? "")) return `App name "${name ?? ""}" must be lowercase letters, digits and dashes (3-40 chars), starting with a letter.`;
  if (!/^[a-z0-9.-]{3,100}$/.test(id) || !id.includes(".")) return `App id "${id}" must be reverse-DNS ([a-z0-9.-], 3-100 chars, e.g. dev.acme.${name}).`;
  return null;
}

function walk(dir) {
  return readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));
}

export function scaffold({ name, id, title, publisherId, publisherName, parent }) {
  const problem = validate({ name, id });
  if (problem) throw new Error(problem);
  const target = join(parent, name);
  if (existsSync(target)) throw new Error(`${relative(process.cwd(), target) || target} already exists; pick another name.`);
  const subs = substitutions({ name, id, title, publisherId, publisherName });
  const files = [];
  for (const file of walk(templateDir)) {
    let text = readFileSync(file, "utf8");
    for (const [k, v] of Object.entries(subs)) text = text.replaceAll(k, v);
    const out = join(target, relative(templateDir, file));
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, text);
    files.push(relative(target, out));
  }
  return { target, files: files.sort() };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!name || name.startsWith("--")) {
    console.error('usage: node tools/create-app.mjs <name> [--id dev.acme.<name>] [--title "My App"] [--publisher acme:Acme] [--dir apps]');
    process.exit(2);
  }
  const [pid, ...pname] = (opt("publisher") ?? "local:Local").split(":");
  try {
    const r = scaffold({
      name, id: opt("id") ?? `dev.local.${name}`, parent: resolve(opt("dir") ?? join(root, "apps")), publisherId: pid, publisherName: pname.join(":") || pid,
      title: opt("title") ?? name.split("-").map((w) => w[0].toUpperCase() + w.slice(1)).join(" "),
    });
    console.log(`Created ${relative(process.cwd(), r.target)}:\n  ${r.files.join("\n  ")}\n\nNext:\n  pnpm install\n  pnpm --filter @mini-app/${name} test build\n  node tools/pack-apps.mjs --apps ${name}   # → packages/<id>.minipkg`);
  } catch (e) { console.error(e.message); process.exit(1); }
}
