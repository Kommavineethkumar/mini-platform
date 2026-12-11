// The zero-change harness for theme format 2 (docs/superpowers/plans/2026-12-11-theme-format-2.md, P0; spec § 9.1 Z1).
// The kit's CSS, with every `var(--c-NAME, FALLBACK)` hook reduced to its fallback and every gated look block removed, must equal
// the CSS recorded in lookGolden.json (taken from the tree before the first hook), plus a closed list of added rules.
// `UPDATE_LOOK_GOLDEN=1 pnpm --filter @mini/kit exec vitest run src/lookZero.test.ts` rewrites the golden; without it the test only compares.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const GOLDEN = join(here, "lookGolden.json");

/**
 * The exact normalised, reduced text of every UNGATED rule the look work is allowed to add after the golden: the inline-to-class
 * rules of K1, K1's group forced-colours block, the dark forced-colours thumb rule of K2. An entry is the rule as
 * `reduce(normalise(css))` renders it (with its media wrapper, and with each hook already replaced by its fallback), so no entry
 * contains `var(--c-`, and a rule has the same entry whether or not it carries its hooks.
 */
const ADDED_RULES: readonly string[] = [
  // K1: the checkbox, badge, tile, segmented fallback and group rules that replaced inline styles or are new.
  ".mini-check > .box{border-radius: var(--r-xs);box-shadow: inset 0 0 0 1.5px var(--hair3);transition: background-color var(--dur-fast) var(--ease), box-shadow var(--dur-fast) var(--ease);}",
  ".mini-check > .box[data-checked]{background: var(--accent);color: var(--on-accent);box-shadow: none;}",
  ".mini-badge{border-radius: var(--r-sm);}",
  ".mini-badge:not([data-kind]){background: var(--fill2);color: var(--muted);}",
  ".mini-tile{display: inline-flex;align-items: center;justify-content: center;color: var(--ink);background: var(--raised);border-radius: 8px;box-shadow: var(--pill-shadow);}",
  '.mini-tile[data-tone="accent"]{color: var(--accent-text);background: var(--fill2);box-shadow: none;}',
  ".mini-seg [data-fallback]{background: var(--raised);box-shadow: var(--pill-shadow);}",
  ".mini-group{background: var(--fill);border-radius: var(--r-xl);box-shadow: none;}",
  "@media (forced-colors: active){.mini-group{border: 1px solid ButtonText;}}",
];

/** Comments out, whitespace collapsed to one space, and none left around braces and semicolons. */
function normalise(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\s+/g, " ").replace(/\s*([{};])\s*/g, "$1").trim();
}

/** The index of the `)` or `}` that closes the bracket opened just before `from`, skipping quoted strings; -1 when it never closes. */
function closeAt(s: string, from: number, open: string, close: string): number {
  let depth = 1;
  let quote = "";
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (quote) { if (c === "\\") i++; else if (c === quote) quote = ""; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === open) depth++;
    else if (c === close && --depth === 0) return i;
  }
  return -1;
}

/** Replace each `var(--c-NAME, FALLBACK)` with FALLBACK (balanced parentheses; the fallback may hold commas and `var(...)`). */
function stripHooks(css: string): string {
  const head = /var\(--c-[a-z0-9-]+\s*,\s*/g;
  let out = "";
  let last = 0;
  for (let m = head.exec(css); m; m = head.exec(css)) {
    const bodyStart = m.index + m[0].length;
    const end = closeAt(css, bodyStart, "(", ")");
    if (end < 0) break;
    out += css.slice(last, m.index) + stripHooks(css.slice(bodyStart, end).trim());
    last = end + 1;
    head.lastIndex = last;
  }
  return out + css.slice(last);
}

const GATE = /@media not \(\(forced-colors:\s*active\)\s*or\s*\(prefers-contrast:\s*more\)\)\s*\{/g;

/** Delete each gated `@media not ((forced-colors: active) or (prefers-contrast: more)){...}` block that holds `data-look`. */
function dropGated(css: string): string {
  let out = "";
  let last = 0;
  for (let m = GATE.exec(css); m; m = GATE.exec(css)) {
    const end = closeAt(css, m.index + m[0].length, "{", "}");
    if (end < 0) break;
    if (css.slice(m.index, end).includes("data-look")) {
      out += css.slice(last, m.index);
      last = end + 1;
    }
    GATE.lastIndex = end + 1;
  }
  return out + css.slice(last);
}

/** The top-level statements and blocks of normalised CSS. */
function splitTop(css: string): string[] {
  const items: string[] = [];
  let start = 0;
  let depth = 0;
  let paren = 0;
  let quote = "";
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (quote) { if (c === "\\") i++; else if (c === quote) quote = ""; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === "(") paren++;
    else if (c === ")") paren = Math.max(0, paren - 1);
    else if (paren > 0) continue;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) { items.push(css.slice(start, i + 1)); start = i + 1; }
    else if (c === ";" && depth === 0) { items.push(css.slice(start, i + 1)); start = i + 1; }
  }
  const rest = css.slice(start).trim();
  if (rest) items.push(rest);
  return items.map((s) => s.trim()).filter(Boolean);
}

const CONTAINER = /^@(?:media|supports|layer|container|scope|starting-style|(?:-webkit-)?keyframes)\b/;

/** One entry per rule; a rule inside an at-rule block carries its wrapper, as in `@media (x){a{b:c}}`. */
function rulesOf(css: string, wrap: (rule: string) => string = (r) => r): string[] {
  const out: string[] = [];
  for (const item of splitTop(css)) {
    const open = item.indexOf("{");
    const prelude = open < 0 ? "" : item.slice(0, open).trim();
    if (open >= 0 && CONTAINER.test(prelude) && item.endsWith("}")) out.push(...rulesOf(item.slice(open + 1, -1), (r) => wrap(`${prelude}{${r}}`)));
    else out.push(wrap(item));
  }
  return out;
}

/** What the golden holds: the normalised CSS with its gated look blocks removed and each hook read as its fallback, as one entry per rule. */
function reduce(normalised: string): string[] {
  return rulesOf(stripHooks(dropGated(normalised)));
}

/** Every `*.css` under `ui/kit/src`, by path relative to it, in sorted order. */
function cssFiles(dir = here): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...cssFiles(p));
    else if (e.name.endsWith(".css")) out.push(relative(here, p).split("\\").join("/"));
  }
  return out.sort();
}

function reducedKit(): Record<string, string[]> {
  return Object.fromEntries(cssFiles().map((f) => [f, reduce(normalise(readFileSync(join(here, f), "utf8")))]));
}

/** a minus b as multisets: what `a` has more of. */
function surplus(a: readonly string[], b: readonly string[]): string[] {
  const left = new Map<string, number>();
  for (const x of b) left.set(x, (left.get(x) ?? 0) + 1);
  const out: string[] = [];
  for (const x of a) {
    const n = left.get(x) ?? 0;
    if (n > 0) left.set(x, n - 1);
    else out.push(x);
  }
  return out;
}

describe("reduce (the test's own reduction)", () => {
  it("replaces a hook whose fallback holds another var(), and leaves other variables alone", () => {
    const css = normalise(".a { color: var(--c-ink, var(--ink, var(--c-x, #123))); border: 1px solid var(--hair); }");
        expect(reduce(css)).toEqual([".a{color: var(--ink, #123);border: 1px solid var(--hair);}"]);
  });

  it("keeps a fallback whole when it has commas", () => {
    const css = normalise(".b { box-shadow: var(--c-btn-shadow, 0 0 0 .5px var(--hair3), inset 0 1px 1px rgba(0,0,0,.03)); }");
    expect(reduce(css)).toEqual([".b{box-shadow: 0 0 0 .5px var(--hair3), inset 0 1px 1px rgba(0,0,0,.03);}"]);
  });

  it("deletes a gated look block, keeps an ungated media block with its wrapper, and splits rules", () => {
    const css = normalise(`
      .c { color: red; }
      @media not ((forced-colors: active) or (prefers-contrast: more)) {
        :root[data-look~="x"]:not([data-contrast="more"]) .c { color: var(--c-y, blue); }
      }
      @media (forced-colors: active) { .c { border: 1px solid CanvasText; } .d { outline: 0; } }
      @media not ((forced-colors: active) or (prefers-contrast: more)) { .e { color: green; } }
    `);
    expect(reduce(css)).toEqual([
      ".c{color: red;}",
      "@media (forced-colors: active){.c{border: 1px solid CanvasText;}}",
      "@media (forced-colors: active){.d{outline: 0;}}",
      "@media not ((forced-colors: active) or (prefers-contrast: more)){.e{color: green;}}",
    ]);
  });
});

describe("the kit's CSS with every hook reduced to its fallback", () => {
  it("lists no hook in an ADDED_RULES entry", () => {
    for (const r of ADDED_RULES) expect(r, r).not.toContain("var(--c-");
  });

  it("is the golden plus exactly the rules ADDED_RULES lists", () => {
    const now = reducedKit();
    if (process.env.UPDATE_LOOK_GOLDEN) writeFileSync(GOLDEN, `${JSON.stringify(now, null, 1)}\n`);
    const golden = JSON.parse(readFileSync(GOLDEN, "utf8")) as Record<string, string[]>;
    expect(Object.keys(now)).toEqual(Object.keys(golden).sort());
    const extra: string[] = [];
    const missing: string[] = [];
    for (const f of Object.keys(now)) {
      extra.push(...surplus(now[f] ?? [], golden[f] ?? []));
      missing.push(...surplus(golden[f] ?? [], now[f] ?? []).map((r) => `${f}: ${r}`));
    }
    expect(missing, "rules the golden has and the CSS no longer has").toEqual([]);
    expect(surplus(extra, ADDED_RULES), "rules in the CSS that are in neither the golden nor ADDED_RULES").toEqual([]);
    expect(surplus(ADDED_RULES, extra), "ADDED_RULES entries that are not in the CSS").toEqual([]);
  });
});
