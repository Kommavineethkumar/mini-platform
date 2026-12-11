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

// The leading `:root` compound of a selector: `:root` (optionally `html:root`) followed by attribute selectors and `:not(...)`s,
// then a descendant combinator and the rest. `[data-motion="reduced"]` and `:not([data-motion="full"])` are the two motion
// markers; every other token ("[data-frame=\"dial\"]", "[data-pack-working]", ...) is a scope.
const ROOT = /^(?:html)?:root((?:\[[^\]]*\]|:not\(\[[^\]]*\]\))*)\s+(\S[\s\S]*)$/;
const TOKEN = /\[[^\]]*\]|:not\(\[[^\]]*\]\)/g;
const norm = (s: string) => s.replace(/\s+/g, " ").replace(/'/g, '"').trim();
const MOTION_OWN = '[data-motion="reduced"]';
const MOTION_SYSTEM = ':not([data-motion="full"])';
interface Split { scopes: string[]; motion: string[]; rest: string }
function split(sel: string): Split {
  const m = ROOT.exec(norm(sel));
  if (!m) return { scopes: [], motion: [], rest: norm(sel) };
  const tokens = present(m[1]).match(TOKEN) ?? [];
  const isMotion = (t: string) => t.includes("data-motion");
  return { scopes: tokens.filter((t) => !isMotion(t)), motion: tokens.filter(isMotion), rest: norm(present(m[2])) };
}

/**
 * "<f>: <sel>" for every moving selector without a reduced entry in the given form ("own" = Mini's Reduced, "system" = the OS
 * setting), sorted.
 *
 * Matching rule. A moving selector is covered when EVERY one of its `:is()` expansions is covered. Both sides are split into
 * comma-listed selectors and `:is()` expansions, and each into (scopes, rest): a leading `:root`/`html:root` compound gives its
 * attribute selectors other than the motion one as `scopes`, and what follows the compound as `rest` (no `:root` compound: no
 * scopes, rest = the whole selector). A reduced selector is a reduced form for the given form only if its compound carries exactly
 * the form's motion marker (`[data-motion="reduced"]` for own, `:not([data-motion="full"])` for system), in any position among
 * the attributes, and its rule sets `transition`. A reduced selector covers a moving one when the rests are equal and every
 * scope of the reduced selector is also a scope of the moving one. So a frame-scoped reduced form covers moving rules under that
 * frame only (a rule with more scopes than the reduced form is still covered); it never excuses an unscoped rule, nor another
 * frame's. An unscoped reduced form covers a scoped moving rule with the same rest. The old exact match (the reduced remainder
 * equals the whole moving selector) is kept too.
 */
export function missingReduced(files: CssFile[], form: "own" | "system"): string[] {
  const prefix = form === "own" ? FORM_A : FORM_B;
  const marker = form === "own" ? MOTION_OWN : MOTION_SYSTEM;
  const reduced = rulesOf(files).filter((r) => r.sel.includes("data-motion") && /transition/.test(r.body));
  const exact = new Set<string>();
  const forms: Split[] = [];
  for (const r of reduced) for (const s of commas(r.sel)) {
    if (s.startsWith(prefix)) for (const e of expand(s.slice(prefix.length))) exact.add(e);
    for (const e of expand(s)) {
      const sp = split(e);
      if (sp.motion.length === 1 && sp.motion[0] === marker) forms.push(sp);
    }
  }
  const covered = (alt: string) => {
    if (exact.has(alt)) return true;
    const m = split(alt);
    return forms.some((r) => r.rest === m.rest && r.scopes.every((t) => m.scopes.includes(t)));
  };
  return movingSelectors(files).filter((m) => !(exact.has(m.sel) || expand(m.sel).every(covered))).map((m) => `${m.f}: ${m.sel}`).sort();
}
