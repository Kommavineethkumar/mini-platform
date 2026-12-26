// C1 of docs/superpowers/plans/2026-12-11-theme-format-2.md (spec section 6): the classic sidebar's list rows and search field, and the
// top bar's selected layout button, read the compiled look as var(--c-x, <today's literal>). The rules are hooked, not the variables:
// --sb-fill and --sb-sel also colour pinned apps, app buttons, piles and the rail, which are not list rows. Style sheets are read as text.
//
// The comparison with the base commit is per declaration, never per file: a declaration that reads a --c-* variable must read one the SDK
// can emit, must carry a fallback, and (where the base has the same selector and property) the fallback must be the value the base had.
// Declarations and rules the base does not have are not compared with it, so unrelated edits to either style sheet cannot break this test.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { EMITTED, baseText, declarations, hookedAgainstBase, hooksOf, key, reads, squash, strip, where } from "./cssLookSupport";

const SRC = dirname(fileURLToPath(import.meta.url));
const sidebar = strip(readFileSync(join(SRC, "sidebar.css"), "utf8"));
const styles = strip(readFileSync(join(SRC, "styles.css"), "utf8"));

/** The body of the first rule whose selector list is exactly `selector`. */
function rule(css: string, selector: string): string {
  const open = css.indexOf("{", css.indexOf(`\n${selector} {`) >= 0 ? css.indexOf(`\n${selector} {`) : css.indexOf(`${selector} {`));
  expect(open, selector).toBeGreaterThan(-1);
  return css.slice(open + 1, css.indexOf("}", open));
}

const SPLIT = "html.mini-inactive .sidebar .sb-item.sel{background: var(--c-row-sel-c, color-mix(in srgb, var(--sb-sel) var(--inactive-sel, 55%), transparent))}";
const SHARED_HEAD = "html.mini-inactive .sidebar :is(.sb-pin.sel,";

describe("sidebar rules read the look", () => {
  it("each hook carries the fallback of spec section 6", () => {
    expect(rule(sidebar, ".sb-item")).toContain("border-radius: var(--c-row-r, var(--r-lg))");
    expect(rule(sidebar, ".sb-item:hover")).toContain("background: var(--c-row-hov-c, var(--sb-fill))");
    expect(rule(sidebar, ".sb-item.sel")).toContain("background: var(--c-row-sel-c, var(--sb-sel))");
    expect(rule(sidebar, ".search-pill")).toContain("border-radius: min(var(--c-field-r, var(--r-md)), 16px)");
    expect(rule(styles, '.tb-layouts .ib[data-on="1"], .tb-layouts .lp-btn[aria-expanded="true"]')).toContain("background: var(--c-tab-sel-c, var(--sel))");
    expect(rule(styles, '.tb-layouts .ib[data-on="1"]:hover:not(:disabled)')).toContain("background-color: var(--c-tab-sel-c, color-mix(in srgb, var(--sel), var(--ink) 8%))");
  });

  it("the inactive window keeps the selected row at the same specificity, reading the look around the colour mix", () => {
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

  it("reads only the --c- variables of the controls the sidebar draws", () => {
    // row pair, search field, and (pass 5) the pile row, the scope chip and the count badge
    expect(reads(sidebar).sort()).toEqual(["--c-badge-r", "--c-chip-c", "--c-chip-sh", "--c-chip-r", "--c-field-r", "--c-row-hov-c", "--c-row-hov-c", "--c-row-hov-c", "--c-row-r", "--c-row-r", "--c-row-sel-c", "--c-row-sel-c", "--c-dlg-r", "--c-pop-sh"].sort());
    // styles.css also hooks the row pair and the button radius since the pairs became strict (spec 7.1); the selected pane-count
    // button reads its fill three times: at rest, on hover and on press (tbLayoutsWash.test.ts)
    expect(reads(styles).sort()).toEqual(["--c-btn-r", "--c-btn-r", "--c-row-hov-c", "--c-row-hov-c", "--c-row-hov-c", "--c-row-r", "--c-row-r", "--c-row-r", "--c-row-sel-c", "--c-row-sel-c", "--c-tab-sel-c", "--c-tab-sel-c", "--c-tab-sel-c", "--c-dlg-r", "--c-dlg-r", "--c-pop-c", "--c-pop-r", "--c-pop-sh"].sort());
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
      // The radius grammar (radiusGrammar.test.ts) moved these corners from the base's 7px / 9px to the scale after the pinned base,
      // so their fallback is the scale token, not the base literal. Every other hooked declaration still has to match the base.
      const MOVED_TO_SCALE = [".search-pill { border-radius }", ".sb-item { border-radius }", ".sb-pilerow { border-radius }", ".set-layout > nav .row { border-radius }"];
      const mismatches = compared.filter((r) => {
        const now = r.now.replace(/^min\((\S+), 16px\)$/, "$1");
        // The command bar has a dialog's corner (edges.scan.test.ts), as it already had wherever native.css draws it.
        if (where(r.d) === ".palette { border-radius }") return now !== "var(--r-2xl)";
        // D6 rounds the row pill to the large step on purpose.
        return MOVED_TO_SCALE.includes(where(r.d)) ? now !== (where(r.d) === ".sb-item { border-radius }" ? "var(--r-lg)" : "var(--r-md)") : !r.base.includes(now);
      }).map((r) =>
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
      ".app-btn.sb-pin", ".app-btn.sb-pin:hover", '.app-btn.sb-pin[aria-pressed="true"]', ".sidebar.rail .app-btn"]) {
      expect(rule(sidebar, sel), sel).not.toContain("--c-");
    }
    // piles and the rail: no rule that mentions them reads the look
    for (const m of sidebar.matchAll(/(^|\})\s*([^{}]*\.(?:sb-pile\w*|rail)[^{}]*)\{([^}]*)\}/g)) { if (!/\.sb-pilerow/.test(m[2])) expect(m[3], m[2]).not.toContain("--c-"); }
  });
});

describe("sidebar section labels and header icons stay legible", () => {
  const lum = (h: string) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const mix = (ink: string, bg: string, pct: number) => `#${[1, 3, 5].map((i) => Math.round(parseInt(ink.slice(i, i + 2), 16) * pct + parseInt(bg.slice(i, i + 2), 16) * (1 - pct)).toString(16).padStart(2, "0")).join("")}`;
  const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const pct = (css: string) => Number(/--sb-dim: color-mix\(in srgb, var\(--sb-label\) (\d+)%/.exec(css)?.[1]) / 100;
  const light = sidebar.slice(0, sidebar.indexOf(".dark .sidebar {"));
  const dark = sidebar.slice(sidebar.indexOf(".dark .sidebar {"));

  it("section labels reach 4.5:1 on the sidebar in both themes (tokens: --ink/--side)", () => {
    expect(ratio(mix("#111216", "#f2f2f3", pct(light)), "#f2f2f3")).toBeGreaterThanOrEqual(4.5);
    expect(ratio(mix("#f5f5f7", "#111112", pct(dark)), "#111112")).toBeGreaterThanOrEqual(4.5);
  });

  it("under a theme pack they take the pack's muted ink, which every pack is checked for on the sidebar", () => {
    expect(sidebar).toMatch(/:root\[data-theme-pack\] \.sidebar \{ --sb-dim: var\(--muted\); \}/);
  });

  it("header icons and section labels read one muted ink, not their own mix", () => {
    expect(rule(sidebar, ".sb-ib")).toContain("color: var(--muted");
    expect(rule(sidebar, ".sb-sechead")).toContain("color: var(--sb-dim)");
  });
});

describe("the top band fades with the sidebar when the window is not key", () => {
  const native = strip(readFileSync(join(SRC, "frame/native.css"), "utf8"));
  const flat = native.replace(/\s+/g, " ");

  it("band buttons, status items and the mode button dim, but the island does not", () => {
    expect(flat).toContain("html.mini-inactive .topband :is(.ib, .tb-st, .tb-mode):not(.tb-center *) { opacity: var(--inactive-chrome); }");
  });

  it("the plain band title dims like a pane header's", () => {
    expect(flat).toContain("html.mini-inactive .topband .tb-title :is(.a, .b) { opacity: var(--inactive-chrome-text); }");
  });

  it("forced colours undo the fade", () => {
    const block = flat.slice(flat.indexOf("@media (forced-colors: active) { html.mini-inactive"));
    expect(block.length).toBeLessThan(flat.length);
    expect(block.slice(0, block.indexOf("}"))).toContain("html.mini-inactive .topband :is(.ib, .tb-st, .tb-mode):not(.tb-center *),");
    expect(block.slice(0, block.indexOf("}"))).toContain("opacity: 1");
  });
});

describe("a tab row's Snooze and Close take room only while they are drawn", () => {
  it("the selected row at rest keeps its whole title with a mouse, where they are unseen", () => {
    const inFlow = [...sidebar.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter((m) => m[1]?.includes(".sb-hov") && /position:\s*static/.test(m[2] ?? ""))
      .flatMap((m) => (m[1] ?? "").trim().split(/,\s*\n/));
    expect(inFlow).toEqual([
      '.sb-item[data-kind="tab"]:is(:hover, :focus-within) .sb-hov',
      ':root:not([data-pointer="fine"]) .sb-item[data-kind="tab"].sel .sb-hov',
    ]);
  });
});
