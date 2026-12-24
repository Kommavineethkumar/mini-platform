// linux.css: the shell's own Linux rules. They must never reach another platform, and must not outrank a frame or a theme pack.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const css = read("./linux.css");

describe("the shell's Linux rules", () => {
  it("scopes every rule to the Linux platform mark", () => {
    const selectors = [...css.matchAll(/(^|[{};])\s*([^{};@]+)\{/g)].map((m) => (m[2] ?? "").trim()).filter(Boolean);
    expect(selectors.length).toBeGreaterThan(5);
    for (const s of selectors) for (const one of s.split(/,(?![^()]*\))/)) expect(one).toContain('[data-platform="linux"]');
  });

  it("is imported after the shell's other sheets", () => {
    const sheets = [...readFileSync(new URL("../main.tsx", import.meta.url), "utf8").matchAll(/^import "\.\/(.+\.css)";/gm)].map((m) => m[1]);
    expect(sheets.at(-1)).toBe("frame/linux.css");
  });

  it("gives a selected tab a whole-pixel ring no stronger in the cascade than the one it replaces", () => {
    expect(css).toMatch(/^ {2}:where\(:root\[data-platform="linux"\][^{]*\) \.sidebar \{ --sb-selshadow: inset 0 0 0 1px/m);
    expect(css).toMatch(/^ {2}\.dark:where\(:root\[data-platform="linux"\][^{]*\) \.sidebar \{ --sb-selshadow: inset 0 0 0 1px/m);
    expect(css).not.toMatch(/0 0 0 \.5px/);
  });

  it("takes the main window's page card off a window of its own, whose bar it covered", () => {
    expect(read("../styles.css")).toMatch(/\.shell::before \{[^}]*position: absolute/); // the card this undoes
    expect(css).toMatch(/\.pop\.shell::before \{ display: none; \}/);
  });
});
