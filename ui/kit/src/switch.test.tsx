// @vitest-environment happy-dom
// The switch (Toggle): no inline styles; its look is the .mini-switch class rules in tokens.css, which ease their colours.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Toggle } from "./index";

/** Narrows a lookup the test has already established; throws rather than letting `null` flow on. */
const present = <T,>(value: T): NonNullable<T> => {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value as NonNullable<T>;
};

const tokens = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "tokens.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The state rules: every rule outside an at-rule whose selector mentions .mini-switch, except the reduced-motion forms (they only switch transitions off). */
function switchRules(): { sel: string; body: string }[] {
  const out: { sel: string; body: string }[] = [];
  let depth = 0;
  let start = 0;
  let sel = "";
  for (let i = 0; i < tokens.length; i++) {
    const c = tokens[i];
    if (c === "{") {
      if (depth === 0) sel = tokens.slice(start, i).trim();
      depth++;
      if (depth === 1) start = i + 1;
    } else if (c === "}") {
      depth--;
      if (depth === 0) {
        const body = tokens.slice(start, i);
        if (!sel.startsWith("@") && !sel.startsWith(":root[data-motion") && sel.includes(".mini-switch")) out.push({ sel: sel.replace(/\s+/g, " "), body });
        start = i + 1;
      }
    }
  }
  return out;
}
const rules = switchRules();
const body = (sel: string) => rules.filter((r) => r.sel.split(",").map((s) => s.trim()).includes(sel)).map((r) => r.body).join(";");
/** The text of the (forced-colors: active) block that holds the switch rules. */
function forcedColorsBlock(): string {
  const blocks = [...tokens.matchAll(/@media \(forced-colors: active\) \{([\s\S]*?)\n\}/g)].map((m) => present(m[1]));
  return blocks.filter((b) => b.includes(".mini-switch")).join("\n");
}

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); });
const mount = (ui: preact.ComponentChild) => { act(() => { render(ui, root); }); return { container: root }; };

describe("Toggle", () => {
  it("carries no inline styles; its look is the .mini-switch rules", () => {
    const { container } = mount(<Toggle on label="Wi-Fi" />);
    const b = present(container.querySelector('[role="switch"]'));
    expect(b.getAttribute("style")).toBeNull();
    expect(present(b.querySelector(".thumb")).getAttribute("style")).toBeNull();
    expect(b.getAttribute("aria-checked")).toBe("true");
  });
  it("a disabled Toggle is disabled on the element, not by opacity inline", () => {
    const b = present(mount(<Toggle on={false} label="x" disabled />).container.querySelector("button"));
    expect(b.disabled).toBe(true);
  });
});

describe("switch rules in tokens.css", () => {
  it("finds the rules (the scan itself works)", () => {
    expect(rules.length).toBeGreaterThan(6);
  });
  it("no state is a background-image, a filter or !important", () => {
    for (const r of rules) expect(r.body, r.sel).not.toMatch(/background-image|filter\s*:|!important/);
  });
  it("the track eases its colour and the thumb its position", () => {
    expect(body(".mini-switch")).toMatch(/transition:[^;]*background-color var\(--dur-base\) var\(--ease\)/);
    expect(body(".mini-switch .thumb")).toMatch(/transition:[^;]*transform var\(--dur-base\) var\(--ease\)/);
  });
  it("hover and press exist for off and on, and not when disabled", () => {
    for (const s of [".mini-switch:not(:disabled):hover", ".mini-switch:not(:disabled):active",
      '.mini-switch[aria-checked="true"]:not(:disabled):hover', '.mini-switch[aria-checked="true"]:not(:disabled):active'])
      expect(body(s), s).toMatch(/background-color\s*:/);
  });
  it("disabled uses the token and the track is a pill", () => {
    expect(body(".mini-switch:disabled")).toMatch(/opacity:\s*var\(--op-disabled\)/);
    expect(body(".mini-switch")).toMatch(/border-radius:\s*var\(--r-pill\)/);
  });
  it("on and off still differ under forced colours", () => {
    const forced = forcedColorsBlock();
    const set = (sel: string) => {
      const m = [...forced.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find((r) => (r[1] ?? "").trim() === sel);
      return present(m)[2] ?? "";
    };
    expect(set('.mini-switch[aria-checked="true"]')).toMatch(/background:\s*Highlight\b/);
    expect(set(".mini-switch .thumb")).toMatch(/background:\s*ButtonText\b/);
    expect(set('.mini-switch[aria-checked="true"] .thumb')).toMatch(/background:\s*HighlightText\b/);
  });
});
