// The top bar at rest is calm (docs/dev/SIMPLE_FIRST.md): an idle island is a dot rather than a pill, the band has a single
// hairline under it, the right-hand cluster is grouped by space rather than lines, it uses two type sizes and one chip shape,
// and its colours come from kit tokens, so light and dark both work.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const STYLES = read("../styles.css");
const VOICE = read("./voice/voice.css");
const ISLAND_CONTROLS = read("./islandControls.css");

interface Rule { selector: string; decls: Map<string, string>; forced: boolean; nested: boolean }
/** Every style rule, inner rules of an at-rule included (`nested`; `forced` when it sits in a forced-colors block). */
function rules(css: string): Rule[] {
  const out: Rule[] = [];
  const walk = (from: number, to: number, forced: boolean, nested: boolean) => {
    for (let i = from; i < to;) {
      const open = css.indexOf("{", i);
      if (open < 0 || open >= to) return;
      let depth = 0, close = open;
      for (; close < to; close++) { if (css[close] === "{") depth++; else if (css[close] === "}" && --depth === 0) break; }
      const prelude = css.slice(i, open).trim().replace(/\s+/g, " ");
      if (prelude.startsWith("@")) { if (!prelude.startsWith("@keyframes")) walk(open + 1, close, forced || /forced-colors/.test(prelude), true); }
      else {
        const decls = new Map<string, string>();
        for (const d of css.slice(open + 1, close).split(";")) { const c = d.indexOf(":"); if (c > 0) decls.set(d.slice(0, c).trim(), d.slice(c + 1).trim()); }
        out.push({ selector: prelude, decls, forced, nested });
      }
      i = close + 1;
    }
  };
  walk(0, css.length, false, false);
  return out;
}
const STYLE_RULES = rules(STYLES);
function decl(selector: string, prop: string): string | undefined {
  const found = STYLE_RULES.filter((r) => !r.nested && r.selector === selector);
  if (!found.length) throw new Error(`styles.css has no top-level rule "${selector}"`);
  return found.map((r) => r.decls.get(prop)).filter((v) => v !== undefined).at(-1);
}

/** A colour written as a literal instead of a token (system colours for forced-colors mode are allowed). */
const LITERAL = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(|\b(?:white|black|red|green|blue|gray|grey|orange|yellow|purple|pink)\b/i;
const TOP_BAR = /\.topband|\.tb-|\.island|\.conn\b|\.isl-|\.voice\b|\.mic-live/;

describe("top bar visual calm", () => {
  it("draws an idle island as a dot, with no pill, fill or shadow", () => {
    const wrap = ".island-wrap:has(> .island[data-idle]):not(:has(> .mic-live))";
    expect(decl(wrap, "background")).toBe("transparent");
    expect(decl(wrap, "box-shadow")).toBe("none");
    expect(decl(".island-wrap:has(> .island[data-idle]) .voice::before", "display")).toBe("none");
    expect(decl(".island-wrap > .island[data-idle]:not(.rest) > svg", "display")).toBe("none");
    const dot = ".island-wrap > .island[data-idle]:not(.rest)::before";
    expect([decl(dot, "inline-size"), decl(dot, "block-size"), decl(dot, "background")]).toEqual(["6px", "6px", "var(--faint)"]);
    // No idle rule puts a pill or a shadow back.
    for (const r of STYLE_RULES.filter((x) => x.selector.includes("[data-idle]") && !x.selector.includes("::before"))) {
      for (const p of ["box-shadow", "background", "background-color"]) {
        const v = r.decls.get(p);
        if (v !== undefined) expect(["none", "transparent"], `${r.selector} ${p}`).toContain(v);
      }
    }
  });

  it("keeps the island 30 px and the band 48 px", () => {
    expect(STYLES).toMatch(/--band-h:\s*48px/);
    expect(decl(".topband", "height")).toBe("var(--band-h)");
    expect(decl(".island", "min-height")).toBe("var(--isl-h, 30px)");
  });

  it("gives the band one hairline under it and no lines between groups", () => {
    // The band is the page card's top strip; the card draws the band's only hairline, 1 px high at the strip's foot.
    const card = decl(".shell::before", "background") ?? "";
    expect(card.match(/\/ 100% 1px no-repeat/g)).toHaveLength(1);
    for (const r of STYLE_RULES.filter((x) => !x.forced && x.selector.split(",").some((s) => s.trim().endsWith(".topband")))) {
      for (const p of ["border", "border-bottom", "border-top", "box-shadow", "outline"]) expect(r.decls.has(p), `${r.selector} ${p}`).toBe(false);
    }
    const separators = STYLE_RULES.filter((r) => /\.tb-right\b[^,]*::?(?:before|after)/.test(r.selector) || (/\.tb-right\b/.test(r.selector) && /border-(?:left|right|inline)/.test([...r.decls.keys()].join(" "))));
    expect(separators.map((r) => r.selector)).toEqual([]);
  });

  it("spaces the right-hand cluster 4 px inside a group and 12 px between groups", () => {
    expect(decl(".tb-right", "gap")).toBe("var(--sp-1)");
    expect(decl(".tb-layouts", "gap")).toBe("var(--sp-1)");
    expect(decl(".tb-right > :is(.tb-inbox-wrap, .tb-layouts, .tb-ctl):not(:first-child)", "margin-inline-start")).toBe("calc(var(--sp-3) - var(--sp-1))");
  });

  it("writes the band in two type sizes and two weights", () => {
    const BAND = /\.tb-right|\.tb-chip|\.tb-status|\.tb-st\b|\.conn\b|\.tb-mode|\.tb-layouts|\.tb-ctl|\.tb-title|\.tb-crumb/;
    const off: string[] = [];
    for (const r of STYLE_RULES.filter((x) => BAND.test(x.selector))) {
      const size = r.decls.get("font-size"), weight = r.decls.get("font-weight");
      if (size !== undefined && !["var(--fs-body)", "var(--fs-meta)"].includes(size)) off.push(`${r.selector} font-size: ${size}`);
      if (weight !== undefined && !["var(--fw-medium)", "var(--fw-regular)"].includes(weight)) off.push(`${r.selector} font-weight: ${weight}`);
    }
    expect(off).toEqual([]);
    expect([decl(".tb-title .a", "font-size"), decl(".tb-title .a", "font-weight")]).toEqual(["var(--fs-body)", "var(--fw-medium)"]);
    expect([decl(".tb-title .b", "font-size"), decl(".tb-title .b", "color")]).toEqual(["var(--fs-body)", "var(--muted)"]);
    expect([decl(".tb-right .tb-st", "font-size"), decl(".tb-right .tb-st", "font-weight")]).toEqual(["var(--fs-meta)", "var(--fw-medium)"]);
  });

  it("gives every chip on the band one shape: a filled pill with no border", () => {
    expect([decl(".topband .tb-chip", "border-radius"), decl(".topband .tb-chip", "background"), decl(".topband .tb-chip", "border"), decl(".topband .tb-chip", "font-size")])
      .toEqual(["var(--r-pill)", "var(--fill2)", "0", "var(--fs-meta)"]);
    expect([decl(".tb-status .tb-st", "border-radius"), decl(".tb-status .tb-st", "background")]).toEqual(["var(--r-pill)", "var(--fill2)"]);
  });

  it("uses kit tokens, never literal colours, for the top bar", () => {
    const found: string[] = [];
    const scan = (file: string, list: Rule[], pick: (r: Rule) => boolean) => {
      for (const r of list) if (!r.forced && pick(r)) for (const [k, v] of r.decls) if (LITERAL.test(v)) found.push(`${file} ${r.selector} ${k}: ${v}`);
    };
    scan("styles.css", STYLE_RULES, (r) => TOP_BAR.test(r.selector));
    scan("islandControls.css", rules(ISLAND_CONTROLS), () => true);
    scan("voice.css", rules(VOICE), (r) => r.selector.startsWith(".island"));
    expect(found).toEqual([]);
  });
});
