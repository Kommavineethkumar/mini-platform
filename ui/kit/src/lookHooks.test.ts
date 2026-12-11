// K2 and K3 of docs/superpowers/plans/2026-12-11-theme-format-2.md: every hooked row of the slot table (spec 2.1) is declared as exactly
// `var(--c-NAME, <today's literal>)` by the named selector, the kit reads no variable outside the table, and the one rule K2 adds
// (the dark thumb under forced colours) restores the literal.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { LOOK_VARIABLES } from "./testing/lookHooks";

const SRC = dirname(fileURLToPath(import.meta.url));

type Rule = { file: string; media: string | null; selector: string; decls: Map<string, string> };

/** The index of the `)` or `}` closing the bracket opened just before `from`, quotes skipped. */
function closeAt(s: string, from: number, open: string, close: string): number {
  let depth = 1;
  let quote = "";
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === open) depth++;
    else if (c === close && --depth === 0) return i;
  }
  return -1;
}

/** Declarations of a rule body, split at the semicolons outside brackets; the last declaration of a property wins. */
function declarations(body: string): Map<string, string> {
  const out = new Map<string, string>();
  let depth = 0;
  let last = 0;
  const flush = (end: number) => {
    const d = body.slice(last, end).trim();
    const colon = d.indexOf(":");
    if (colon > 0) out.set(d.slice(0, colon).trim(), d.slice(colon + 1).trim());
  };
  for (let i = 0; i < body.length; i++) {
    if (body[i] === "(") depth++;
    else if (body[i] === ")") depth--;
    else if (body[i] === ";" && depth === 0) {
      flush(i);
      last = i + 1;
    }
  }
  flush(body.length);
  return out;
}

function rulesIn(css: string, file: string, media: string | null, out: Rule[]): void {
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf("{", i);
    if (open < 0) break;
    const head = css.slice(i, open).trim();
    const end = closeAt(css, open + 1, "{", "}");
    if (end < 0) break;
    const body = css.slice(open + 1, end);
    if (head.startsWith("@media")) rulesIn(body, file, head, out);
    else if (!head.startsWith("@")) {
      for (const sel of head.split(/,(?![^(]*\))/)) {
        out.push({ file, media, selector: sel.trim().replace(/\s+/g, " "), decls: declarations(body) });
      }
    }
    i = end + 1;
  }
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
const RULES: Rule[] = [];
for (const f of FILES) rulesIn(readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, " "), f, null, RULES);

/** Spaces after commas are layout only: `a, b` and `a,b` are the same value. */
const tight = (v: string) => v.replace(/,\s+/g, ",").replace(/\s+/g, " ").trim();

// [spec 2.1 row, selector, property, variable (without --c-), fallback]
const HOOKS: ReadonlyArray<readonly [number, string, string, string, string]> = [
  [3, ".mini-seg", "background", "seg-c", "var(--fill2)"],
  [4, ".mini-seg", "border-radius", "seg-r", "var(--r-md)"],
  [5, ".mini-seg .thumb", "background", "thumb-c", "var(--raised)"],
  [5, ".dark .mini-seg .thumb", "background", "thumb-c", "#26262b"],
  [5, ".mini-seg [data-fallback]", "background", "thumb-c", "var(--raised)"],
  [6, ".mini-seg .thumb", "border-radius", "thumb-r", "var(--r-sm)"],
  [6, ".mini-seg > button", "border-radius", "thumb-r", "var(--r-sm)"],
  [7, ".mini-seg .thumb", "box-shadow", "thumb-sh", "var(--pill-shadow)"],
  [7, ".mini-seg [data-fallback]", "box-shadow", "thumb-sh", "var(--pill-shadow)"],
  [8, ".mini-lr", "border-radius", "row-r", "var(--r-sm)"],
  [8, ".mini-lr-main", "border-radius", "row-r", "var(--r-sm)"],
  [8, ".row", "border-radius", "row-r", "var(--r-sm)"],
  [9, ".row:hover", "background", "row-hov-c", "var(--hover)"],
  [9, ".mini-lr[data-interactive]:hover", "background", "row-hov-c", "var(--hover)"],
  [10, ".mini-lr[data-selected]", "background", "row-sel-c", "var(--sel)"],
  [10, ".mini-lr[data-selected][data-interactive]:hover", "background", "row-sel-c", "var(--sel-strong)"],
  [10, '[data-material="liquid"] .mini-lr[data-selected]', "background", "row-sel-c", "var(--sel-strong)"],
  [10, '[data-material="liquid"] .mini-lr[data-selected][data-interactive]:hover', "background", "row-sel-c", "var(--sel-strong-line)"],
  [14, ".mini-tile", "background", "tile-c", "var(--raised)"],
  [15, ".mini-tile", "border-radius", "tile-r", "8px"],
  [16, ".mini-tile", "box-shadow", "tile-sh", "var(--pill-shadow)"],
  [17, '.mini-tile[data-tone="accent"]', "background", "tilea-c", "var(--fill2)"],
  [18, '.mini-tile[data-tone="accent"]', "box-shadow", "tilea-sh", "none"],
  [19, ".mini-badge:not([data-kind])", "background", "badge-c", "var(--fill2)"],
  [20, ".mini-badge", "border-radius", "badge-r", "var(--r-sm)"],
  [21, ".chip", "background", "chip-c", "var(--fill2)"],
  [21, ".chip.mini-chip", "background", "chip-c", "var(--fill2)"],
  [22, ".chip", "border-radius", "chip-r", "var(--r-sm)"],
  [22, ".chip.mini-chip", "border-radius", "chip-r", "var(--r-sm)"],
  [25, ".btn", "background", "btn-c", "var(--pill)"],
  [26, ".btn", "border-radius", "btn-r", "7px"],
  [26, ".btn.sm", "border-radius", "btn-r", "var(--r-sm)"],
  [26, ".btn.lg", "border-radius", "btn-r", "var(--r-md)"],
  [27, ".btn", "box-shadow", "btn-sh", "var(--pill-shadow)"],
  [28, ".btn:hover:not(:disabled)", "box-shadow", "btn-hov-sh", "var(--hover-shadow)"],
  [31, ".inp", "border-radius", "field-r", "var(--r-md)"],
  [32, ".inp", "box-shadow", "field-sh", "0 0 0 .5px var(--hair3), inset 0 1px 1px rgba(0,0,0,.03)"],
  [32, ".dark .inp", "box-shadow", "field-sh", "0 0 0 1px var(--hair2), inset 0 1px 0 rgba(0,0,0,.25)"],
  [33, '.inp:hover:not(:disabled):not(:focus):not([aria-invalid="true"])', "box-shadow", "field-hov-sh", "0 0 0 1px var(--hair3)"],
  [35, ".card", "background", "card-c", "var(--raised)"],
  [36, ".card", "border-radius", "card-r", "var(--r-xl)"],
  [37, ".card", "box-shadow", "card-sh", "var(--card-shadow)"],
  [38, ".mini-group", "background", "group-c", "var(--fill)"],
  [39, ".mini-group", "border-radius", "group-r", "var(--r-xl)"],
  [40, ".mini-group", "box-shadow", "group-sh", "none"],
  [41, ".cap", "font-weight", "label-wt", "600"],
  [41, ".sec", "font-weight", "label-wt", "600"],
  [41, ".tbl th", "font-weight", "label-wt", "600"],
  [43, ".mini-menu", "background", "pop-c", "var(--menu-bg)"],
  [43, ".collab-pop", "background", "pop-c", "var(--menu-bg)"],
  [43, ".mk-metric-pop", "background", "pop-c", "var(--pop)"],
  [44, ".mini-menu", "border-radius", "pop-r", "var(--r-md)"],
  [44, ".collab-pop", "border-radius", "pop-r", "var(--r-md)"],
  [44, ".mk-metric-pop", "border-radius", "pop-r", "var(--r-xl)"],
  [45, ".mk-metric-pop", "box-shadow", "pop-sh", "var(--pop-shadow)"],
  [45, ".mini-dialog", "box-shadow", "pop-sh", "var(--pop-shadow)"],
  [45, ".mini-sheet", "box-shadow", "pop-sh", "var(--pop-shadow)"],
  [46, ".mini-dialog", "border-radius", "dlg-r", "var(--r-2xl)"],
  [46, ".mini-sheet", "border-radius", "dlg-r", "var(--r-xl)"],
];

describe("the hooked rows of spec 2.1", () => {
  for (const [row, selector, prop, name, fallback] of HOOKS) {
    it(`row ${row}: ${selector} { ${prop} } is var(--c-${name}, ${fallback})`, () => {
      const rules = RULES.filter((r) => r.media === null && r.selector === selector && r.decls.has(prop));
      expect(rules.length, `no top-level rule ${selector} declares ${prop}`).toBeGreaterThan(0);
      const want = tight(`var(--c-${name}, ${fallback})`);
      for (const r of rules) expect(tight(r.decls.get(prop) ?? ""), `${selector} in ${r.file}`).toBe(want);
    });
  }

  it("row 45: a menu and a collab popover keep the material rim and hook only the elevation after it", () => {
    for (const selector of [".mini-menu", ".collab-pop"]) {
      const rules = RULES.filter((r) => r.media === null && r.selector === selector && r.decls.has("box-shadow"));
      expect(rules.length, `no top-level rule ${selector} declares box-shadow`).toBeGreaterThan(0);
      for (const r of rules) expect(tight(r.decls.get("box-shadow") ?? ""), `${selector} in ${r.file}`).toBe("var(--mat-rim),var(--c-pop-sh,var(--menu-shadow))");
    }
  });

  it("hooks the toolbar surface, the toast and the tooltip on none of the popover variables (their material or size is their own)", () => {
    for (const r of RULES) {
      if (/^\.mini-toolbar\[data-surface\]|^\.mini-toast\b|^\.mini-tip|tooltip/.test(r.selector)) expect([...r.decls.values()].join(";"), r.selector).not.toMatch(/--c-(pop|dlg)-/);
    }
  });

  it("hooks the .inp rule only, not textarea.inp (the gated clamp of K4 is the one exception)", () => {
    for (const r of RULES) {
      if (/textarea\.inp/.test(r.selector) && !r.selector.startsWith(":root[data-look]")) expect([...r.decls.values()].join(";"), r.selector).not.toContain("--c-");
    }
  });

  it("keeps the primary, ghost and danger buttons and the chip tones and pressed rules free of hooks", () => {
    const keep = /^\.btn\.(primary|ghost|danger)\b|^\.chip\.mini-chip(\[data-tone=|:is\(|\[aria-pressed|\[data-pressed)/;
    for (const r of RULES) {
      if (keep.test(r.selector)) expect([...r.decls.values()].join(";"), r.selector).not.toContain("--c-");
    }
  });
});

describe("every --c-* the kit reads", () => {
  it("is in LOOK_VARIABLES", () => {
    const read = new Set<string>();
    for (const f of FILES) for (const m of readFileSync(f, "utf8").matchAll(/var\(--c-([a-z0-9-]+)/g)) read.add(m[1]);
    expect(read.size).toBeGreaterThan(0);
    expect([...read].filter((n) => !LOOK_VARIABLES.includes(n)).sort()).toEqual([]);
  });

  it("is never read by a focus rule (A7)", () => {
    for (const r of RULES) {
      // `:not(:focus)` only excludes the focused state (the field hover row); it does not style it.
      if (/:focus/.test(r.selector.replace(/:not\(:focus[a-z-]*\)/g, ""))) {
        expect([...r.decls.values()].join(";"), r.selector).not.toContain("--c-");
      }
    }
  });
});

describe("the dark segmented thumb", () => {
  it("reads --c-thumb-c with #26262b as its fallback", () => {
    const r = RULES.find((x) => x.media === null && x.selector === ".dark .mini-seg .thumb");
    expect(r?.decls.get("background")).toBe("var(--c-thumb-c, #26262b)");
  });

  it("is restored to #26262b under forced colours by a rule with no --c-", () => {
    const rules = RULES.filter((x) => x.media === "@media (forced-colors: active)" && x.selector === ".dark .mini-seg .thumb");
    expect(rules.length).toBe(1);
    expect(rules[0].decls.get("background")).toBe("#26262b");
    expect([...rules[0].decls.values()].join(";")).not.toContain("--c-");
  });
});
