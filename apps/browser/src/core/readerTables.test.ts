import { expect, it } from "vitest";
import { tableHtml, tableMarkdown, tableText } from "./readerTables";

const rows = [["Plan", "Price"], ["Pro | Team", "$20"], ["Free", "-5"], ["=HYPERLINK(\"x\")", "+cmd"], ["Short"]];

it("copies cells for a spreadsheet, and never a formula", () => {
  expect(tableText(rows)).toBe("Plan\tPrice\nPro | Team\t$20\nFree\t-5\n'=HYPERLINK(\"x\")\t'+cmd\nShort\t");
  expect(tableHtml(rows.slice(0, 2), true)).toBe("<table><thead><tr><th>Plan</th><th>Price</th></tr></thead><tbody><tr><td>Pro | Team</td><td>$20</td></tr></tbody></table>");
  expect(tableHtml([["<b>a</b>", "="]], false)).toBe("<table><tbody><tr><td>&lt;b&gt;a&lt;/b&gt;</td><td>'=</td></tr></tbody></table>");
});

it("writes a Markdown table, with an empty heading when the page has none", () => {
  expect(tableMarkdown(rows.slice(0, 2), true)).toEqual({ markdown: "| Plan | Price |\n| --- | --- |\n| Pro \\| Team | $20 |", cut: 0 });
  expect(tableMarkdown([["a", "b"]], false).markdown).toBe("|  |  |\n| --- | --- |\n| a | b |");
});

it("keeps whole rows only, and says how many did not fit", () => {
  const r = tableMarkdown(rows, true, 60);
  expect(r.markdown.split("\n")).toHaveLength(3);
  expect(r.cut).toBe(3);
});
