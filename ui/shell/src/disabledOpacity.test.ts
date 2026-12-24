import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readCssTree } from "../../kit/src/kitMotion.scan";

// One disabled opacity: a disabled control is dimmed by `--op-disabled` (tokens.css) and by nothing else. Scans the kit and the
// shell, CSS rules and inline `opacity` expressions in .tsx files, comments stripped.
const here = dirname(fileURLToPath(import.meta.url));
const kit = join(here, "../../kit/src");
const css = [...readCssTree(kit).map((c) => ({ ...c, f: `kit/${c.f}` })), ...readCssTree(here).map((c) => ({ ...c, f: `shell/${c.f}` }))];

// A frame pack owns its own feel and this project does not change the other packs; their disabled opacities are a follow-up.
const PACK_DIR = "shell/frame/frames/";
// `file: selector` of a rule that dims something that is not a control (a placeholder, a preview, a drag ghost), each with what it is.
const KEEPS: string[] = [];

const norm = (s: string) => s.replace(/\s+/g, " ").trim();
/** A selector with its `:not(...)` groups removed: `:not(:disabled)` names the enabled state, not a disabled control. */
function withoutNot(sel: string): string {
  let out = sel;
  for (;;) {
    const at = out.indexOf(":not(");
    if (at < 0) return out;
    let depth = 0;
    let end = at + 4;
    for (; end < out.length; end++) {
      if (out[end] === "(") depth++;
      else if (out[end] === ")" && --depth === 0) break;
    }
    out = out.slice(0, at) + out.slice(end + 1);
  }
}
// The disabled forms a control has: the property, the attributes, and the classes (`.mini-check.disabled`, `.mk-effort.is-disabled`),
// plus two classes that stand for it: `.is-unavailable` (a model the selector cannot use, tactile.tsx) and `.ed-num.off` (a number field
// the inspector turns off, Inspector.tsx).
const DISABLED = /:disabled|\[disabled|\[aria-disabled|\[data-disabled|\.disabled(?![\w-])|\.is-disabled(?![\w-])|\.is-unavailable(?![\w-])|\.ed-num\.off(?![\w-])/;
// `1` and `initial` take a dimming away (forced colours, a "this is the current one" state); they do not dim. Accepted only on these
// rules (`file: selector`): the selected theme's "in use" button is a disabled button that is not dimmed; a list row in forced
// colours takes the system's own grey instead; the model chip inside a disabled effort control is dimmed once by its parent.
const UNDIM = new Set(["1", "initial", "unset", "revert"]);
const UNDIM_RULES = [
  "shell/pages/themes/themes.css: .th-use:disabled",
  'kit/parts/listRow.css: .mini-lr:disabled, .mini-lr[aria-disabled="true"], .mini-lr-main:disabled, .mini-lr-main[aria-disabled="true"]',
  "kit/tactile.css: .mk-effort.is-disabled .mk-effort-model.is-unavailable",
];
// Rows that must exist: the control and its rule that declares `opacity: var(--op-disabled)` (one of the rule's selectors).
const REQUIRED = [".btn:disabled", ".ib.mini-ib:disabled", ".mini-switch:disabled", ".inp:disabled", ".mini-check.disabled"];
/** The required selectors no rule declares `opacity: var(--op-disabled)` for. */
function missingRows(records: { f: string; text: string }[]): string[] {
  const have = new Set<string>();
  for (const { text } of records)
    for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g))
      if (/(^|;)\s*opacity:\s*var\(--op-disabled\)\s*(;|$)/.test(m[2] ?? "")) for (const p of norm(m[1] ?? "").split(",")) have.add(p.trim());
  return REQUIRED.filter((r) => !have.has(r));
}

/** `file: selector` for every disabled rule (outside the packs) whose `opacity` is neither the token nor an undim value. */
function cssOffenders(records: { f: string; text: string }[]): string[] {
  const out: string[] = [];
  for (const { f, text } of records) {
    if (f.startsWith(PACK_DIR)) continue;
    for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sel = norm(m[1] ?? "");
      if (!DISABLED.test(withoutNot(sel)) || KEEPS.includes(`${f}: ${sel}`)) continue;
      for (const decl of (m[2] ?? "").split(";")) {
        const [prop, ...rest] = decl.split(":");
        const value = norm(rest.join(":"));
        if (norm(prop ?? "") === "opacity" && value !== "var(--op-disabled)" && !(UNDIM.has(value) && UNDIM_RULES.includes(`${f}: ${sel}`))) out.push(`${f}: ${sel} { opacity: ${value} }`);
      }
    }
  }
  return out.sort();
}

function readTsx(root: string, tag: string): { f: string; text: string }[] {
  const out: { f: string; text: string }[] = [];
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) { if (e.name !== "node_modules") walk(p); }
      else if (e.name.endsWith(".tsx") && !/\.test\./.test(e.name)) out.push({ f: `${tag}/${relative(root, p)}`, text: readFileSync(p, "utf8") });
    }
  };
  walk(root);
  return out;
}
const tsx = [...readTsx(kit, "kit"), ...readTsx(here, "shell")];

// An inline `opacity:` expression that mentions disabled in any case (`disabled ?`, `props.disabled`, `o.disabled`, `isDisabled`,
// `fooDisabled`) must name the token; and a line that sets `disabled` may not give an `opacity:` a decimal
// (`<fieldset disabled={x} style={{ opacity: x ? 1 : .5 }}>`). `1` and `"var(--op-disabled)"` pass.
const EXPR = /opacity\s*:\s*([^,}\n]*)/g;
const DECIMAL = /(?<![\w.])0?\.\d+/;
/** `file:line` for every inline opacity that dims a disabled control by something other than the token. */
function inlineOffenders(records: { f: string; text: string }[]): string[] {
  const out: string[] = [];
  for (const { f, text } of records) {
    if (f.startsWith(PACK_DIR)) continue;
    text.split("\n").forEach((line, i) => {
      const bad = [...line.matchAll(EXPR)].some((m) => {
        const expr = m[1] ?? "";
        return /disabled/i.test(expr) ? !expr.includes("var(--op-disabled)") : /disabled/i.test(line) && DECIMAL.test(expr);
      });
      if (bad) out.push(`${f}:${i + 1}`);
    });
  }
  return out;
}

describe("one disabled opacity", () => {
  it("--op-disabled is .65 on :root: the least that keeps a disabled control's text readable (kit disabledRead.test.ts)", () => {
    const tokens = readFileSync(join(kit, "tokens.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(tokens).toMatch(/:root\s*\{[^}]*--op-disabled:\s*0?\.65\s*;/);
  });

  it("every CSS rule that dims a disabled control declares opacity: var(--op-disabled)", () => {
    expect(cssOffenders(css)).toEqual([]);
  });

  it("no inline opacity in the kit or the shell dims on disabled by a number", () => {
    expect(inlineOffenders(tsx)).toEqual([]);
  });

  it("the scanners report a wrong disabled opacity in any form and pass the token", () => {
    const run = (text: string) => cssOffenders([{ f: "kit/x.css", text }]);
    expect(run(".x:disabled { opacity: .5; }")).toEqual(["kit/x.css: .x:disabled { opacity: .5 }"]);
    expect(run('.x[aria-disabled="true"] { opacity: 0.45; }')).toEqual(['kit/x.css: .x[aria-disabled="true"] { opacity: 0.45 }']);
    expect(run(".x[disabled], .y { color: red; opacity: .7; }")).toEqual(["kit/x.css: .x[disabled], .y { opacity: .7 }"]);
    expect(run(".x.disabled { opacity: .5; }")).toHaveLength(1);
    expect(run(".x.is-disabled { opacity: .5; }")).toHaveLength(1);
    expect(run(".x[data-disabled] { opacity: .5; }")).toHaveLength(1);
    expect(run(".x.is-unavailable { opacity: .55; }")).toHaveLength(1);
    expect(run(".ed-num.off { opacity: .45; }")).toHaveLength(1);
    expect(run("@media (min-width: 1px) { .x:disabled { opacity: .5; } }")).toHaveLength(1);
    expect(run(".x:disabled { opacity: var(--op-disabled); }")).toEqual([]);
    expect(run(".x:not(:disabled):hover { opacity: .8; }")).toEqual([]);
    expect(run(".x:disabled { opacity: initial; }")).toHaveLength(1);
    expect(run(".x:disabled { opacity: 1; }")).toHaveLength(1);
    expect(run(".th-use:disabled { opacity: 1; }")).toHaveLength(1);
    expect(cssOffenders([{ f: "shell/pages/themes/themes.css", text: ".th-use:disabled { opacity: 1; }" }])).toEqual([]);
    expect(run(".x:disabled { color: red; }")).toEqual([]);
    expect(run(".x.disabledish { opacity: .5; }")).toEqual([]);
    expect(cssOffenders([{ f: `${PACK_DIR}p/p.css`, text: ".x:disabled { opacity: .5; }" }])).toEqual([]);

    const inline = (line: string) => inlineOffenders([{ f: "kit/x.tsx", text: line }]);
    expect(inline("<i style={{ opacity: props.disabled ? 0.55 : 1 }} />")).toEqual(["kit/x.tsx:1"]);
    expect(inline("<i style={{ opacity: o.disabled ? 0.55 : 1 }} />")).toEqual(["kit/x.tsx:1"]);
    expect(inline("<i style={{ opacity: isDisabled ? .5 : 1 }} />")).toEqual(["kit/x.tsx:1"]);
    expect(inline("<i style={{ opacity: disabled ? 0.5 : 1 }} />")).toEqual(["kit/x.tsx:1"]);
    expect(inline("<fieldset disabled={!ok} style={{ ...F, opacity: ok ? 1 : 0.5 }}>")).toEqual(["kit/x.tsx:1"]);
    expect(inline('<i style={{ opacity: props.disabled ? "var(--op-disabled)" : 1 }} />')).toEqual([]);
    expect(inline("<i style={{ opacity: 0 }} disabled={d} />")).toEqual([]);
    expect(inline("<i style={{ opacity: grey ? 0.62 : 1 }} />")).toEqual([]);
  });

  it("the rows that dim a disabled control are all there: deleting one fails", () => {
    expect(missingRows(css)).toEqual([]);
    const without = css.map((c) => (c.f === "kit/tokens.css" ? { ...c, text: c.text.replace(/\.btn:disabled\s*\{[^}]*\}/, "") } : c));
    expect(missingRows(without)).toEqual([".btn:disabled"]);
    expect(missingRows([])).toHaveLength(REQUIRED.length);
  });

  it("opacity 1 or initial on a disabled selector is accepted on the three rules named, and nowhere else", () => {
    expect(UNDIM_RULES).toHaveLength(3);
    const undimmed = css.flatMap(({ f, text }) => [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => UNDIM_RULES.includes(`${f}: ${norm(m[1] ?? "")}`) && /opacity:\s*(1|initial)\s*(;|$)/.test(m[2] ?? "")).map((m) => norm(m[1] ?? "")));
    expect(undimmed).toHaveLength(3);
  });

  it("reads the kit, the shell and the packs, and KEEPS holds only what is not a control", () => {
    expect(css.some((c) => c.f === "kit/tokens.css")).toBe(true);
    expect(css.some((c) => c.f === "shell/styles.css")).toBe(true);
    expect(css.some((c) => c.f.startsWith(PACK_DIR))).toBe(true);
    expect(tsx.some((c) => c.f === "kit/components.tsx")).toBe(true);
    expect(tsx.some((c) => c.f === "shell/pages/library/InstallFlow.tsx")).toBe(true);
    expect(KEEPS).toHaveLength(0);
  });
});
