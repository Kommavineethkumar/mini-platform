// @vitest-environment happy-dom
// "Copy table" text: a table on screen becomes tab-separated rows a spreadsheet pastes as cells (ui/tableText.ts).
import { describe, expect, it } from "vitest";
import { cellText, tableTsv } from "../src/ui/tableText";

const table = (html: string) => {
  const el = document.createElement("div");
  el.innerHTML = `<table>${html}</table>`;
  return el.querySelector("table") as HTMLTableElement;
};
const cell = (html: string) => cellText(table(`<tr><td>${html}</td></tr>`).querySelector("td") as HTMLElement);

describe("cellText", () => {
  it("reads plain and marked-up text", () => {
    expect(cell("a <strong>b</strong> <code>c</code>")).toBe("a b c");
  });
  it("turns a break into a new line", () => {
    expect(cell("a<br>b")).toBe("a\nb");
  });
  it("puts each list item on its own line, numbered when ordered", () => {
    expect(cell("<ul><li>x</li><li>y</li></ul>")).toBe("• x\n• y");
    expect(cell("<ol><li>x</li><li>y</li></ol>")).toBe("1. x\n2. y");
    expect(cell('<ol start="3"><li>x</li></ol>')).toBe("3. x");
  });
  it("keeps text around a list on separate lines", () => {
    expect(cell("Intro<br><ul><li>x</li></ul>after")).toBe("Intro\n• x\nafter");
  });
  it("collapses runs of spaces and tabs and trims each line", () => {
    expect(cell("a \t  b<br>  c  ")).toBe("a b\nc");
  });
});

describe("tableTsv", () => {
  it("joins cells with tabs and rows with newlines, head first, no trailing newline", () => {
    expect(tableTsv(table("<thead><tr><th>Item</th><th>Qty</th></tr></thead><tbody><tr><td>Apple</td><td>3</td></tr><tr><td>Pear</td><td>5</td></tr></tbody>"))).toBe("Item\tQty\nApple\t3\nPear\t5");
  });
  it("copies the header line of a table with no rows", () => {
    expect(tableTsv(table("<thead><tr><th>A</th><th>B</th></tr></thead><tbody></tbody>"))).toBe("A\tB");
  });
  it("keeps an empty cell as an empty field", () => {
    expect(tableTsv(table("<tr><td>a</td><td></td><td>c</td></tr>"))).toBe("a\t\tc");
  });
  it("quotes a cell with a line break or a quote mark, doubling inner quotes", () => {
    expect(tableTsv(table("<tr><td>a<br>b</td><td>say &quot;hi&quot;</td></tr>"))).toBe('"a\nb"\t"say ""hi"""');
  });
  it("prefixes an apostrophe on cells a spreadsheet would read as a formula", () => {
    expect(tableTsv(table("<tr><td>=SUM(1)</td><td>@x</td><td>+a</td><td>-b</td></tr>"))).toBe("'=SUM(1)\t'@x\t'+a\t'-b");
  });
  it("guards text that only starts like a number", () => {
    expect(tableTsv(table("<tr><td>-2+3+cmd|' /C calc'!A0</td><td>+1-1</td><td>-5 apples</td></tr>"))).toBe("'-2+3+cmd|' /C calc'!A0\t'+1-1\t'-5 apples");
  });
  it("leaves numbers and bullets alone", () => {
    expect(tableTsv(table("<tr><td>-5</td><td>+3</td><td>-.5</td><td>-1,200.5</td><td>+2e3</td><td>-</td><td><ul><li>x</li></ul></td></tr>"))).toBe("-5\t+3\t-.5\t-1,200.5\t+2e3\t-\t• x");
  });
  it("applies the formula guard before quoting", () => {
    expect(tableTsv(table("<tr><td>=a<br>b</td></tr>"))).toBe("\"'=a\nb\"");
  });
});
