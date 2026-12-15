// @vitest-environment happy-dom
// The checkbox and radio: the box's fill and ring are .mini-check / .mini-radio class rules in tokens.css that ease on hover and press.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Checkbox, Radio } from "./index";

/** Narrows a lookup the test has already established; throws rather than letting `null` flow on. */
const present = <T,>(value: T): NonNullable<T> => {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value as NonNullable<T>;
};

const tokens = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "tokens.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The state rules: every rule outside an at-rule whose selector mentions .mini-check or .mini-radio, except the reduced-motion forms. */
function rulesOf(): { sel: string; body: string }[] {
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
        if (!sel.startsWith("@") && !sel.startsWith(":root") && /\.mini-(check|radio)/.test(sel)) out.push({ sel: sel.replace(/\s+/g, " "), body });
        start = i + 1;
      }
    }
  }
  return out;
}
const rules = rulesOf();
const body = (sel: string) => rules.filter((r) => r.sel.split(",").map((s) => s.trim()).includes(sel)).map((r) => r.body).join(";");
/** The text of the (forced-colors: active) block that holds the checkbox and radio rules. */
function forcedColorsBlock(): string {
  const blocks = [...tokens.matchAll(/@media \(forced-colors: active\) \{([\s\S]*?)\n\}/g)].map((m) => present(m[1]));
  return blocks.filter((b) => b.includes(".mini-check")).join("\n");
}

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); });
const mount = (ui: preact.ComponentChild) => { act(() => { render(ui, root); }); return { container: root }; };

describe("Checkbox and Radio", () => {
  it("the box's fill and ring are not inline", () => {
    const box = present(mount(<Checkbox checked label="a" />).container.querySelector<HTMLElement>(".box"));
    expect(box.style.background).toBe(""); expect(box.style.boxShadow).toBe("");
    expect(box.hasAttribute("data-checked")).toBe(true);
  });
  it("the radio's ring is not inline either, and it marks itself when checked", () => {
    const on = present(mount(<Radio checked label="a" />).container.querySelector<HTMLElement>(".box"));
    expect(on.style.boxShadow).toBe(""); expect(on.hasAttribute("data-checked")).toBe(true);
    const off = present(mount(<Radio checked={false} label="a" />).container.querySelector<HTMLElement>(".box"));
    expect(off.style.boxShadow).toBe(""); expect(off.hasAttribute("data-checked")).toBe(false);
  });
  it("a disabled checkbox marks its label and uses the token", () => {
    const l = present(mount(<Checkbox checked={false} label="a" disabled />).container.querySelector<HTMLElement>("label"));
    expect(l.classList.contains("disabled")).toBe(true); expect(l.style.opacity).toBe("");
    expect(body(".mini-check.disabled")).toMatch(/opacity:\s*var\(--op-disabled\)/);
  });
  it("a disabled radio marks its label, disables its input and uses the token", () => {
    const l = present(mount(<Radio checked={false} label="a" disabled />).container.querySelector<HTMLElement>("label"));
    expect(l.classList.contains("disabled")).toBe(true); expect(l.style.opacity).toBe("");
    expect(present(l.querySelector<HTMLInputElement>('input[type="radio"]')).disabled).toBe(true);
    expect(body(".mini-radio.disabled")).toMatch(/opacity:\s*var\(--op-disabled\)/);
  });
  it("an enabled radio is not marked disabled", () => {
    const l = present(mount(<Radio checked={false} label="a" />).container.querySelector<HTMLElement>("label"));
    expect(l.classList.contains("disabled")).toBe(false);
    expect(present(l.querySelector<HTMLInputElement>("input")).disabled).toBe(false);
  });
  it("an enabled checkbox is not marked disabled", () => {
    const l = present(mount(<Checkbox checked={false} label="a" />).container.querySelector("label"));
    expect(l.classList.contains("disabled")).toBe(false);
  });
  it.each([".mini-check", ".mini-radio"])("%s has hover and press for unchecked and checked, off when disabled", (c) => {
    for (const s of [`${c}:not(.disabled):hover .box`, `${c}:not(.disabled):active .box`,
      `${c}:not(.disabled):hover .box[data-checked]`, `${c}:not(.disabled):active .box[data-checked]`])
      expect(body(s)).toMatch(/box-shadow|background-color/);
  });
  it.each([".mini-check", ".mini-radio"])("%s unchecked: hover darkens the ring, press adds the press fill", (c) => {
    const hover = body(`${c}:not(.disabled):hover .box`);
    const press = body(`${c}:not(.disabled):active .box`);
    expect(hover).toMatch(/box-shadow:\s*inset 0 0 0 1\.5px var\(--muted\)/);
    expect(hover).not.toMatch(/background-color/);
    expect(press).toMatch(/box-shadow:\s*inset 0 0 0 1\.5px var\(--muted\)/);
    expect(press).toMatch(/background-color:\s*var\(--press\)/);
    expect(press).not.toBe(hover);
  });
  it("checked: the press is a deeper mix than the hover (8 then 16 percent), for the box and for the dot", () => {
    const check = [body(".mini-check:not(.disabled):hover .box[data-checked]"), body(".mini-check:not(.disabled):active .box[data-checked]")];
    expect(check[0]).toMatch(/background-color:\s*color-mix\(in srgb, var\(--accent-fill\), #000 8%\)/);
    expect(check[1]).toMatch(/background-color:\s*color-mix\(in srgb, var\(--accent-fill\), #000 16%\)/);
    const radio = [body(".mini-radio:not(.disabled):hover .box[data-checked]"), body(".mini-radio:not(.disabled):active .box[data-checked]")];
    expect(radio[0]).toMatch(/box-shadow:\s*inset 0 0 0 5px color-mix\(in srgb, var\(--accent\), #000 8%\)/);
    expect(radio[1]).toMatch(/box-shadow:\s*inset 0 0 0 5px color-mix\(in srgb, var\(--accent\), #000 16%\)/);
  });
  it("the box eases its colour at the kit's durations", () => {
    expect(body(".mini-check > .box")).toMatch(/transition:[^;]*background-color var\(--dur-fast\)[^;]*box-shadow var\(--dur-fast\)/);
    expect(body(".mini-radio > .box")).toMatch(/transition:[^;]*box-shadow var\(--dur-base\)/);
  });
  it("no state is a background-image, a filter or !important", () => {
    for (const r of rules) expect(r.body, r.sel).not.toMatch(/background-image|filter\s*:|!important/);
  });
  it("checked and unchecked still differ under forced colours", () => {
    expect(forcedColorsBlock()).toMatch(/\.mini-check \.box\[data-checked\]\s*\{[^}]*background:\s*Highlight\b[^}]*color:\s*HighlightText\b/);
    expect(forcedColorsBlock()).toMatch(/\.mini-radio \.box\[data-checked\]\s*\{[^}]*box-shadow:\s*inset 0 0 0 5px Highlight\b/);
  });
});
