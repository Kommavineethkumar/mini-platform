// K3 of docs/superpowers/plans/2026-12-11-theme-format-2.md (A4, A12): every rule that reads `data-look` sits inside the gated media
// block and carries the contrast guard; the look adds no ungated forced-colours rule beyond the two the plan allows; nothing the
// look adds moves; and the list row's three additive rules (spec 2.1 rows 11 to 13) exist as written, before the forced-colours block.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { closeAt, stripHooks } from "./testing/lookHooks";

const SRC = dirname(fileURLToPath(import.meta.url));
const GATE = "@media not ((forced-colors: active) or (prefers-contrast: more))";
const FORCED = "@media (forced-colors: active)";
const GUARD = ':not([data-contrast="more"])';

type Rule = { file: string; media: string | null; head: string; body: string };

const squash = (s: string) => s.replace(/\s+/g, " ").trim();
/** The normal form of lookZero.test.ts: comments out, whitespace collapsed, none left around braces and semicolons. */
const normalise = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\s+/g, " ").replace(/\s*([{};])\s*/g, "$1").trim();
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, " ");

/** Every style rule of a stylesheet with the head of the `@media` block it sits in (null at the top level); one entry per rule, selector list whole. */
function parseRules(css: string, file: string, media: string | null = null, out: Rule[] = []): Rule[] {
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf("{", i);
    if (open < 0) break;
    const head = squash(css.slice(i, open));
    const end = closeAt(css, open + 1, "{", "}");
    if (end < 0) break;
    const body = css.slice(open + 1, end);
    if (head.startsWith("@media")) parseRules(body, file, head, out);
    else if (!head.startsWith("@")) out.push({ file, media, head, body });
    i = end + 1;
  }
  return out;
}

function cssFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) out.push(...cssFiles(join(dir, e.name)));
    else if (e.name.endsWith(".css")) out.push(join(dir, e.name));
  }
  return out.sort();
}

const FILES = cssFiles(SRC);
const TEXT = new Map(FILES.map((f) => [f, stripComments(readFileSync(f, "utf8"))] as const));
const RULES = FILES.flatMap((f) => parseRules(TEXT.get(f) ?? "", f));

// Every rule the golden holds, flattened: a forced-colours rule not in it was added after the zero-change baseline.
const GOLDEN = new Set(Object.values(JSON.parse(readFileSync(join(SRC, "lookGolden.json"), "utf8")) as Record<string, string[]>).flat());

/** The ungated forced-colours rules of `rules` that the golden does not hold (as the text of lookZero.test.ts writes them). */
function addedForced(rules: readonly Rule[]): string[] {
  return rules
    .filter((r) => r.media === FORCED)
    .map((r) => `${FORCED}{${stripHooks(normalise(`${r.head}{${r.body}}`))}}`)
    .filter((text) => !GOLDEN.has(text));
}

const ALLOWED_FORCED = [
  `${FORCED}{.mini-group{border: 1px solid ButtonText;}}`,
  `${FORCED}{.dark .mini-seg .thumb{background: #26262b;}}`,
];

describe("rules that read data-look", () => {
  const reading = RULES.filter((r) => r.head.includes("data-look"));

  it("exist in the kit", () => {
    expect(reading.length).toBeGreaterThanOrEqual(4);
  });

  it("sit inside the gated media block and carry :not([data-contrast=\"more\"]) (A4)", () => {
    for (const r of reading) {
      expect(r.media, `${r.head} in ${relative(SRC, r.file)}`).toBe(GATE);
      expect(r.head, relative(SRC, r.file)).toContain(GUARD);
    }
  });

  it("are the only rules inside a gated block", () => {
    for (const r of RULES.filter((x) => x.media === GATE)) expect(r.head, relative(SRC, r.file)).toContain("data-look");
  });

  it("add no transition, animation or keyframes (A12)", () => {
    for (const [f, css] of TEXT) {
      const open = /@media not \(\(forced-colors:\s*active\)\s*or\s*\(prefers-contrast:\s*more\)\)\s*\{/g;
      for (let m = open.exec(css); m; m = open.exec(css)) {
        const end = closeAt(css, m.index + m[0].length, "{", "}");
        const block = css.slice(m.index, end);
        expect(block, relative(SRC, f)).not.toMatch(/transition|animation|@keyframes/);
      }
    }
  });
});

describe("ungated forced-colours rules added by the look", () => {
  it("are exactly the group border and the dark thumb", () => {
    expect(addedForced(RULES).sort()).toEqual([...ALLOWED_FORCED].sort());
  });

  it("flag a third rule", () => {
    const extra = parseRules(`${FORCED} { .mini-lr { color: red; } }`, "x.css");
    expect(addedForced([...RULES, ...extra]).sort()).toEqual([...ALLOWED_FORCED, `${FORCED}{.mini-lr{color: red;}}`].sort());
  });

  it("do not read a hook or data-look", () => {
    for (const r of RULES.filter((x) => x.media === FORCED && addedForced([x]).length)) {
      expect(r.body + r.head).not.toMatch(/--c-|data-look/);
    }
  });
});

describe("the list row's additive rules (spec 2.1 rows 11 to 13)", () => {
  const file = join(SRC, "parts/listRow.css");
  const rows = RULES.filter((r) => r.file === file && r.media === GATE);
  const prefix = (mark: string) => `:root[data-look~="${mark}"]${GUARD}`;
  const decls = (r: Rule | undefined) => squash(r?.body ?? "").replace(/;$/, "");

  it("has the ink rule with the danger exclusion", () => {
    const r = rows.find((x) => x.head.startsWith(prefix("row-sel-ink")) && x.body.includes("--c-row-sel-ink-c"));
    expect(r?.head).toBe(`${prefix("row-sel-ink")} .mini-lr[data-selected]:not([data-danger]) :is(.mini-lr-lead, .mini-lr-sub, .mini-lr-meta, .mini-lr-trail)`);
    expect(decls(r)).toBe("color: var(--c-row-sel-ink-c)");
  });

  it("has the selected title weight rule in the same block", () => {
    const r = rows.find((x) => x.head.endsWith(".mini-lr-title"));
    expect(r?.head).toBe(`${prefix("row-sel-ink")} .mini-lr[data-selected] .mini-lr-title`);
    expect(decls(r)).toBe("font-weight: 550");
  });

  it("has the tile rule", () => {
    const r = rows.find((x) => x.head.startsWith(prefix("row-sel-tile")));
    expect(r?.head).toBe(`${prefix("row-sel-tile")} .mini-lr[data-selected] .mini-tile`);
    expect(decls(r)).toBe("background: var(--c-row-sel-tile-c)");
  });

  it("has the neutral badge rule", () => {
    const r = rows.find((x) => x.head.startsWith(prefix("row-sel-badge")));
    expect(r?.head).toBe(`${prefix("row-sel-badge")} .mini-lr[data-selected] .mini-badge:not([data-kind])`);
    expect(decls(r)).toBe("background: var(--c-row-sel-badge-c)");
  });

  it("has exactly those four rules, and the gated block precedes the forced-colours block", () => {
    expect(rows.length).toBe(4);
    const css = TEXT.get(file) ?? "";
    const gated = css.search(/@media not \(\(forced-colors/);
    const forced = css.indexOf(FORCED);
    expect(gated).toBeGreaterThan(-1);
    expect(forced).toBeGreaterThan(gated);
  });
});
