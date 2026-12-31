// The parts of the table that were made apart, used one after another: a column brought from another table, a column that works itself
// out, and Tidy up. The files are real ones, in memory.
import type { FileSheet, Work } from "@mini/tables";
import { read, withDigits } from "@mini/tables/work";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeHost } from "./host";

const fx = vi.hoisted(() => ({ host: null as unknown as FakeHost }));
vi.mock("@mini/sdk", () => ({ get mini() { return fx.host.mini; } }));
const { Desk } = await import("../src/desk");
const { hostDisk } = await import("../src/hostDisk");
const { Keep } = await import("../src/keep");
const { atFirst, fixOf, look, newTable, xlsxBytes } = await import("../src/parts");

const host = new FakeHost();
fx.host = host;
let desk: InstanceType<typeof Desk>;
const fresh = () => new Desk({ disk: hostDisk("ws-a"), keep: new Keep(host.mini.kv, "ws-a"), settleMs: 0, toast: (text) => { host.toasts.push({ text }); }, toastError: (text) => { host.toasts.push({ text, error: true }); } });
const settle = () => new Promise((r) => setTimeout(r, 20));
const shown = (): FileSheet => { const s = desk.view()?.shown; if (!s) throw new Error("no sheet"); return s; };
const column = (c: number) => Array.from({ length: shown().rows }, (_, r) => shown().text(r, c));
const names = () => shown().columns.map((c) => c.name);
const left = () => (desk.front ? desk.unsaved(desk.front) : -1);
const again = async (path: string) => { desk.flush(); desk.close(); await settle(); desk = fresh(); await desk.open(path); };
const work = (words: string): Work => { const s = shown(), r = read(s, words); if (!r.work) throw new Error(r.note); return withDigits(r.work, { column: (c) => s.columns[c], key: (r, c) => s.key(r, c), text: (r, c) => s.text(r, c) }, () => Array.from({ length: s.rows }, (_, r) => r)); };
const add = (name: string, words: string) => desk.workOut(name, work(words));

const CSV = "Item,Price,Stock\npear,1.10,3\nfig,0.10,3\napple,,5\n";
/** The same as a workbook. */
const book = async (): Promise<void> => {
  const bytes = await xlsxBytes(await (await newTable({ columns: ["Item", "Price", "Stock"], rows: [["pear", "1.10", "3"], ["fig", "0.10", "3"], ["apple", "", "5"]] })).sheet(0), "Stock");
  host.files.set("b.xlsx", { bytes, mtime: ++host.clock });
};
beforeEach(async () => { host.reset(); host.put("a.csv", CSV); await book(); desk = fresh(); });
afterEach(async () => { desk.flush(); await settle(); });

describe("with columns from another table, and Tidy up", () => {
  const prices = ["2", "", "4"];
  const bring = () => desk.bringColumns(["Cost"], (r) => prices[r] ?? "");

  for (const path of ["a.csv", "b.xlsx"]) it(`works a column out from one that was brought, and saves both (${path})`, async () => {
    await desk.open(path);
    await bring();
    expect([shown().columns[3].kind, column(3)]).toEqual(["number", ["2", "", "4"]]);
    expect(await add("Spent", "cost times stock")).toBe(4);
    expect(column(4)).toEqual(["6", "", "20"]);
    desk.type(1, 3, "5");
    expect(column(4)).toEqual(["6", "15", "20"]);
    expect(await desk.save()).toBe(true);
    await again(path);
    expect([names(), column(3), column(4), left()]).toEqual([["Item", "Price", "Stock", "Cost", "Spent"], ["2", "5", "4"], ["6", "15", "20"], 0]);
  });

  it("comes back with both after a restart, and Undo takes them back one by one", async () => {
    await desk.open("a.csv"); await bring(); await add("Spent", "cost times stock");
    await desk.undo();
    expect([names(), column(3)]).toEqual([["Item", "Price", "Stock", "Cost"], ["2", "", "4"]]);
    await desk.redo();
    await again("a.csv");
    expect([names(), column(3), column(4)]).toEqual([["Item", "Price", "Stock", "Cost", "Spent"], ["2", "", "4"], ["6", "", "20"]]);
  });

  for (const path of ["a.csv", "b.xlsx"]) for (const how of ["brought", "typed"]) it(`keeps what was worked out from a ${how} column that is taken out before it was ever saved (${path})`, async () => {
    await desk.open(path);
    if (how === "brought") await bring(); else { await desk.addColumn(); await desk.renameColumn(3, "Cost"); desk.typeAll([{ row: 0, col: 3, text: "2" }, { row: 2, col: 3, text: "4" }]); }
    await add("Spent", "cost times stock"); await add("Double", "spent times 2");
    expect(await desk.removeColumn(3)).toBe(true);
    const then = [["Item", "Price", "Stock", "Spent", "Double"], ["6", "", "20"], ["12", "", "40"]];
    expect([names(), column(3), column(4)]).toEqual(then);
    expect(await desk.save()).toBe(true);
    expect([names(), column(3), column(4), left()]).toEqual([...then, 0]);
    if (path === "a.csv") expect(host.text(path)).toBe("Item,Price,Stock,Spent,Double\npear,1.10,3,6,12\nfig,0.10,3,,\napple,,5,20,40\n");
    await again(path);
    expect([names(), column(3), column(4), left()]).toEqual([...then, 0]);
  });

  for (const path of ["a.csv", "b.xlsx"]) for (const how of ["save", "restart"]) it(`keeps what was worked out from what was typed in a column of the file that is then taken out (${path}, ${how})`, async () => {
    const told = (c: number) => column(c).map((t) => t && Number(t));
    await desk.open(path);
    desk.typeAll([{ row: 0, col: 2, text: "30" }, { row: 3, col: 0, text: "lime" }, { row: 3, col: 1, text: "2" }, { row: 3, col: 2, text: "4" }]);
    await add("Spent", "price times stock"); await add("Double", "spent times 2");
    expect(told(3)).toEqual([33, 0.3, "", 8]);
    expect(await desk.removeColumn(2)).toBe(true);
    if (how === "save") expect(await desk.save()).toBe(true);
    await again(path);
    expect([names(), told(2), told(3)]).toEqual([["Item", "Price", "Spent", "Double"], [33, 0.3, "", 8], [66, 0.6, "", 16]]);
    expect(left() === 0).toBe(how === "save");
  });

  for (const path of ["a.csv", "b.xlsx"]) it(`puts what was typed back in its own row when a column that was saved away left another row empty (${path})`, async () => {
    await desk.open(path);
    desk.typeAll([{ row: 1, col: 1, text: "" }, { row: 2, col: 1, text: "7" }]);
    await desk.save(); await again(path);
    await desk.removeColumn(2); await desk.removeColumn(0);
    expect(await desk.save()).toBe(true);
    desk.type(2, 0, "44");
    await again(path);
    expect([left(), column(0).filter(Boolean).map(Number)]).toEqual([1, [1.1, 44]]);
  });

  it("follows a fix of Tidy up, and is not itself something to tidy", async () => {
    host.put("c.csv", "Item,Price\npear,2\nfig,3\nkiwi,4\nplum,₹450/-\nlime,5\nsloe,6\nyam,7\nleek,8\nmint,9\ndill,1\nbeet,2\n");
    await desk.open("c.csv"); await add("Twice", "price times 2");
    expect(column(2).slice(0, 5)).toEqual(["4", "6", "8", "", "10"]);
    const found = await look(shown());
    expect(found.flatMap((f) => f.parts.map((p) => p.column))).toEqual([1]);
    expect(await desk.tidy(fixOf(found[0], atFirst(found[0])))).toBe(true);
    expect([column(1)[3], column(2)[3], left()]).toEqual(["450", "900", 2]);
    await desk.undo();
    expect(column(2)[3]).toBe("");
  });

  it("is still right once rows are taken out", async () => {
    await desk.open("a.csv"); await bring(); await add("Spent", "cost times stock");
    expect(await desk.tidy({ is: "rows", rows: [0] })).toBe(true);
    expect([column(0), column(4)]).toEqual([["fig", "apple"], ["", "20"]]);
  });
});
