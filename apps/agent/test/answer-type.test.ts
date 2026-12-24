// How an answer is set: steps between its headings, more space over a heading than under it, and Copy kept in reach.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync(new URL("../src/ui/agent.css", import.meta.url), "utf8");
const rule = (selector: string) => {
  const at = css.indexOf(`\n${selector} {`);
  return at < 0 ? "" : css.slice(at, css.indexOf("}", at));
};

it("sets headings apart from the words above them, except at the start of an answer", () => {
  expect(rule(".md-h")).toContain("margin: var(--sp-6) 0 var(--sp-2)");
  expect(rule(".md > .md-h:first-child, .md-h + .md-h")).toContain("margin-top: 0");
  expect(css).toContain(".md-h1 { font-size: var(--fs-head); } .md-h2 { font-size: var(--fs-lg); }");
});

it("keeps a code block's Copy at the top edge while its code goes by", () => {
  expect(rule(".md-pre-tools")).toContain("position: sticky; top: var(--sp-6)");
  // Sticky needs the block itself not to scroll or clip: only the code inside it does.
  expect(rule(".md-pre-wrap")).not.toContain("overflow");
});
