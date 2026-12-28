// What twenty different apps in the soft look showed (docs/design/builder-app-kit.md): rules that keep amounts whole, buttons beside
// their title and the page from moving sideways.
import { describe, expect, it } from "vitest";
import { LOOK_CSS, SELECT_CSS } from "../src/core/app/kitLook";
import { appKitCss, blocksFor } from "../src/core/app/kit";

const css = LOOK_CSS.join("\n");
/** The declarations of the first rule whose selector starts with this. */
const rule = (start: string) => {
  const line = LOOK_CSS.find((r) => r.startsWith(start));
  return line ? line.slice(line.indexOf("{") + 1, line.lastIndexOf("}")) : "";
};

describe("the soft look, in twenty different apps", () => {
  it("figures of one width stand only in number columns and number fields", () => {
    const words = LOOK_CSS.find((r) => r.includes("font-variant-numeric:normal")) ?? "";
    expect(words).toContain("td:not(.cell-number)");
    expect(words).toContain(".field:not([type=number])");
    // `:where`, so that an app's own rule for its figures wins.
    expect(words).toMatch(/^:where\(/);
  });

  it("a big number in half a page is smaller than one that has the page", () => {
    const most = (r: string) => Number(/font-size:clamp\(\d+px,[\d.]+vw,(\d+)px\)/.exec(r)?.[1]);
    expect(most(rule(":is(.dash,.panes)>* .result.big>strong"))).toBeLessThan(most(rule(".result.big>strong")));
  });

  it("every select has one arrow, in a form block and beside it, and a list box has none", () => {
    expect(css).toContain(SELECT_CSS);
    expect(SELECT_CSS).toContain("select.field:where(:not([multiple],[size]))");
    expect(SELECT_CSS).toContain(":dir(rtl)");
    expect(blocksFor("fields({});")).toContain(JSON.stringify(SELECT_CSS).slice(1, -1));
    // Also in an app made in the days before the soft look.
    expect(appKitCss('<head><style data-mini-style="focus blue regular sans"></style></head>')).toContain(SELECT_CSS);
  });

  it("a picker is as wide as what is in it, and a view never wider than the page", () => {
    expect(rule("body .mk-pick{")).toContain("width:fit-content");
    expect(rule(":where(.page,.page section)>")).toBe("min-width:0");
  });

  it("on a narrow window the title gives way before a button, but not before a field", () => {
    const narrow = LOOK_CSS.find((r) => r.startsWith("@media (max-width:520px)")) ?? "";
    expect(narrow).toContain("header.toolbar>.grow{flex-basis:auto}");
    expect(narrow).toContain("header.toolbar:not(:has(.field))>.grow{flex-basis:min-content}");
  });
});
