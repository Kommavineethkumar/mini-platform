// @vitest-environment happy-dom
// "Get a table from this page": the script run in a page, then what the Browser makes of its answer.
import { afterEach, describe, expect, it } from "vitest";
import { TABLE_LIMITS, readTables, type PageTables } from "./pageTables";
import { pageTablesScript } from "./pageTablesScript";

const read = (html: string): PageTables => {
  // happy-dom draws these as blocks; a browser does not.
  document.body.innerHTML = `<style>b, i { display: inline }</style>${html}`;
  const got = readTables(new Function(`return (${pageTablesScript()})`)());
  if (!got) throw new Error("not read");
  return got;
};
const one = (html: string) => {
  const { tables } = read(html);
  expect(tables).toHaveLength(1);
  const t = tables[0];
  if (!t) throw new Error("no table");
  return t;
};
afterEach(() => { document.body.innerHTML = ""; });

const row = (tag: string, ...c: string[]) => `<tr>${c.map((x) => `<${tag}>${x}</${tag}>`).join("")}</tr>`;
const plain = `<table><thead>${row("th", "Item", "Price")}</thead><tbody>${row("td", "Tea", "3.50")}${row("td", "Cake", "4.00")}</tbody></table>`;

describe("what is read", () => {
  it("reads the header, the rows and which columns are numbers", () => {
    expect(one(plain)).toMatchObject({ name: "Table 1", columns: ["Item", "Price"], header: true, rows: [["Tea", "3.50"], ["Cake", "4.00"]], numeric: [false, true] });
  });

  it("reads links and buttons as their words, keeps line breaks, and leaves out scripts and fields", () => {
    const t = one(`<table>${row("th", "Name", "<button>Where</button>", "Buy")}${row("td", `<a href="https://x.example/a">Ann <b>Lee</b></a><script>SECRET</script>`, "1 High St<br>Leeds<p>UK</p>", `<input value="SECRET"><textarea>SECRET</textarea>ok`)}</table>`);
    expect(t.columns).toEqual(["Name", "Where", "Buy"]);
    expect(t.rows).toEqual([["Ann Lee", "1 High St\nLeeds\nUK", "ok"]]);
  });

  it("leaves out hidden rows, columns and words", () => {
    const t = one(`<style>.x{display:none}.v{visibility:hidden}</style><table>
      <tr><th>A</th><th class="x">Hidden</th><th>B</th></tr>
      <tr><td><span class="x">0001</span>one</td><td class="x">h1</td><td>1<i class="v">9</i></td></tr>
      <tr class="x"><td>gone</td><td>h2</td><td>2</td></tr>
      <tr><td>three</td><td class="x">h3</td><td>3</td></tr></table>`);
    expect(t.columns).toEqual(["A", "B"]);
    expect(t.rows).toEqual([["one", "1"], ["three", "3"]]);
  });

  it("does not list a hidden table, or one that the page says is for layout", () => {
    expect(read(`<div style="display:none">${plain}</div><table role="presentation">${row("td", "a", "b")}${row("td", "c", "d")}</table>`).tables).toEqual([]);
  });

  it("skips a layout table and reads the table inside it", () => {
    const t = one(`<table><tr><td>menu</td><td>${plain}</td></tr><tr><td>foot</td><td>x</td></tr></table>`);
    expect(t.columns).toEqual(["Item", "Price"]);
  });

  it("keeps an inner table as part of its cell when the outer one is a table of facts", () => {
    const t = one(`<table>${row("th", "Day", "Shifts")}${row("td", "Mon", `<table>${row("td", "8", "Ann")}${row("td", "9", "Bo")}</table>`)}</table>`);
    // happy-dom does not say that a cell is a table cell, so only the words are checked here, not the space between them.
    expect(t.rows.map((r) => r.map((c) => c.replace(/\s+/g, " ")))).toEqual([["Mon", "8 Ann 9 Bo"]]);
  });

  it("uses a picture's description only where there are no words", () => {
    const t = one(`<table>${row("th", "Team", "Won")}${row("td", `<img alt="Badge"> Reds`, `<img alt="Yes">`)}</table>`);
    expect(t.rows).toEqual([["Reds", "Yes"]]);
  });

  it("does not let a note mark or a power change a number", () => {
    const t = one(`<table>${row("th", "Place", "People")}${row("td", `Leeds<sup><a href="#n1">[1]</a></sup>`, `10<sup>6</sup>`)}</table>`);
    expect(t.rows).toEqual([["Leeds", "10\u2076"]]);
  });

  it("takes the chosen option of a list, not every option", () => {
    expect(one(`<table>${row("th", "Item", "Size")}${row("td", "Shirt", "<select><option>S</option><option selected>M</option></select>")}</table>`).rows).toEqual([["Shirt", "M"]]);
  });
});

describe("its name", () => {
  it("is the caption, else a label, else the nearest heading above", () => {
    const t = (attr: string, cap = "") => plain.replace("<table>", `<table ${attr}>${cap}`);
    const names = read(`<h1>Shop</h1>${t("", "<caption>Drinks <b>today</b></caption>")}${t('aria-label="Food"')}<h3 id="l">Late menu</h3>${t('aria-labelledby="l"')}<nav><h2>Links</h2></nav>${t("")}`).tables.map((x) => x.name);
    expect(names).toEqual(["Drinks today", "Food", "Late menu", "Late menu (2)"]);
  });
});

describe("tables made of ARIA roles", () => {
  const cell = (r: string, t: string, more = "") => `<div role="${r}" ${more}>${t}</div>`;
  it("reads role=table", () => {
    const t = one(`<div role="table" aria-label="Trains"><div role="rowgroup"><div role="row">${cell("columnheader", "To")}${cell("columnheader", "At")}</div></div>
      <div role="rowgroup"><div role="row">${cell("rowheader", "York")}${cell("cell", "9:05")}</div><div role="row" style="display:none">${cell("cell", "x")}${cell("cell", "y")}</div></div></div>`);
    expect(t).toMatchObject({ name: "Trains", columns: ["To", "At"], rows: [["York", "9:05"]] });
  });

  it("joins a grid with frozen columns, sorts its rows, and says the page holds more", () => {
    const r = (n: number, ...c: string[]) => `<div role="row" aria-rowindex="${n}">${c.join("")}</div>`;
    const t = one(`<div role="grid" aria-rowcount="500">
      <div>${r(1, cell("columnheader", "Id", 'aria-colindex="1"'))}${r(3, cell("gridcell", "b", 'aria-colindex="1"'))}${r(2, cell("gridcell", "a", 'aria-colindex="1"'))}</div>
      <div>${r(1, cell("columnheader", "Sum", 'aria-colindex="7"'))}${r(2, cell("gridcell", "10", 'aria-colindex="7"'))}${r(3, cell("gridcell", "20", 'aria-colindex="7"'))}</div></div>`);
    expect(t).toMatchObject({ columns: ["Id", "Sum"], rows: [["a", "10"], ["b", "20"]], total: 500 });
  });
});

it("reads inside a web component's open shadow root", () => {
  document.body.innerHTML = `<x-prices></x-prices>`;
  const host = document.querySelector("x-prices") as HTMLElement;
  host.attachShadow({ mode: "open" }).innerHTML = plain;
  const got = readTables(new Function(`return (${pageTablesScript()})`)());
  expect(got?.tables.map((t) => t.columns)).toEqual([["Item", "Price"]]);
});

it("stops at its limits, says so, and leaves the page as it was", () => {
  const many = `<table>${row("th", "N", "Text")}${Array.from({ length: TABLE_LIMITS.rows + 50 }, (_, i) => row("td", String(i), "x")).join("")}</table>`;
  const got = read(many + plain.repeat(TABLE_LIMITS.tables + 2));
  expect(got.tables).toHaveLength(TABLE_LIMITS.tables);
  expect(got.more).toBe(3);
  expect(got.tables[0]?.rows).toHaveLength(TABLE_LIMITS.rows - 1);
  expect(got.tables[0]?.cut.rows).toBe(true);
  const long = one(`<table>${row("th", "A", "B")}${row("td", "é".repeat(TABLE_LIMITS.cell + 10), "x")}</table>`);
  expect(long.rows[0]?.[0]).toHaveLength(TABLE_LIMITS.cell);
  expect(long.cut.cells).toBe(true);
  const before = document.body.innerHTML;
  new Function(`return (${pageTablesScript()})`)();
  expect(document.body.innerHTML).toBe(before);
}, 30_000);

it("keeps the whole answer under what an engine sends back", () => {
  document.body.innerHTML = `<table>${row("th", "A", "B")}${Array.from({ length: 700 }, () => row("td", `"${"é".repeat(900)}`, "\\n")).join("")}</table>`.repeat(2);
  const raw = JSON.stringify(new Function(`return (${pageTablesScript()})`)());
  expect(new TextEncoder().encode(raw).length).toBeLessThan(1024 * 1024);
}, 30_000);
