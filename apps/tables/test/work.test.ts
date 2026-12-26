// A column that works itself out, on the desk: added in one step and taken back in one, following what is typed, kept over a restart
// and a save, and what becomes of it when a column it comes from is renamed or taken out. The files are real ones, in memory.
import type { FileSheet, Work } from "@mini/tables";
import { read, withDigits } from "@mini/tables/work";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeHost } from "./host";

const fx = vi.hoisted(() => ({ host: null as unknown as FakeHost }));
vi.mock("@mini/sdk", () => ({ get mini() { return fx.host.mini; } }));
const { Desk } = await import("../src/desk");
const { hostDisk } = await import("../src/hostDisk");
const { Keep } = await import("../src/keep");
const { newTable, openTable, xlsxBytes } = await import("../src/parts");

const host = new FakeHost();
fx.host = host;
let desk: InstanceType<typeof Desk>, act: (() => void) | undefined;
const fresh = () => { act = undefined; return new Desk({ disk: hostDisk("ws-a"), keep: new Keep(host.mini.kv, "ws-a"), settleMs: 0, toast: (text, _label, fn) => { host.toasts.push({ text }); act = fn; }, toastError: (text) => { host.toasts.push({ text, error: true }); } }); };
const settle = () => new Promise((r) => setTimeout(r, 20));
const shown = (): FileSheet => { const s = desk.view()?.shown; if (!s) throw new Error("no sheet"); return s; };
const column = (c: number) => Array.from({ length: shown().rows }, (_, r) => shown().text(r, c));
const names = () => shown().columns.map((c) => c.name);
const left = () => (desk.front ? desk.unsaved(desk.front) : -1);
const said = () => host.toasts.at(-1)?.text;
const again = async (path: string) => { desk.flush(); desk.close(); await settle(); desk = fresh(); await desk.open(path); };
const work = (words: string): Work => { const s = shown(), r = read(s, words); if (!r.work) throw new Error(r.note); return withDigits(r.work, { column: (c) => s.columns[c], key: (r, c) => s.key(r, c), text: (r, c) => s.text(r, c) }, () => Array.from({ length: s.rows }, (_, r) => r)); };
const add = (name: string, words: string) => desk.workOut(name, work(words));

const CSV = "Item,Price,Stock\npear,1.10,3\nfig,0.10,3\napple,,5\n";
/** The same as a workbook, with a note in place of a price. */
const book = async (): Promise<void> => {
  const bytes = await xlsxBytes(await (await newTable({ columns: ["Item", "Price", "Stock"], rows: [["pear", "1.10", "3"], ["fig", "0.10", "3"], ["apple", "", "5"]] })).sheet(0), "Stock");
  host.files.set("b.xlsx", { bytes, mtime: ++host.clock });
};
beforeEach(async () => { host.reset(); host.put("a.csv", CSV); await book(); desk = fresh(); });
afterEach(async () => { desk.flush(); await settle(); });

describe("a column that works itself out", () => {
  it("is one step, follows what is typed, and goes whole with one Undo", async () => {
    await desk.open("a.csv");
    expect(await add("Total", "price times stock")).toBe(3);
    expect([names(), column(3), left()]).toEqual([["Item", "Price", "Stock", "Total"], ["3.30", "0.30", ""], 1]);
    desk.type(2, 1, "2"); desk.type(0, 2, "10");
    expect(column(3)).toEqual(["11.00", "0.30", "10.00"]);
    await desk.undo(); await desk.undo();
    expect(column(3)).toEqual(["3.30", "0.30", ""]);
    await desk.undo();
    expect([names(), left(), desk.front?.edits.canUndo]).toEqual([["Item", "Price", "Stock"], 0, false]);
    await desk.redo();
    expect(column(3)).toEqual(["3.30", "0.30", ""]);
  });

  it("cannot be typed over, and says why", async () => {
    await desk.open("a.csv");
    await add("Total", "price times stock");
    desk.typeAll([{ row: 0, col: 3, text: "9" }]);
    expect([column(3)[0], said()]).toEqual(["3.30", "This column is worked out from others, so it cannot be typed over."]);
  });

  it("can be worked out another way in its own place, and stand under another one", async () => {
    await desk.open("a.csv");
    await add("Total", "price times stock");
    await add("With tax", "total plus 10%");
    expect(column(4)).toEqual(["3.63", "0.33", ""]);
    expect(await desk.workOut("Total", work("stock times 2"), 3)).toBe(3);
    expect([column(3), column(4)]).toEqual([["6", "6", "10"], ["6.6", "6.6", "11"]]);
    await desk.undo();
    expect([column(3)[0], column(4)[0]]).toEqual(["3.30", "3.63"]);
  });

  it("is written to a CSV file as results, and goes on following after it", async () => {
    await desk.open("a.csv");
    await add("Total", "price times stock");
    expect(await desk.save()).toBe(true);
    expect([host.text("a.csv"), left(), said()]).toEqual(["Item,Price,Stock,Total\npear,1.10,3,3.30\nfig,0.10,3,0.30\napple,,5,\n", 0, "Saved a.csv"]);
    desk.type(1, 1, "0.20");
    expect(await desk.save()).toBe(true);
    expect(host.text("a.csv")).toContain("fig,0.20,3,0.60\n");
    act?.();
    await settle();
    expect([host.text("a.csv")?.includes("fig,0.10,3,0.30\n"), column(3)[1], left()]).toEqual([true, "0.60", 1]);
  });

  it("is there again after a restart, before it was saved and with more typed since", async () => {
    await desk.open("a.csv");
    await add("Total", "price times stock");
    desk.type(2, 1, "4");
    await again("a.csv");
    expect([names()[3], column(3), left()]).toEqual(["Total", ["3.30", "0.30", "20.00"], 2]);
    desk.type(0, 2, "1");
    expect(column(3)[0]).toBe("1.10");
  });

  it("is values like any others once a CSV file was saved and opened again", async () => {
    await desk.open("a.csv");
    await add("Total", "price times stock");
    await desk.save();
    await again("a.csv");
    expect([shown().columns[3].work, column(3)]).toEqual([undefined, ["3.30", "0.30", ""]]);
  });
});

describe("the columns it comes from", () => {
  it("may be renamed and moved: it stays the same", async () => {
    await desk.open("a.csv");
    await add("Total", "price times stock");
    await desk.renameColumn(1, "Cost");
    await desk.removeColumn(0);
    expect([names(), column(2)]).toEqual([["Cost", "Stock", "Total"], ["3.30", "0.30", ""]]);
    desk.type(1, 0, "1");
    expect(column(2)[1]).toBe("3");
    expect(await desk.save()).toBe(true);
    expect(host.text("a.csv")).toBe("Cost,Stock,Total\n1.10,3,3.3\n1,3,3\n,5,\n");
  });

  it("leave the results behind when one is taken out, which is said", async () => {
    await desk.open("a.csv");
    await add("Total", "price times stock");
    await desk.removeColumn(1);
    expect([names(), column(2), said()]).toEqual([["Item", "Stock", "Total"], ["3.30", "0.30", ""], "Removed the column Price. Total keeps its results"]);
    await again("a.csv");
    expect(column(2)).toEqual(["3.30", "0.30", ""]);
    expect(await desk.save()).toBe(true);
    expect(host.text("a.csv")).toBe("Item,Stock,Total\npear,3,3.30\nfig,3,0.30\napple,5,\n");
    // Also when the save is long done and the column would have to come from nowhere.
    await again("a.csv");
    expect(column(2)).toEqual(["3.30", "0.30", ""]);
  });

  it("come back with an Undo, and it works again", async () => {
    await desk.open("a.csv");
    await add("Total", "price times stock");
    await desk.removeColumn(1);
    await desk.undo();
    desk.type(1, 1, "2");
    expect(column(3)[1]).toBe("6");
  });
});

describe("a workbook", () => {
  /** Our own formula reads as words, which it does only where it stands in the file as one. */
  const formula = async (path: string, r: number, c: number) => (await (await openTable(host.files.get(path)?.bytes ?? new Uint8Array(), path, {})).sheet(0)).formula(r, c);

  it("gets formulas, and the column still works when it is opened again", async () => {
    await desk.open("b.xlsx");
    await add("Total", "price times stock");
    expect(await desk.save()).toBe(true);
    expect([said(), await formula("b.xlsx", 0, 3)]).toEqual(["Saved b.xlsx", "Price times Stock"]);
    await again("b.xlsx");
    expect([left(), column(3)]).toEqual([0, ["3.30", "0.30", ""]]);
    desk.type(2, 1, "1.5");
    expect(column(3)[2]).toBe("7.50");
    expect([await desk.save(), left()]).toEqual([true, 0]);
    await again("b.xlsx");
    expect(column(3)).toEqual(["3.30", "0.30", "7.50"]);
  });

  it("gets the results alone where Excel would come to another one, and it is said once", async () => {
    await desk.open("b.xlsx");
    // A price is 1.10 here and 1.1 to Excel when it is put beside a word.
    await add("Label", "join item and price");
    await desk.save();
    expect([said(), await formula("b.xlsx", 0, 3)]).toEqual(["Saved b.xlsx. Label is in it as results, without a formula", null]);
    desk.type(1, 0, "plum");
    await desk.save();
    expect(said()).toBe("Saved b.xlsx");
    await again("b.xlsx");
    expect([column(3), shown().columns[3].work]).toEqual([["pear 1.10", "plum 0.10", "apple"], undefined]);
  });

  it("that cannot take a column says so, and stays as it was", async () => {
    await desk.open("b.xlsx");
    const f = desk.front;
    if (!f?.table) throw new Error("not open");
    f.table.refuses = async () => "This sheet is protected.";
    expect(await add("Total", "price times stock")).toBeNull();
    expect([f.refused, names().length, left()]).toEqual([{ words: "This sheet is protected.", copy: true }, 3, 0]);
  });
});

describe("a table that is no file yet", () => {
  it("keeps how a column works over a restart, and in the Excel file it becomes", async () => {
    await desk.make({ name: "Prices", columns: ["Item", "Price", "Stock"], rows: [["Tea", "4.50", "2"], ["Cake", "3", "1"]] });
    await add("Total", "price times stock");
    desk.flush(); desk.close();
    await settle();
    desk = fresh();
    const [kept] = await new Keep(host.mini.kv, "ws-a").made();
    await desk.make(kept);
    desk.type(1, 2, "3");
    expect(column(3)).toEqual(["9", "9"]);
    expect(await desk.saveMade("Prices.xlsx")).toMatchObject({ ok: true });
    await again("Prices.xlsx");
    expect([names(), column(3), !!shown().columns[3].work]).toEqual([["Item", "Price", "Stock", "Total"], ["9", "9"], true]);
  });
});
