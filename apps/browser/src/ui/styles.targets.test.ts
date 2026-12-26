import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Narrows a lookup the test has already established; throws rather than letting `null` flow on. */
const present = <T,>(value: T): NonNullable<T> => {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value as NonNullable<T>;
};

const css = readFileSync("src/ui/styles.css", "utf8");

describe("toolbar hit targets and narrow bar", () => {
  it("the site-information button is at least 24px", () => {
    const rule = present(/^\.omni-ind \{[^}]*\}/m.exec(css))[0];
    expect(rule).toMatch(/min-width: 24px/);
    expect(rule).toMatch(/height: 24px/);
  });
  it("toast and engine-progress buttons are at least 24px high", () => {
    expect(/^\.quiet-toast button \{[^}]*height: 24px/m.test(css)).toBe(true);
    expect(/^\.engine-progress button \{[^}]*min-height: 24px/m.test(css)).toBe(true);
  });
  it("History and Bookmarks row links are at least 24px high", () => {
    expect(/^\.hist-row \.lnk \{[^}]*min-height: 24px/m.test(css)).toBe(true);
  });
  it("on a narrow bar the profile and engine chips shrink to icons so the address keeps room", () => {
    const narrow = css.slice(css.indexOf("@media (max-width: 520px)"));
    expect(narrow).toMatch(/\.br-bar \.id-chip \.id-name \{ display: none; \}/);
    expect(narrow).toMatch(/\.br-bar \.eng-chip \{[^}]*min-width: 28px/);
  });
  it("on a narrow bar Not secure is its warning mark alone, and the file has no selector left without its rule", () => {
    const narrow = css.slice(css.indexOf("@media (max-width: 520px)"));
    expect(narrow).toMatch(/^ {2}\.omni-warn \{ display: none; \}/m);
    expect(css).not.toMatch(/,[ \t]*\/\*/);
  });
});

describe("list row controls rest hidden", () => {
  it("fades them with opacity, not display, so Tab still reaches them", () => {
    const rule = present(/^\.row-acts \{[^}]*\}/m.exec(css))[0];
    expect(rule).toMatch(/opacity: 0/);
    expect(rule).not.toMatch(/display: none|visibility: hidden/);
  });
  it("shows them on hover or keyboard focus in history, download and bookmark folder rows", () => {
    expect(css).toMatch(/^:is\(\.hist-row, \.dl-row, \.bm-folder\):is\(:hover, :focus-within\) \.row-acts \{ opacity: 1; \}/m);
  });
  it("always shows them on screens without hover", () => {
    expect(css).toMatch(/@media \(hover: none\) \{ \.row-acts \{ opacity: 1; \} \}/);
  });
});

describe("Bookmarks in a narrow pane", () => {
  it("gives the results the full pane and lets the folder toolbar wrap without hiding controls", () => {
    expect(css).toMatch(/^\.bm-manager \{[^}]*container: bookmark-manager \/ inline-size/m);
    const narrow = present(/@container bookmark-manager \(max-width: 49\.25em\) \{([\s\S]*?)^\}/m.exec(css))[1];
    expect(narrow).toMatch(/\.bm-layout \{[^}]*flex-direction: column/);
    expect(narrow).toMatch(/\.bm-tools \{[^}]*flex-wrap: wrap/);
    expect(narrow).not.toMatch(/display: none|visibility: hidden/);
  });
});

it("a narrow find bar gives why it found nothing a line of its own, not three words of it", () => {
  const rule = present(/^ {2}\.find-bar > \.find-msg \{[^}]*\}/m.exec(css))[0];
  expect(rule).toMatch(/flex: 1 0 100%/);
  expect(rule).toMatch(/white-space: normal/);
});
