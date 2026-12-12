// Counts the style literals Project 1 did not reach (spec D9: apps/* and packages/*, and the frame packs), for the notes' Follow-up
// section. Run from the worktree root: node docs/superpowers/plans/2026-12-11-main-theme-p1-tools/follow-up-counts.mjs
// Source files only: dist, node_modules, build, target and .minipkg archives are skipped. Comments are stripped from CSS only (a `/*` inside a .ts string would eat code).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const SKIP = new Set(["dist", "node_modules", "build", "target", ".git"]);
function walk(dir, exts, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, exts, out);
    else if (exts.some((x) => e.name.endsWith(x))) out.push(p);
  }
  return out;
}
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "");
const norm = (s) => s.replace(/\s+/g, " ").trim();
const bump = (m, k, n = 1) => m.set(k, (m.get(k) ?? 0) + n);
const show = (title, m) => {
  console.log(`\n${title}`);
  let total = 0;
  for (const [k, v] of [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) { console.log(`  ${String(v).padStart(4)}  ${k}`); total += v; }
  console.log(`  ${String(total).padStart(4)}  total`);
};
const topDir = (f) => f.split("/").slice(0, 2).join("/");

// 1. border-radius: <n>px lines (CSS and inline style text) under apps/ and packages/, by directory
const radius = new Map();
for (const root of ["apps", "packages"]) for (const f of walk(root, [".css", ".ts", ".tsx"])) {
  const src = readFileSync(f, "utf8");
  const n = ((f.endsWith(".css") ? strip(src) : src).match(/border-radius:\s*[0-9.]+px/g) ?? []).length;
  if (n) bump(radius, topDir(f), n);
}
show("border-radius: <n>px under apps/ and packages/ (by directory)", radius);

// 2. disabled rules with a decimal opacity under apps/ and packages/ (the selector forms ui/shell/src/disabledOpacity.test.ts reads)
const DISABLED = /:disabled|\[disabled|\[aria-disabled|\[data-disabled|\.disabled(?![\w-])|\.is-disabled(?![\w-])/;
const dis = new Map();
const disRules = [];
for (const root of ["apps", "packages"]) for (const f of walk(root, [".css"])) {
  const text = strip(readFileSync(f, "utf8"));
  for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sel = norm(m[1]);
    if (!DISABLED.test(sel.replace(/:not\([^)]*\)/g, ""))) continue;
    const o = /(?:^|;)\s*opacity:\s*(0?\.\d+)/.exec(m[2]);
    if (o) { bump(dis, topDir(f)); disRules.push(`${f}: ${sel} { opacity: ${o[1]} }`); }
  }
}
show("disabled rules with a decimal opacity under apps/ and packages/ (by directory)", dis);
if (process.argv.includes("--list")) console.log(disRules.join("\n"));

// 3. :active rules that scale (any scale, token or literal) under apps/ and packages/, and the literal ones
const lit = new Map();
const tok = new Map();
for (const root of ["apps", "packages"]) for (const f of walk(root, [".css"])) {
  for (const m of strip(readFileSync(f, "utf8")).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!norm(m[1]).includes(":active")) continue;
    for (const s of m[2].matchAll(/scale\(\s*([^)]*)\)/g)) bump(/^\.\d+|^0\.\d+/.test(s[1].trim()) ? lit : tok, topDir(f));
  }
}
show("scale(<number>) in an :active rule under apps/ and packages/ (by directory)", lit);
show("scale(var(...)) in an :active rule under apps/ and packages/ (by directory)", tok);
