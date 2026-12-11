// Test support for the reduced-motion guards (kit and shell). Not exported from the kit's index.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

export interface CssFile { f: string; text: string }

/** Narrows a lookup the test has already established; throws rather than letting `null` flow on. */
const present = <T,>(value: T): NonNullable<T> => {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value as NonNullable<T>;
};

const MOVES = new Set(["transform", "translate", "scale", "rotate", "left", "right", "top", "bottom", "inset", "width", "height", "max-height", "max-width", "all"]);
const FORM_A = ':root[data-motion="reduced"] ';
const FORM_B = ':root:not([data-motion="full"]) ';

/** Every `*.css` under `root`, recursive, skipping node_modules; `f` is relative to `root`, comments stripped. */
export function readCssTree(root: string): CssFile[] {
  const out: CssFile[] = [];
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === "node_modules") continue;
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".css")) out.push({ f: relative(root, p), text: readFileSync(p, "utf8").replace(/\/\*[\s\S]*?\*\//g, "") });
    }
  };
  walk(root);
  return out.sort((a, b) => (a.f < b.f ? -1 : a.f > b.f ? 1 : 0));
}

const commas = (s: string) => s.split(/,(?![^()]*\))/).map((x) => x.trim()).filter(Boolean);
/** `:is(a, b)` lists inside a selector expanded into plain selectors. */
function expand(sel: string): string[] {
  const m = /:is\(([^()]*)\)/.exec(sel);
  if (!m) return [sel.trim()];
  return commas(present(m[1])).flatMap((p) => expand(sel.replace(m[0], p)));
}
const rulesOf = (files: CssFile[]) => files.flatMap(({ f, text }) => [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ f, sel: present(m[1]).trim(), body: present(m[2]) })));

/** Selectors (with their file) whose transition moves something. */
export function movingSelectors(files: CssFile[]): { f: string; sel: string }[] {
  return rulesOf(files).filter((r) => !r.sel.includes("data-motion") && !r.sel.startsWith("@")).flatMap((r) =>
    [...r.body.matchAll(/(?<![-\w])transition(?:-property)?\s*:\s*([^;]+)/g)].flatMap((d) => {
      const props = present(d[1]).split(/,(?![^()]*\))/).map((x) => present(x.trim().split(/\s+/)[0]));
      return props.some((p) => MOVES.has(p)) ? commas(r.sel).map((s) => ({ f: r.f, sel: s })) : [];
    }));
}

/** "<f>: <sel>" for every moving selector without a reduced entry in the given form ("own" = Mini's Reduced, "system" = the OS setting), sorted. */
export function missingReduced(files: CssFile[], form: "own" | "system"): string[] {
  const prefix = form === "own" ? FORM_A : FORM_B;
  const have = new Set(rulesOf(files).filter((r) => r.sel.includes(prefix.trim()) && /transition/.test(r.body)).flatMap((r) => commas(r.sel).flatMap((s) => s.startsWith(prefix) ? expand(s.slice(prefix.length)) : [])));
  return movingSelectors(files).filter((m) => !(have.has(m.sel) || expand(m.sel).some((e) => have.has(e)))).map((m) => `${m.f}: ${m.sel}`).sort();
}
