// @vitest-environment happy-dom
// The shared plumbing every declutter change leans on: one More… fold rule for long menus, and quiet.css, which hides
// secondary controls at rest until hover or focus (always shown on a touch screen) and draws quiet counts and dots.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { MENU_BUDGET, MORE_LABEL, folds, useMoreFold } from "./menuFold";

const HERE = dirname(fileURLToPath(import.meta.url));
const CSS = readFileSync(join(HERE, "quiet.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const TOKENS = readFileSync(join(HERE, "..", "..", "..", "kit", "src", "tokens.css"), "utf8");
const MAIN = readFileSync(join(HERE, "..", "main.tsx"), "utf8");

describe("folds", () => {
  it("keeps about 10 rows and folds only when more than one row would wait", () => {
    expect(MENU_BUDGET).toBe(10);
    expect(MORE_LABEL).toBe("More…");
    expect(folds(9, 1)).toBe(false);
    expect(folds(9, 3)).toBe(true);
    expect(folds(6, 4)).toBe(false);
    expect(folds(10, 1)).toBe(false);
  });
});

describe("useMoreFold", () => {
  let root: HTMLElement;
  let state: [boolean, () => void];
  function Probe({ menuOpen }: { menuOpen?: boolean }) {
    state = useMoreFold(menuOpen);
    return null;
  }
  const probe = (menuOpen?: boolean) => h(Probe, { menuOpen });
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { render(null, root); root.remove(); });

  it("starts folded and reveals the rest", () => {
    act(() => render(probe(), root));
    expect(state[0]).toBe(false);
    act(() => state[1]());
    expect(state[0]).toBe(true);
  });

  it("folds again when the menu inside it closes and opens", () => {
    act(() => render(probe(), root));
    act(() => state[1]());
    act(() => render(null, root));
    act(() => render(probe(), root));
    expect(state[0]).toBe(false);
  });

  it("folds again when its opener's menu closes", () => {
    act(() => render(probe(true), root));
    act(() => state[1]());
    expect(state[0]).toBe(true);
    act(() => render(probe(false), root));
    expect(state[0]).toBe(false);
    act(() => render(probe(true), root));
    expect(state[0]).toBe(false);
  });
});

describe("quiet.css", () => {
  it("is imported once from main.tsx, right after sidebar.css", () => {
    expect(MAIN.match(/import "\.\/frame\/quiet\.css";/g)).toHaveLength(1);
    expect(MAIN).toContain('import "./sidebar.css";\nimport "./frame/quiet.css";');
  });

  it("has no pointer or hover media query: the kit's data-pointer attribute does that job", () => {
    expect(CSS).not.toMatch(/@media[^{]*\(\s*pointer/);
    expect(CSS).not.toMatch(/@media[^{]*\(\s*(any-)?hover/);
    expect(CSS).toMatch(/:root:not\(\[data-pointer="fine"\]\) \[data-rest="hover"\]/);
  });

  it("stops the fade for reduced motion", () => {
    expect(CSS).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ \[data-rest="hover"\] \{ transition: none; \} \}/);
  });

  it("keeps secondary controls in the layout: it only fades them, never removes or pins them", () => {
    expect(CSS).not.toMatch(/display:\s*none|visibility:\s*hidden|position:\s*fixed/);
  });

  it("uses kit tokens only: no literal colours, and every token it reads exists", () => {
    expect(CSS).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|oklch\(|color-mix\(/i);
    for (const [, prop, value] of CSS.matchAll(/([a-z-]+):\s*([^;{}]+);/g)) {
      if (/color|background|border-radius|font-size|font-weight|transition/.test(prop) && value.trim() !== "none") expect(value, prop).toMatch(/var\(--/);
    }
    for (const [, name] of CSS.matchAll(/var\((--[\w-]+)\)/g)) expect(TOKENS, name).toContain(`${name}:`);
  });
});
