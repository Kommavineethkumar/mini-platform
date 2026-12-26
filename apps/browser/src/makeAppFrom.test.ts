import { makeAppRequest } from "@mini/sdk";
import { describe, expect, it } from "vitest";
import type { PageTable } from "./core/pageTables";
import { pageSeed } from "./makeAppFrom";

const URL_ = "https://www.harbour.example/ferries?line=2";
const table = (over: Partial<PageTable> = {}): PageTable => ({
  name: "Ferries", header: true, columns: ["Boat", "Seats", "Pier", "Site"], numeric: [false, true, false, false],
  rows: [["Tern", "120", "North", "https://tern.example"], ["Gull", "80", "South", "https://gull.example"], ["Skua", "95", "North", ""]],
  cut: { rows: false, cols: false, cells: false }, seen: 1, ...over,
});

describe("a page for Builder", () => {
  it("says when the page had more rows than were read", () => {
    const rows = Array.from({ length: 9 }, (_, i) => [`Boat ${i}`, `${i}`, "North", ""]);
    const sheet = (cut: { rows: boolean; cols: boolean; cells: boolean }) => { const { data } = makeAppRequest(pageSeed({ url: URL_, title: "Ferries", text: "Boat", tables: [table({ rows, cut })], more: 0 })); return [data.sheet?.rows.length, data.sheet?.part, data.sheet?.wide, data.table?.rows.length]; };
    expect(sheet({ rows: true, cols: false, cells: false })).toEqual([9, true, undefined, 5]);
    expect(sheet({ rows: false, cols: false, cells: false })).toEqual([9, undefined, undefined, 5]);
  });
  it("sends the selected words alone, whatever else the page holds", () => {
    expect(pageSeed({ url: URL_, title: "Ferries", selection: " The first boat leaves at six. ", text: "All of it", tables: [table()] }))
      .toEqual({ kind: "page", title: "Ferries", text: "The first boat leaves at six.", back: { view: "main", params: { url: URL_ } } });
  });
  it("sends what the page says", () => {
    expect(pageSeed({ url: URL_, title: "Ferries", selection: "", text: "Boats and piers", tables: [], more: 0 })).toMatchObject({ text: "Boats and piers" });
  });
  it("names a page by its title and site when it says nothing or could not be read, never by its raw address", () => {
    const seed = pageSeed({ url: `${URL_}&token=abc`, title: `${URL_}&token=abc` });
    expect(seed).toEqual({ kind: "page", title: "harbour.example", text: "A page on harbour.example.", back: { view: "main", params: { url: URL_ } } });
    expect(pageSeed({ url: URL_, title: "Ferries", text: " \n" })).toMatchObject({ title: "Ferries", text: "A page on harbour.example." });
  });
  it("takes a name, a password, session fields and the part after # out of the way back", () => {
    const back = (url: string) => pageSeed({ url, title: "T", text: "x" }).back;
    expect(back("https://me:pw@harbour.example/a?id=4&sid=123&access_token=zz#key=9")).toEqual({ view: "main", params: { url: "https://harbour.example/a?id=4" } });
    expect(back("mini://history")).toBeUndefined();
  });
  it("sends the page's one table alone, with what each column holds, and every row counted", () => {
    const rows = Array.from({ length: 9 }, (_, i) => [`Boat ${i}`, `${i}`, i % 2 ? "North" : "South", "https://b.example"]);
    const seed = pageSeed({ url: URL_, title: "Ferries", text: "Menu Boat Seats Pier Site Tern", tables: [table({ rows })], more: 0 });
    expect(seed.text).toBeUndefined();
    expect(seed.table).toEqual({ rows, count: 9, columns: [
      { name: "Boat", type: "text" }, { name: "Seats", type: "number" }, { name: "Pier", type: "choice", choices: ["South", "North"] }, { name: "Site", type: "link" },
    ] });
    // The SDK shows its first rows and sends the whole beside them: nothing in it is over a limit.
    expect(makeAppRequest(seed).data).toMatchObject({ table: { rows: rows.slice(0, 5), count: 9 }, sheet: seed.table, back: seed.back });
    expect(pageSeed({ url: URL_, text: "x", tables: [table({ total: 400 })] }).table?.count).toBe(400);
  });
  it("sends the text when the tables are not what the page is", () => {
    const text = (over: { tables: PageTable[]; more?: number; text?: string }) => { const s = pageSeed({ url: URL_, title: "T", text: "Boats", ...over }); expect(s.table).toBeUndefined(); return s.text; };
    expect(text({ tables: [table(), table()] })).toBe("Boats");
    expect(text({ tables: [table()], more: 1 })).toBe("Boats");
    expect(text({ tables: [table({ header: false })] })).toBe("Boats");
    expect(text({ tables: [table({ rows: [["Tern", "1", "North", ""]] })] })).toBe("Boats");
    const long = "A long article about ferries. ".repeat(40);
    expect(text({ tables: [table()], text: long })).toBe(long.trim());
  });
});
