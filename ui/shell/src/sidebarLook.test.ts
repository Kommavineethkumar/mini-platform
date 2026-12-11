// C1 of docs/superpowers/plans/2026-12-11-theme-format-2.md (spec section 6): the classic sidebar's list rows and search field, and the
// top bar's selected layout button, read the compiled look as var(--c-x, <today's literal>). The rules are hooked, not the variables:
// --sb-fill and --sb-sel also colour pinned apps, app buttons, piles and the rail, which are not list rows. Style sheets are read as text.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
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

/** Every var(--c-NAME, fallback) reduced to its fallback; a hook without a fallback is left in place so the comparison fails. */
function dropHooks(css: string): string {
  let out = "";
  let i = 0;
  for (;;) {
    const at = css.indexOf("var(--c-", i);
    if (at < 0) return out + css.slice(i);
    out += css.slice(i, at);
    let depth = 0, comma = -1, end = -1;
    for (let j = at + 3; j < css.length; j++) {
      const ch = css[j];
      if (ch === "(") depth++;
      else if (ch === ")" && --depth === 0) { end = j; break; }
      else if (ch === "," && depth === 1 && comma < 0) comma = j;
    }
    if (end < 0 || comma < 0) { out += css.slice(at, at + 8); i = at + 8; continue; }
    out += css.slice(comma + 1, end).trim();
    i = end + 1;
  }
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
const ORIGINAL_HEAD = "html.mini-inactive .sidebar :is(.sb-item.sel, .sb-pin.sel,";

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

  const SPLIT_PLAIN = SPLIT.replace("var(--c-row-sel-c, var(--sb-sel))", "var(--sb-sel)");
  /** Same normaliser for both sides: fallbacks restored, and the split inactive rule merged back when present. */
  const normalise = (rel: string, text: string): string => {
    const flat = squash(dropHooks(text));
    if (!rel.endsWith("sidebar.css") || !flat.includes(SPLIT_PLAIN)) return flat;
    return flat.replace(SPLIT_PLAIN, "").replace(SHARED_HEAD, ORIGINAL_HEAD);
  };

  for (const [rel, text] of [["ui/shell/src/sidebar.css", sidebar], ["ui/shell/src/styles.css", styles]] as const) {
    it(`${rel}: with the fallbacks restored it is the base file, apart from the split inactive rule`, () => {
      const now = normalise(rel, text);
      if (rel.endsWith("sidebar.css")) expect(squash(dropHooks(text))).toContain(SPLIT_PLAIN);
      expect(now).toBe(normalise(rel, baseText(rel)));
    });
  }

  it("the selection and fill variables are declared as before, and the other consumers read no --c-", () => {
    const base = baseText("ui/shell/src/sidebar.css");
    const decls = (css: string) => css.match(/--sb-(?:fill|sel)\s*:[^;]+;/g) ?? [];
    expect(decls(sidebar).length).toBeGreaterThanOrEqual(4);
    expect(decls(sidebar)).toEqual(decls(base));
    for (const sel of [".sb-pin:hover", ".sb-pin.sel, .sb-pin[aria-pressed=\"true\"], .sb-pin[aria-current=\"true\"]", ".app-btn:hover", ".app-btn[aria-pressed=\"true\"]",
      ".app-btn.sb-pin", ".app-btn.sb-pin:hover", '.app-btn.sb-pin[aria-pressed="true"]', ".sb-pilerow:hover", ".sidebar.rail .app-btn"]) {
      expect(rule(sidebar, sel), sel).not.toContain("--c-");
    }
    // piles and the rail: no rule that mentions them reads the look
    for (const m of sidebar.matchAll(/(^|\})\s*([^{}]*\.(?:sb-pile\w*|rail)[^{}]*)\{([^}]*)\}/g)) expect(m[3], m[2]).not.toContain("--c-");
  });
});
