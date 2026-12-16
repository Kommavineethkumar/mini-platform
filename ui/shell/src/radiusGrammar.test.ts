import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readCssTree } from "../../kit/src/kitMotion.scan";
import { stripHooks } from "../../kit/src/testing/lookHooks";
import { must } from "./testSupport";

// Radius grammar (design decision D6): one kind of control has one corner radius, and it comes from the scale.
//   button, input, search field        --r-md
//   selectable row in a list           --r-md   (sidebar item, settings nav row, palette row, widget row)
//   tile (sidebar pin, app button)     --r-lg
//   menu row                           concentric with its menu: the menu's radius less its padding (--r-md − --sp-1 = --r-xs)
// Each row names the rule by its exact selector; the rule's own `border-radius` must be exactly `var(<token>)`. A selector that is
// not found fails the test, so a renamed rule cannot pass silently.
// A rule may read the theme's look first (`var(--c-btn-r, var(--r-md))`, capped for a field as `min(…, 16px)`): what is compared
// is the fallback, which is the radius every theme without that look value gets.
const here = dirname(fileURLToPath(import.meta.url));
const kit = join(here, "../../kit/src");
const css = [...readCssTree(kit).map((c) => ({ ...c, f: `kit/${c.f}` })), ...readCssTree(here).map((c) => ({ ...c, f: `shell/${c.f}` }))];

const GRAMMAR: [file: string, selector: string, token: string][] = [
  ["kit/tokens.css", ".btn", "--r-md"],
  ["kit/tokens.css", ".btn.lg", "--r-md"],
  ["kit/tokens.css", ".inp", "--r-md"],
  ["shell/sidebar.css", ".search-pill", "--r-md"],
  ["shell/sidebar.css", ".sb-item", "--r-lg"],
  ["shell/sidebar.css", ".sb-r", "--r-md"],
  ["shell/sidebar.css", ".sb-lay", "--r-md"],
  ["shell/sidebar.css", ".sb-lay-go", "--r-md"],
  ["shell/sidebar.css", ".sb-allapps", "--r-md"],
  ["shell/styles.css", ".set-layout > nav .row", "--r-md"],
  ["shell/styles.css", ".pal-item", "--r-md"],
  ["kit/widgets.css", ".wv-row", "--r-md"],
  ["shell/sidebar.css", ".sb-pin", "--r-lg"],
  ["shell/sidebar.css", ".app-btn.sb-pin", "--r-lg"],
  // Fix round 1: the rail's app button is a tile; the rest are buttons, inputs and a row from files the first round did not open.
  ["shell/sidebar.css", ".sidebar.rail .app-btn", "--r-lg"],
  ["shell/sidebar.css", ".sb-pilerow", "--r-md"],
  ["shell/sidebar.css", ".acct-btn", "--r-md"],
  ["shell/sidebar.css", ".sidebar .sb-inbox-open", "--r-md"],
  ["shell/frame/sidebar/inbox-sites.css", ".sb-inbox-row", "--r-md"],
  ["shell/frame/layoutPicker.css", ".lp-input", "--r-md"],
  ["shell/frame/layoutPicker.css", ".lp-savebtn", "--r-md"],
  ["shell/frame/AutoLook.css", ".al-btn", "--r-md"],
  ["shell/frame/AutoLook.css", ".al-in", "--r-md"],
  ["shell/frame/shareLayout.css", ".sl-btn", "--r-md"],
  ["shell/frame/shareLayout.css", ".sl-opt", "--r-md"],
  ["shell/frame/quickStyle.css", ".qs-input", "--r-md"],
  ["shell/frame/quickStyle.css", ".qs-btn", "--r-md"],
  ["shell/frame/layoutEdit/layoutEdit.css", ".ed-btn", "--r-md"],
  // Review carry-over: the editor's 28 px icon button and the scope bar's buttons are buttons.
  ["shell/frame/layoutEdit/layoutEdit.css", ".ed-ib", "--r-md"],
  ["shell/frame/layoutEdit/layoutEdit.css", ".ed-scopebar button", "--r-md"],
];

const norm = (s: string) => s.replace(/\s+/g, " ").trim();
/** Every `border-radius` value declared by a rule whose selector is exactly `selector` in `file` (several rules may name it). */
function radiiOf(records: { f: string; text: string }[], file: string, selector: string): string[] {
  const out: string[] = [];
  for (const { f, text } of records) {
    if (f !== file) continue;
    for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (norm(m[1] ?? "") !== selector) continue;
      for (const decl of (m[2] ?? "").split(";")) {
        const [prop, ...rest] = decl.split(":");
        if (norm(prop ?? "") === "border-radius") out.push(norm(stripHooks(rest.join(":"))).replace(/^min\((\S+), 16px\)$/, "$1"));
      }
    }
  }
  return out;
}

describe("radius grammar: a kind of control has one radius, from the scale", () => {
  for (const [file, selector, token] of GRAMMAR) {
    it(`${file} ${selector} is var(${token})`, () => {
      const radii = radiiOf(css, file, selector);
      expect(radii.length, `no rule "${selector}" with a border-radius in ${file}`).toBeGreaterThan(0);
      expect(radii).toEqual(radii.map(() => `var(${token})`));
    });
  }

  it("kit/tokens.css .mi is concentric with .mini-menu: the menu's radius less the menu's padding, --r-xs by default", () => {
    const menu = must(css.find((c) => c.f === "kit/tokens.css"), "kit/tokens.css").text.match(/(?:^|\})\s*\.mini-menu\s*\{([^{}]*)\}/)?.[1] ?? "";
    const pad = norm(menu.match(/(?:^|;)\s*padding\s*:\s*([^;]+)/)?.[1] ?? "");
    expect(pad).toBe("var(--sp-1)");
    expect(radiiOf(css, "kit/tokens.css", ".mini-menu")).toEqual(["var(--r-md)"]);
    expect(radiiOf(css, "kit/tokens.css", ".mi")).toEqual([`calc(var(--r-md) - ${pad})`]);
    // At the default scale that is the menu-row token: 8px − 4px = --r-xs (4px).
    const scale = (name: string) => Number(must(css.find((c) => c.f === "kit/tokens.css"), "kit/tokens.css").text.match(new RegExp(`${name}:\\s*(\\d+)px`))?.[1]);
    expect(scale("--r-md") - scale("--sp-1")).toBe(scale("--r-xs"));
  });

  it("the Toggle in components.tsx has no numeric inline borderRadius", () => {
    const src = readFileSync(join(kit, "components.tsx"), "utf8");
    const at = src.indexOf("export function Toggle(");
    expect(at).toBeGreaterThan(-1);
    const next = src.indexOf("\nexport ", at + 1);
    const body = src.slice(at, next < 0 ? undefined : next);
    expect(body).not.toMatch(/borderRadius\s*:\s*[\d.]/);
  });

  it("the scanner reads a literal, a token and a missing selector", () => {
    const run = (text: string) => radiiOf([{ f: "kit/x.css", text }], "kit/x.css", ".a");
    expect(run(".a { border-radius: 7px; }")).toEqual(["7px"]);
    expect(run(".a{border-radius:var(--r-md)}")).toEqual(["var(--r-md)"]);
    expect(run(".b { border-radius: 7px; }")).toEqual([]);
    expect(run(".a { border-radius: var(--c-btn-r, var(--r-md)); }")).toEqual(["var(--r-md)"]);
    expect(run(".a { border-radius: min(var(--c-field-r, var(--r-md)), 16px); }")).toEqual(["var(--r-md)"]);
    expect(run(".a { border-radius: var(--c-btn-r, 7px); }")).toEqual(["7px"]);
  });
});
