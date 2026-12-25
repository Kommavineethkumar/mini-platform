// @vitest-environment happy-dom
// A page's tables from its text, against the script that reads the same page when it is open: both have to give the same tables, or a
// table that is kept up to date would change by itself with the way the page was read.
import { afterEach, describe, expect, it } from "vitest";
import { readTables } from "./pageTables";
import { tablesOfHtml } from "./pageTablesHtml";
import { pageTablesScript } from "./pageTablesScript";

const ofText = (html: string) => (readTables(tablesOfHtml(html, "https://a.example/"))?.tables ?? []).map(({ seen: _s, ...t }) => t);
const ofPage = (html: string) => { document.body.innerHTML = `<style>b, i { display: inline }</style>${html}`; return (readTables(new Function(`return (${pageTablesScript()})`)())?.tables ?? []).map(({ seen: _s, ...t }) => t); };
afterEach(() => { document.body.innerHTML = ""; });
const row = (tag: string, ...c: string[]) => `<tr>${c.map((x) => `<${tag}>${x}</${tag}>`).join("")}</tr>`;
const plain = `<table><thead>${row("th", "Item", "Price")}</thead><tbody>${row("td", "Tea", "3.50")}${row("td", "Cake", "4.00")}</tbody></table>`;

const PAGES: Record<string, string> = {
  "a plain one": plain,
  "one with a caption": `<table><caption>Prices</caption><thead>${row("th", "Item", "Price")}</thead><tbody>${row("td", "Tea", "3.50")}</tbody><tfoot>${row("td", "All", "7.50")}</tfoot></table>`,
  "spans and two rows of names": `<table><tr><th rowspan="2">Team</th><th colspan="2">Home</th></tr>${row("th", "Won", "Lost")}<tr><td rowspan="2">Reds</td><td>1</td><td>2</td></tr>${row("td", "3", "4")}</table>`,
  "links, breaks, notes and powers": `<h2>Cities</h2><table>${row("th", "Name", "<button>Where</button>", "People")}${row("td", `<a href="/a">Ann <b>Lee</b></a><script>SECRET</script>`, "1 High St<br>Leeds", `10<sup>6</sup>`)}${row("td", "Bo", "York", `12<sup><a href="#n">[3]</a></sup>`)}</table>`,
  "what the page hides": `<table><tr><th>A</th><th style="display:none">Hidden</th><th>B</th></tr><tr><td><span style="display:none">0001</span>one</td><td style="display: none">h1</td><td>1</td></tr><tr style="display:none"><td>gone</td><td>h2</td><td>2</td></tr><tr><td>three</td><td style="display:none">h3</td><td>3</td></tr></table>`,
  "a layout table around one": `<table><tr><td>menu</td><td>${plain}</td></tr><tr><td>foot</td><td>x</td></tr></table>`,
  "one the page says is for layout": `<table role="presentation">${row("td", "a", "b")}${row("td", "c", "d")}</table>`,
  "names from headings, and two alike": `<h2>North</h2>${plain}<nav><h2>Menu</h2></nav>${plain}<h3>South</h3>${plain}`,
  "one drawn with roles": `<div role="grid" aria-label="Rates" aria-rowcount="90"><div role="row"><span role="columnheader">Money</span><span role="columnheader">Rate</span></div><div role="rowgroup"><div role="row"><span role="gridcell">USD</span><span role="gridcell">1.09</span></div><div role="row"><span role="gridcell">GBP</span><span role="gridcell">0.83</span></div></div></div>`,
  "pictures as words": `<table>${row("th", "Team", "Won")}${row("td", `<img alt="Ajax">`, "3")}${row("td", `<img alt="logo"> PSV`, "2")}</table>`,
  "no names": `<table>${row("td", "Open", "9:00")}${row("td", "Close", "17:00")}</table>`,
};
describe("the text of a page and the open page", () => {
  for (const [name, html] of Object.entries(PAGES)) it(`give the same tables: ${name}`, () => {
    const text = ofText(html);
    expect(text).toEqual(ofPage(html));
    expect(text.length > 0).toBe(!name.startsWith("one the page says"));
  });
});

it("reads cells and rows a page does not close", () => {
  expect(ofText("<table><tr><th>Item<th>Price<tr><td>Tea<td>3.50<tr><td>Cake<td>4.00</table>")).toMatchObject([{ columns: ["Item", "Price"], rows: [["Tea", "3.50"], ["Cake", "4.00"]] }]);
});
// happy-dom keeps the order of the page and shows what is `hidden`; a browser draws the foot last and hides that.
it("draws the foot last, and leaves out what is hidden", () => {
  expect(ofText(`<table><tfoot>${row("td", "All", "7.50")}</tfoot><thead>${row("th", "Item", "Price")}</thead><tbody>${row("td", "<i hidden>x</i>Tea", "3.50")}</tbody></table>`)).toMatchObject([{ columns: ["Item", "Price"], rows: [["Tea", "3.50"], ["All", "7.50"]] }]);
});
it("stays quick and bounded on a page made to be slow", () => {
  const from = Date.now(), deep = "<table><tr><td>".repeat(3000), long = `<table>${row("th", "A", "B")}${row("td", "x".repeat(50), "y").repeat(20_000)}</table>`;
  expect(ofText(deep)).toEqual([]);
  expect(ofText(long)[0]).toMatchObject({ rows: { length: 1999 }, cut: { rows: true } });
  expect(Date.now() - from).toBeLessThan(2500);
});
