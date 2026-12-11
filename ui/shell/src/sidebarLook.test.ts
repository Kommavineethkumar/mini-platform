// C1 of docs/superpowers/plans/2026-12-11-theme-format-2.md (spec section 6): the classic sidebar's list rows and search field, and the
// top bar's selected layout button, read the compiled look as var(--c-x, <today's literal>). The rules are hooked, not the variables:
// --sb-fill and --sb-sel also colour pinned apps, app buttons, piles and the rail, which are not list rows. Style sheets are read as text.
//
// The comparison with the base commit is per declaration, never per file: a declaration that reads a --c-* variable must read one the SDK
// can emit, must carry a fallback, and (where the base has the same selector and property) the fallback must be the value the base had.
// Declarations and rules the base does not have are not compared with it, so unrelated edits to either style sheet cannot break this test.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LOOK_PROPS } from "@mini/sdk/theme-look";
import { describe, expect, it } from "vitest";

const SRC = dirname(fileURLToPath(import.meta.url));
const REPO = join(SRC, "..", "..", "..");
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, " ");
const squash = (s: string) => s.replace(/\s+/g, " ").replace(/\s*([{};])\s*/g, "$1").trim();
const sidebar = strip(readFileSync(join(SRC, "sidebar.css"), "utf8"));
const styles = strip(readFileSync(join(SRC, "styles.css"), "utf8"));

/** The commit the spec cites, where the "today" literals live (pinned, so a moving origin/main cannot change it); LOOK_ADOPTION_BASE overrides it (as in tools/check-look-adoption.mjs). */
const PINNED_BASE = "a0354c4bd";
function baseText(rel: string): string {
  const run = (...a: string[]) => execFileSync("git", a, { cwd: REPO, encoding: "utf8", maxBuffer: 64 << 20 }).trim();
  const base = process.env.LOOK_ADOPTION_BASE ?? PINNED_BASE;
  return strip(run("show", `${base}:${rel}`));
}

/** Index of the first character of `chars` at bracket depth 0 and outside a string, from `from`; -1 when there is none. */
function topLevel(text: string, from: number, chars: string): number {
  let paren = 0, quote = "";
  for (let i = from; i < text.length; i++) {
    const ch = text[i] as string;
    if (quote) { if (ch === "\\") i++; else if (ch === quote) quote = ""; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(" || ch === "[") paren++;
    else if (ch === ")" || ch === "]") paren--;
    else if (paren === 0 && chars.includes(ch)) return i;
  }
  return -1;
}
/** Index of the `}` that closes the block opened at `open`. */
function closing(text: string, open: number): number {
  let depth = 0, quote = "";
  for (let i = open; i < text.length; i++) {
    const ch = text[i] as string;
    if (quote) { if (ch === "\\") i++; else if (ch === quote) quote = ""; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) return i;
  }
  throw new Error(`unclosed block: ${text.slice(open, open + 60)}`);
}
const GROUP_AT_RULES = /^@(?:media|supports|layer|container|scope|document|starting-style|-webkit-keyframes|keyframes)\b/;

interface Decl { ctx: string; selector: string; prop: string; value: string }
/** Every declaration of a style sheet as (at-rule context, one selector, property, value); a selector list yields one entry per selector. */
function declarations(css: string, ctx = "", selector: string | null = null, out: Decl[] = []): Decl[] {
  let i = 0;
  while (i < css.length) {
    const stop = topLevel(css, i, "{;");
    const end = stop < 0 ? css.length : stop;
    const head = squash(css.slice(i, end));
    if (stop >= 0 && css[stop] === "{") {
      if (selector !== null) throw new Error(`nested rule "${head}" inside "${selector}": the parser does not read CSS nesting`);
      const close = closing(css, stop);
      const body = css.slice(stop + 1, close);
      if (GROUP_AT_RULES.test(head)) declarations(body, `${ctx} ${head}`.trim(), null, out);
      else declarations(body, ctx, head, out);
      i = close + 1;
      continue;
    }
    i = end + 1;
    if (selector === null || head === "") continue;
    const colon = head.indexOf(":");
    if (colon < 0) continue;
    const prop = head.slice(0, colon).trim();
    const value = head.slice(colon + 1).trim();
    const names = selector.startsWith("@") ? [selector] : splitList(selector);
    for (const name of names) out.push({ ctx, selector: name, prop, value });
  }
  return out;
}
function splitList(selectors: string): string[] {
  const parts: string[] = [];
  let from = 0;
  for (;;) {
    const at = topLevel(selectors, from, ",");
    parts.push(selectors.slice(from, at < 0 ? undefined : at).trim());
    if (at < 0) return parts.filter(Boolean);
    from = at + 1;
  }
}

interface Hook { name: string; fallback: string | null }
/** Every var(--c-*) in a value, outermost first, with its fallback text (null when it has none); hooks inside a fallback follow. */
function hooksOf(value: string): Hook[] {
  const found: Hook[] = [];
  for (let at = value.indexOf("var(--c-"); at >= 0; at = value.indexOf("var(--c-", at + 8)) {
    const end = closingParen(value, at + 3);
    const comma = topLevel(value.slice(0, end), at + 4, ",");
    const name = value.slice(at + 4, comma < 0 ? end : comma).trim();
    const fallback = comma < 0 ? null : value.slice(comma + 1, end).trim();
    found.push({ name, fallback });
    if (fallback !== null) found.push(...hooksOf(fallback));
    at = end;
  }
  return found;
}
function closingParen(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return i;
  }
  return text.length;
}
/** The value with every var(--c-NAME, fallback) replaced by its fallback; a hook without a fallback is left in place. */
function restore(value: string): string {
  let out = "";
  let i = 0;
  for (;;) {
    const at = value.indexOf("var(--c-", i);
    if (at < 0) return squash(out + value.slice(i));
    out += value.slice(i, at);
    const end = closingParen(value, at + 3);
    const comma = topLevel(value.slice(0, end), at + 4, ",");
    if (comma < 0) { out += value.slice(at, end + 1); i = end + 1; continue; }
    out += restore(value.slice(comma + 1, end));
    i = end + 1;
  }
}

const EMITTED = new Set(LOOK_PROPS);
const key = (d: Decl) => `${d.ctx}\u0000${d.selector}\u0000${d.prop}`;
const where = (d: Decl) => `${d.ctx ? `${d.ctx} ` : ""}${d.selector} { ${d.prop} }`;
/** The declarations of `now` that read the look, and for each the base values of the same selector and property (empty when the base has none). */
function hookedAgainstBase(rel: string, text: string) {
  const base = new Map<string, string[]>();
  for (const d of declarations(baseText(rel))) base.set(key(d), [...(base.get(key(d)) ?? []), restore(d.value)]);
  return declarations(text).filter((d) => d.value.includes("var(--c-")).map((d) => ({ d, now: restore(d.value), base: base.get(key(d)) ?? [] }));
}

const reads = (css: string) => [...css.matchAll(/var\(--c-[a-z0-9-]+/g)].map((m) => m[0].slice(4));

/** The body of the first rule whose selector list is exactly `selector`. */
function rule(css: string, selector: string): string {
  const open = css.indexOf("{", css.indexOf(`\n${selector} {`) >= 0 ? css.indexOf(`\n${selector} {`) : css.indexOf(`${selector} {`));
  expect(open, selector).toBeGreaterThan(-1);
  return css.slice(open + 1, css.indexOf("}", open));
}

const SPLIT = "html.mini-inactive .sidebar .sb-item.sel{background: color-mix(in srgb, var(--c-row-sel-c, var(--sb-sel)) var(--inactive-sel, 55%), transparent)}";
const SHARED_HEAD = "html.mini-inactive .sidebar :is(.sb-pin.sel,";

describe("sidebar rules read the look", () => {
  it("each hook carries the fallback of spec section 6", () => {
    expect(rule(sidebar, ".sb-item")).toContain("border-radius: var(--c-row-r, 7px)");
    expect(rule(sidebar, ".sb-item:hover")).toContain("background: var(--c-row-hov-c, var(--sb-fill))");
    expect(rule(sidebar, ".sb-item.sel")).toContain("background: var(--c-row-sel-c, var(--sb-sel))");
    expect(rule(sidebar, ".search-pill")).toContain("border-radius: var(--c-field-r, 9px)");
    expect(rule(styles, '.tb-layouts .ib[data-on="1"], .tb-layouts .lp-btn[aria-expanded="true"]')).toContain("background: var(--c-tab-sel-c, var(--sel))");
    expect(rule(styles, '.tb-layouts .ib[data-on="1"]:hover:not(:disabled)')).toContain("background: var(--c-tab-sel-c, var(--sel))");
  });

  it("the inactive window keeps the selected row at the same specificity, reading the look inside the colour mix", () => {
    const flat = squash(sidebar);
    expect(flat).toContain(SPLIT);
    const split = flat.indexOf(SPLIT);
    const shared = flat.indexOf(SHARED_HEAD);
    expect(shared).toBeGreaterThan(-1);
    expect(split).toBeGreaterThan(shared);
    // straight after the shared rule: only that rule's own text lies between the two
    const sharedEnd = flat.indexOf("}", shared) + 1;
    expect(flat.slice(sharedEnd, split)).toBe("");
    // the shared rule no longer lists the row, and still carries the other selectors and its own declaration
    expect(flat.slice(shared, sharedEnd)).not.toContain(".sb-item.sel");
    expect(flat.slice(shared, sharedEnd)).toContain("background: color-mix(in srgb, var(--sb-sel) var(--inactive-sel, 55%), transparent)");
  });

  it("reads no other --c- variable than the five the spec names", () => {
    expect(reads(sidebar).sort()).toEqual(["--c-field-r", "--c-row-hov-c", "--c-row-r", "--c-row-sel-c", "--c-row-sel-c"]);
    expect(reads(styles).sort()).toEqual(["--c-tab-sel-c", "--c-tab-sel-c"]);
  });

  for (const [rel, text] of [["ui/shell/src/sidebar.css", sidebar], ["ui/shell/src/styles.css", styles]] as const) {
    const MIN_HOOKED = rel.endsWith("sidebar.css") ? 5 : 2;
    const MIN_COMPARED = rel.endsWith("sidebar.css") ? 4 : 2;
    it(`${rel}: every --c-* read is a variable the SDK emits and has a fallback`, () => {
      const problems: string[] = [];
      for (const { d } of hookedAgainstBase(rel, text)) {
        for (const h of hooksOf(d.value)) {
          if (!EMITTED.has(h.name)) problems.push(`${where(d)} reads ${h.name}, which compileLook never emits`);
          if (h.fallback === null || h.fallback === "") problems.push(`${where(d)} reads ${h.name} with no fallback`);
        }
      }
      expect(problems).toEqual([]);
    });

    it(`${rel}: with the fallbacks restored, a hooked declaration the base also has keeps the base value`, () => {
      const rows = hookedAgainstBase(rel, text);
      expect(rows.length, "hooked declarations found").toBeGreaterThanOrEqual(MIN_HOOKED);
      const compared = rows.filter((r) => r.base.length > 0);
      // a vacuous pass (the parser or the base lookup finding nothing) must not read as a proof
      expect(compared.length, "hooked declarations also in the base").toBeGreaterThanOrEqual(MIN_COMPARED);
      const mismatches = compared.filter((r) => !r.base.includes(r.now)).map((r) =>
        `${where(r.d)}: base ${r.base.map((v) => JSON.stringify(v)).join(" | ")}, current with fallbacks restored ${JSON.stringify(r.now)} (written ${JSON.stringify(r.d.value)})`);
      expect(mismatches, "a hooked fallback differs from what the base had").toEqual([]);
    });
  }

  it("the selection and fill variables keep the value the base declared, and the other consumers read no --c-", () => {
    const own = declarations(sidebar).filter((d) => /^--sb-(?:fill|sel)$/.test(d.prop));
    expect(own.length).toBeGreaterThanOrEqual(4);
    const base = new Map<string, string[]>();
    for (const d of declarations(baseText("ui/shell/src/sidebar.css"))) base.set(key(d), [...(base.get(key(d)) ?? []), squash(d.value)]);
    const moved = own.filter((d) => base.has(key(d)) && !(base.get(key(d)) as string[]).includes(squash(d.value)))
      .map((d) => `${where(d)}: base ${JSON.stringify(base.get(key(d)))}, current ${JSON.stringify(squash(d.value))}`);
    expect(moved).toEqual([]);
    for (const sel of [".sb-pin:hover", ".sb-pin.sel, .sb-pin[aria-pressed=\"true\"], .sb-pin[aria-current=\"true\"]", ".app-btn:hover", ".app-btn[aria-pressed=\"true\"]",
      ".app-btn.sb-pin", ".app-btn.sb-pin:hover", '.app-btn.sb-pin[aria-pressed="true"]', ".sb-pilerow:hover", ".sidebar.rail .app-btn"]) {
      expect(rule(sidebar, sel), sel).not.toContain("--c-");
    }
    // piles and the rail: no rule that mentions them reads the look
    for (const m of sidebar.matchAll(/(^|\})\s*([^{}]*\.(?:sb-pile\w*|rail)[^{}]*)\{([^}]*)\}/g)) expect(m[3], m[2]).not.toContain("--c-");
  });
});
