// The shell's own pages stay readable: text in inks that reach 4.5:1, reasons that are not dimmed, state that survives forced colours,
// and nothing that moves by itself for more than 5 seconds. The menu bar's pages are held by their own test.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { unreadable } from "../../../../kit/src/testing/readableText";

const PAGES = join(__dirname, "..");
const read = (f: string) => readFileSync(join(PAGES, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
/** Every rule of a sheet, media blocks opened: [selector, body, inside forced colours]. */
function rules(css: string): { sel: string; body: string; forced: boolean }[] {
  const forced = [...css.matchAll(/@media \(forced-colors: active\)\s*\{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/g)].map((m) => [m.index, m.index + m[0].length] as const);
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: (m[1] ?? "").replace(/\s+/g, " ").trim(), body: m[2] ?? "", forced: forced.some(([a, b]) => m.index >= a && m.index < b) }));
}
const body = (f: string, sel: string, forced = false) => rules(read(f)).filter((r) => r.forced === forced && r.sel.split(/,(?![^(]*\))/).some((s) => s.trim() === sel)).map((r) => r.body).join(";");

describe("the pages' text is readable", () => {
  it("draws no text in a fill colour and dims none under 4.5:1", () => {
    expect(readdirSync(PAGES).filter((d) => d !== "menubar" && statSync(join(PAGES, d)).isDirectory()).flatMap((d) => unreadable(join(PAGES, d), {
      // The notch island is black in every theme, so these are measured on black: --warn is 4.98:1 there in light and 12.5:1 in dark,
      // while light's --warn-ink would be 3.1:1.
      '.isl-req[data-risk="high"] .isl-req-text b': "on the island's black",
      ".isl-req-agent[data-outside]": "on the island's black",
      ".isl-err": "on the island's black",
    }))).toEqual([]);
  });

  it("keeps the words that say why something is unavailable or ending at full strength", () => {
    for (const [f, sel] of [
      ["settings/settingsUi.css", ".set-choice[disabled]"], ["onboarding/onboarding.css", '.onb-engine[aria-disabled="true"]'],
      ["onboarding/onboarding.css", '.onb-row[data-state="waiting"]'], ["settings/trustLedger.css", ".tl-row.expired"],
      ["settings/agentIds.css", ".agent-id-badge"], ["moving/moving.css", '.mv-box[data-state="unavailable"] .mv-head'], ["moving/moving.css", '.mv-box[data-state="unavailable"] .mv-rule'],
    ] as const) expect(body(f, sel), `${f} ${sel}`).not.toMatch(/opacity/);
  });

  it("dims a locked setting once, not once for the row and again for the control", () => {
    expect(body("settings/settingsUi.css", ".set-lock-ctl")).toMatch(/opacity: var\(--op-strong\);\s*--op-disabled: 1;/);
  });

  it("reads the maker's line of a boarded-up shop over its planks", () => {
    expect(body("library/library.css", '.st-shop[data-state="boarded"] :is(.st-name, .st-maker)')).toContain("color: var(--ink2)");
  });
});

describe("state without colour", () => {
  it("marks a sensitive area with a diamond, in the legend and in the plain-words list", () => {
    for (const sel of [".cmap-dot[data-amber]", '.cmap-key[data-k="amber"]']) expect(body("common/touchMap.css", sel), sel).toContain("rotate(45deg)");
  });

  it("keeps the map's keys and dots, the ledger's ticks and the pressed theme choice under forced colours", () => {
    for (const [f, sel] of [
      ["common/touchMap.css", ".cmap-key"], ["common/touchMap.css", ".cmap-dot"], ["settings/trustLedger.css", ".tl-tick"], ["settings/trustLedger.css", ".tl-tick.forgiven"],
      ["settings/trustLedger.css", ".tl-row.lit"], ["themes/themes.css", '.th-seg button[aria-pressed="true"]'],
    ] as const) expect(body(f, sel, true), `${f} ${sel}`).toMatch(/border|background/);
  });
});

describe("motion", () => {
  it("stops the sidebar's light and its typing caret within 5 seconds, and nothing in setup's picture loops", () => {
    expect(read("onboarding/stage.css")).not.toMatch(/animation[^;]*infinite/);
    const runs = rules(read("onboarding/onboarding.css")).flatMap(({ body: b }) => [...b.matchAll(/animation: (onb-(?:side-lit|caret)) ([\d.]+)s ([^;]*)/g)]);
    expect(runs.map((r) => r[1]).sort()).toEqual(["onb-caret", "onb-side-lit"]);
    for (const [, name, sec, rest] of runs) {
      expect(rest, name).not.toContain("infinite");
      const times = Number(/(?:^|\s)(\d+)(?=\s|$)/.exec(String(rest).replace(/\([^)]*\)/g, "").replace(/[\d.]+m?s\b/g, ""))?.[1] ?? 1);
      expect(Number(sec) * times, name).toBeLessThanOrEqual(5);
    }
  });

  it("scrolls the Library without a glide when motion is reduced", () => {
    for (const f of ["library/AppSettings.tsx", "library/index.tsx"]) {
      const src = readFileSync(join(PAGES, f), "utf8");
      expect(src, f).toContain('behavior: reducedMotion() ? "auto" : "smooth"');
      expect(src, f).not.toContain('behavior: "smooth"');
    }
  });
});

describe("targets", () => {
  it("sizes the small round controls from the target tokens", () => {
    expect(body("settings/trustLedger.css", "button.tl-tick::before")).toContain("var(--hit-sm)");
    expect(body("settings/trustLedger.css", ".tl-ticks")).toContain("gap: calc(var(--hit-sm) - var(--tick))");
    expect(body("settings/settingsUi.css", ".set-help-btn::before")).toContain("var(--hit-sm)");
    expect(body("library/library.css", ".lib-search-x")).toContain("width: var(--hit-sm); height: var(--hit-sm)");
    expect(body("onboarding/onboarding.css", ".onb-look")).toContain("width: max(28px, var(--hit-sm))");
  });
});
