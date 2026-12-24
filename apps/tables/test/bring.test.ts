// Columns that come from another table, against a folder in memory: one step that can be taken back, kept over a restart, typed over,
// and saved into a CSV and a workbook. Files are read and written by the real thing here.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newTable, openTable, xlsxBytes } from "@mini/tables/file";
import { FakeHost } from "./host";

const fx = vi.hoisted(() => ({ host: null as unknown as FakeHost }));
vi.mock("@mini/sdk", () => ({ get mini() { return fx.host.mini; } }));
const { Desk } = await import("../src/desk");
const { hostDisk } = await import("../src/hostDisk");
const { Keep } = await import("../src/keep");

const host = new FakeHost();
fx.host = host;
let act: (() => void) | undefined;
const fresh = () => new Desk({ disk: hostDisk("ws-a"), keep: new Keep(host.mini.kv, "ws-a"), settleMs: 0, toast: (text, label, fn) => { host.toasts.push({ text, ...(label ? { action: label } : {}) }); act = fn; }, toastError: (text) => { host.toasts.push({ text, error: true }); } });
let desk = fresh();
const settle = (ms = 10) => new Promise((r) => setTimeout(r, ms));
const table = () => { const s = desk.view()?.shown; return s && [s.columns.map((c) => c.name), ...Array.from({ length: s.rows }, (_, r) => s.columns.map((_c, c) => s.text(r, c)))]; };
const left = () => (desk.front ? desk.unsaved(desk.front) : -1);
const CSV = "Id,N\n7,1\n8,2\n9,3\n", names = ["Lin", "", "Ana"], towns = ["Oslo", "", ""];
const bring = (lost = 1) => desk.bringColumns(["Name", "Town"], (r, i) => (i ? towns : names)[r] ?? "", { words: "Added Name and Town", lost });
const book = async (columns: string[], rows: string[][]): Promise<Uint8Array> => xlsxBytes(await (await newTable({ columns, rows })).sheet(0), "One");

beforeEach(() => { host.reset(); act = undefined; host.put("a.csv", CSV); desk = fresh(); });
afterEach(async () => { desk.flush(); await settle(25); });

describe("columns from another table", () => {
  it("come as one step that Undo takes back and Redo puts again, and count as the columns they are", async () => {
    await desk.open("a.csv");
    expect([await bring(), left(), table()]).toEqual([2, 2, [["Id", "N", "Name", "Town"], ["7", "1", "Lin", "Oslo"], ["8", "2", "", ""], ["9", "3", "Ana", ""]]]);
    expect(host.text("a.csv")).toBe(CSV);
    await desk.undo();
    expect([left(), table()?.[0], desk.front?.edits.canUndo]).toEqual([0, ["Id", "N"], false]);
    await desk.redo();
    expect([left(), table()?.[3]]).toEqual([2, ["9", "3", "Ana", ""]]);
  });

  it("are saved with the file, and stay when the save is taken back", async () => {
    await desk.open("a.csv"); await bring();
    expect(await desk.save()).toBe(true);
    expect([host.text("a.csv"), left()]).toEqual(["Id,N,Name,Town\n7,1,Lin,Oslo\n8,2,,\n9,3,Ana,\n", 0]);
    act?.(); await settle();
    expect([host.text("a.csv"), left(), table()?.[1]]).toEqual([CSV, 2, ["7", "1", "Lin", "Oslo"]]);
  });

  it("can be typed over, renamed and taken out like any other", async () => {
    await desk.open("a.csv"); await bring();
    desk.type(1, 2, "Omar"); desk.type(0, 3, "");
    expect([table()?.[1], table()?.[2], left()]).toEqual([["7", "1", "Lin", ""], ["8", "2", "Omar", ""], 4]);
    desk.type(1, 2, "");
    expect(left()).toBe(3);
    await desk.undo();
    await desk.renameColumn(3, "City"); await desk.removeRows([0]); await desk.removeColumn(1);
    await desk.save();
    expect(host.text("a.csv")).toBe("Id,Name,City\n8,Omar,\n9,Ana,\n");
  });

  it("come back after a restart, still not saved and still two changes", async () => {
    await desk.open("a.csv"); await bring(); desk.type(1, 2, "Omar"); desk.addRow(); desk.type(3, 2, "Mia");
    const before = table(), n = left();
    await settle(30); desk.flush(); await settle();
    desk = fresh();
    const f = await desk.open("a.csv");
    expect([table(), f.notice?.kind]).toEqual([before, "back"]);
    // What was typed over a cell that came is part of its column by then.
    expect([n, left()]).toEqual([4, 3]);
    await desk.save();
    expect(host.text("a.csv")).toBe("Id,N,Name,Town\n7,1,Lin,Oslo\n8,2,Omar,\n9,3,Ana,\n,,Mia,\n");
  });

  it("reach rows that were added here, and go by the rows on screen after one was taken out", async () => {
    await desk.open("a.csv");
    await desk.removeRows([0]); desk.addRow(); desk.type(2, 0, "10");
    await desk.bringColumns(["Seen"], (r) => `row ${r}`);
    expect(table()).toEqual([["Id", "N", "Seen"], ["8", "2", "row 0"], ["9", "3", "row 1"], ["10", "", "row 2"]]);
    await desk.save();
    expect(host.text("a.csv")).toBe("Id,N,Seen\n8,2,row 0\n9,3,row 1\n10,,row 2\n");
  });

  it("say how many rows found nothing, and show those rows when asked", async () => {
    await desk.open("a.csv"); await bring();
    expect(host.toasts.at(-1)).toEqual({ text: "Added Name and Town. 1 row found no match.", action: "Show it" });
    act?.(); await settle();
    expect([desk.view()?.only, desk.view()?.rows]).toEqual([[{ column: 2, is: "empty" }], [1]]);
    desk.showEvery(); await desk.undo(); await bring(0);
    expect(host.toasts.at(-1)).toEqual({ text: "Added Name and Town", action: "Undo" });
    act?.(); await settle();
    expect(table()?.[0]).toEqual(["Id", "N"]);
  });

  it("are figures and dates in a workbook, as if they had been typed there", async () => {
    host.files.set("b.xlsx", { bytes: await book(["Id", "N"], [["7", "1"], ["8", "2"]]), mtime: 5 });
    await desk.open("b.xlsx");
    expect(await desk.takesColumns()).toBe(true);
    await desk.bringColumns(["Price", "Day"], (r, i) => (i ? ["2026-03-04", ""] : ["12.50", "7"])[r] ?? "");
    expect(desk.view()?.shown.columns.map((c) => c.kind)).toEqual(["number", "number", "number", "date"]);
    const shown = table();
    expect(await desk.save()).toBe(true);
    const again = await (await openTable(host.files.get("b.xlsx")?.bytes ?? new Uint8Array(), "b.xlsx")).sheet(0);
    expect([again.columns.map((c) => [c.name, c.kind]), again.key(0, 2), again.key(1, 2), again.key(0, 3)]).toEqual([[["Id", "number"], ["N", "number"], ["Price", "number"], ["Day", "date"]], 12.5, 7, Date.UTC(2026, 2, 4)]);
    expect(Array.from({ length: 2 }, (_, r) => again.columns.map((_c, c) => again.text(r, c)))).toEqual(shown?.slice(1));
  });

  it("are refused past 200 columns and where nothing may be typed, and nothing changes", async () => {
    host.put("wide.csv", `${Array.from({ length: 199 }, (_, i) => `c${i}`).join()}\n${"x,".repeat(198)}x\n`); host.put("locked.csv", CSV, { readonly: true });
    await desk.open("wide.csv");
    expect([await bring(), left(), host.toasts.at(-1)?.text]).toEqual([null, 0, "Tables opens up to 200 columns, so these can't be added here."]);
    await desk.open("locked.csv");
    expect([await desk.takesColumns(), await bring(), left()]).toEqual([false, null, 0]);
  });

  it("stay quick in a long table: typing on after 126,000 cells came does not go through them again", async () => {
    host.put("long.csv", `Id,N\n${Array.from({ length: 14_000 }, (_, i) => `${i},`).join("\n")}\n`);
    await desk.open("long.csv");
    expect(await desk.bringColumns([..."ABCDEFGHI"], (r, i) => `${i}${r}`)).toBe(2);
    const at = performance.now();
    desk.type(5, 1, "y"); desk.type(6, 2, "z");
    // Without a way to know 126,000 cells as nine columns this takes the better part of a second.
    expect([left(), performance.now() - at < 200, desk.wouldLose(desk.front as NonNullable<typeof desk.front>)]).toEqual([11, true, true]);
  });
});
