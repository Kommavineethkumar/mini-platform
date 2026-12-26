import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { unreadable } from "../../../ui/kit/src/testing/readableText";

const css = readFileSync("src/styles.css", "utf8");

describe("Terminal text and states read", () => {
  it("no rule draws text in a fill colour or dims it under 4.5:1", () => {
    expect(unreadable("src")).toEqual([]);
  });
  it("the pressed half of Terminal | Chat sits on a themed fill, so its ink reads in dark", () => {
    expect(css).toMatch(/\.viewswitch button\[aria-pressed="true"\] \{ background: var\(--pill\); color: var\(--ink\)/);
  });
  it("a tab's dot has a shape for each state, not only a colour", () => {
    expect(css).toMatch(/\.failed \.dot \{ background: var\(--danger\); border-radius: 0; \}/);
    expect(css).toMatch(/\.srow\.waiting\) \.dot \{[^}]*border-radius: 0; transform: rotate\(45deg\)/);
    expect(css).toMatch(/\.ended \.dot \{ box-sizing: border-box; background: transparent; border: var\(--bw-md\) solid/);
  });
  it("forced colours redraw the marks that are only a fill, after the rules they replace", () => {
    const forced = css.lastIndexOf("@media (forced-colors: active)");
    expect(css.slice(forced)).toMatch(/\.tstat:is\(\.working, \.waiting\)::before/);
    expect(forced).toBeGreaterThan(css.indexOf(".chat-dots i { width"));
  });
  it("links in a reply are underlined, not marked by colour alone", () => {
    expect(readFileSync("src/chatMarkdown.css", "utf8")).toMatch(/\.md a \{[^}]*text-decoration: underline/);
  });
});
