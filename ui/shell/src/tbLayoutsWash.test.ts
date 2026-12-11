import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The pane-count buttons in the top band: the one that is on takes its hover and press as eased colours (the kit's .ib.mini-ib[data-active]
// does the same in tokens.css), not a gradient laid over its fill.
const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const body = (sel: string) => {
  const at = css.indexOf(`${sel} {`);
  expect(at, sel).toBeGreaterThanOrEqual(0);
  return css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at)).trim();
};

describe("the band's pane-count buttons", () => {
  it("hover and press mix the on fill toward the ink, 8% then 14%, and no rule paints a gradient", () => {
    expect(body('.tb-layouts .ib[data-on="1"]:hover:not(:disabled)')).toBe("background-color: var(--c-tab-sel-c, color-mix(in srgb, var(--sel), var(--ink) 8%));");
    expect(body('.tb-layouts .ib[data-on="1"]:active:not(:disabled)')).toBe("background-color: var(--c-tab-sel-c, color-mix(in srgb, var(--sel), var(--ink) 14%));");
    expect(css.indexOf('.tb-layouts .ib[data-on="1"]:active')).toBeGreaterThan(css.indexOf('.tb-layouts .ib[data-on="1"]:hover'));
    const rules = [...css.matchAll(/([^{}]*\.tb-layouts[^{}]*)\{([^{}]*)\}/g)];
    expect(rules.filter(([, , b]) => /background-image/.test(b ?? "")).map(([, s]) => s?.trim())).toEqual([]);
  });
});
