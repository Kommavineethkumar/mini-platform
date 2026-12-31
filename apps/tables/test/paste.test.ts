// @vitest-environment happy-dom
// What is on the clipboard, read as a table, and what another app may hand over.
import { describe, expect, it } from "vitest";
import { MAX, readGiven, readMade } from "../src/made";
import { markdown } from "../src/out/files";
import type { OutSheet } from "../src/out/sheets";
import { readPasted } from "../src/paste";
import { pasted } from "../src/parts";

const read = (plain: string, html = "") => readPasted(plain, html, pasted);
describe("cells from the clipboard", () => {
  it("are read from the text, with the first line as names where it reads as names", () => {
    expect(read("Name\tCost\nTea\t4\n")).toEqual({ columns: ["Name", "Cost"], rows: [["Tea", "4"]] });
    expect(read("1\t2\n3\t4")).toEqual({ columns: ["", ""], rows: [["1", "2"], ["3", "4"]] });
    expect(read("tea\ncake\npear")).toEqual({ columns: [""], rows: [["tea"], ["cake"], ["pear"]] });
    expect(read("My list\t\nName\tCost\nTea\t4\nCake\t5")).toMatchObject({ title: "My list", columns: ["Name", "Cost"] });
    // A title may stand in two cells, and both are kept.
    expect(read("Sales\t2026\t\t\t\nName\tQty\tPrice\tCost\tShop\nTea\t1\t2\t3\tA\nJam\t2\t3\t4\tB")?.title).toBe("Sales 2026");
    expect(read(" \n")).toBeNull();
  });
  it("are read from lines with commas or semicolons, but sentences stay whole", () => {
    expect(read('Name,Cost\nTea,4\n"Cake, large",5\n')).toEqual({ columns: ["Name", "Cost"], rows: [["Tea", "4"], ["Cake, large", "5"]] });
    expect(read("Name;Cost\nTea;4,50")).toEqual({ columns: ["Name", "Cost"], rows: [["Tea", "4,50"]] });
    expect(read("Dear Ann,\nThanks, it came")?.columns).toHaveLength(1);
    expect(read("Tea, green\nCake\nPear, ripe, red")?.columns).toHaveLength(1);
  });
  it("are read from a copied page when its text has no cells, and nothing in it runs", () => {
    const html = '<table><tr><th>Name</th><th colspan="2">Cost</th></tr><tr><td>Tea<script>window.ran = 1</script></td><td><a href="http://x">4<br>5</a></td><td><img src=x onerror="window.ran=1">6</td></tr></table>';
    expect(read("Name Cost", html)?.columns).toEqual(["Name", "Cost", ""]);
    expect((window as { ran?: number }).ran).toBeUndefined();
  });
});
describe("a large or an uneven table from the clipboard", () => {
  it("is read whole, or not at all with a word why", () => {
    const line = "1\t2\t3\t4\t5\t6\t7\t8\t9\t10", made = read(Array.from({ length: 30_000 }, () => line).join("\n"));
    expect([made?.rows.length, made?.rows.at(-1)]).toEqual([30_000, line.split("\t")]);
    expect(() => read("1\t2\n".repeat(60_000))).toThrow("That is too much to paste at once. Save it as a CSV file, then open that file.");
  });
  it("keeps every cell under its own heading where one goes over several rows", () => {
    const html = '<table><tr><th>City</th><th>Year</th><th>People</th></tr><tr><td rowspan="2">Rome</td><td>2024</td><td>10</td></tr><tr><td>2025</td><td>11</td></tr><tr><td>Oslo</td><td rowspan="2">2025</td><td>7</td></tr><tr><td>Bern</td><td>5</td></tr></table>';
    expect(read("City\tYear\tPeople\nRome\t2024\t10\n2025\t11\nOslo\t2025\t7\nBern\t5", html)).toEqual({ columns: ["City", "Year", "People"], rows: [["Rome", "2024", "10"], ["", "2025", "11"], ["Oslo", "2025", "7"], ["Bern", "", "5"]] });
  });
});
describe("a table written in Markdown", () => {
  it("is read as the table it is, the way Tables itself writes one too", () => {
    expect(read("| Name | Qty |\n|---|---:|\n| Tea, green | 5 |\n| Jam |  |\n")).toEqual({ columns: ["Name", "Qty"], rows: [["Tea, green", "5"], ["Jam", ""]] });
    expect(read("Name | Code\n--- | :-:\n**Total** | a\\|b<br>007")).toEqual({ columns: ["Name", "Code"], rows: [["Total", "a|b\n007"]] });
    const odd = [["What", "Note"], ["a|b \\", "*x* _y_ <br> [z]\nnext"]], sheet = { columns: odd[0].map((name) => ({ name, kind: "text" })), rows: 1, text: (_r: number, c: number) => odd[1][c] };
    expect(read(markdown(sheet as unknown as OutSheet))).toEqual({ columns: odd[0], rows: [odd[1]] });
    expect(read("A | B\n- | -\nx | C:\\")?.rows).toEqual([["x", "C:\\"]]);
    expect(read("| A |\n| - |\n| C:\\\\ |")).toEqual({ columns: ["A"], rows: [["C:\\"]] });
  });
  it("stays as it was written where other words stand around it", () => {
    expect(read("Here it is:\n| Name | Qty |\n|---|---|\n| Tea | 5 |")?.rows).toHaveLength(4);
    expect(read("a|b\n1|2\n3|4")?.columns).toEqual([""]);
    expect(read("| Name | Qty |\n|---|---|\n| Tea | 5 | 6 |")?.columns).toEqual([""]);
  });
});
describe("a cell of several lines", () => {
  const html = "<table><tr><th>Item</th><th>Notes</th></tr><tr><td>Tea</td><td><p>Loose leaf</p><p>Ask Ann</p></td></tr><tr><td>Jam</td><td>red<br>sweet</td></tr></table>";
  const made = { columns: ["Item", "Notes"], rows: [["Tea", "Loose leaf\nAsk Ann"], ["Jam", "red\nsweet"]] };
  it("stays one cell when it is copied from a page, whose text tears it into rows", () => {
    expect(read("Item\tNotes\nTea\t\nLoose leaf\n\nAsk Ann\n\nJam\tred\nsweet", html)).toEqual(made);
    expect(read("Item Notes", html)).toEqual(made);
  });
  it("is read from the text of a spreadsheet, as it was written there", () => {
    expect(read('Item\tNotes\nTea\t"Loose  leaf\nAsk Ann"\nJam\t"red\nsweet"\n', html)?.rows[0]).toEqual(["Tea", "Loose  leaf\nAsk Ann"]);
  });
});
describe("a table handed over", () => {
  it("is cut to text of a size, and its address to a site", () => {
    const m = readGiven({ name: " A\n b ", columns: ["x\u0000", 3], rows: [["1", null, "extra"], [{ a: 1 }]], source: { url: "javascript:alert(1)", title: "T", at: -5, part: true } }, 1000);
    expect(m).toEqual({ name: "A b", at: 1000, columns: ["x", "3"], rows: [["1", ""], ["", ""]], source: { title: "T", site: "", at: 1000, part: true } });
    expect(readMade({ ...m, key: "abcd1234" })).toEqual({ ...m, key: "abcd1234" });
    expect(readMade({ ...m, key: "../x" })).toBeNull();
  });
  it("says so when it is too big", () => {
    expect(() => readGiven({ columns: ["a"], rows: Array(MAX.rows + 1).fill(["1"]) }, 1)).toThrow(/too big/);
    expect(() => readGiven(null, 1)).toThrow(/could not be read/);
  });
});
