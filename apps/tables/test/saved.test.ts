// Saved views: what is kept of one, how it comes back to a file whose columns changed, and what happens to the list of a file: with
// another window writing, a table that becomes a file, and a copy the person goes on in.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { book, openBook } from "./book";
import { FakeHost } from "./host";

const fx = vi.hoisted(() => ({ host: null as unknown as FakeHost }));
vi.mock("@mini/sdk", () => ({ get mini() { return fx.host.mini; } }));
vi.mock("../src/parts", async (load) => {
  const real = await load<typeof import("../src/parts")>();
  return { ...real, openTable: (b: Uint8Array, n: string, o?: object) => (n.endsWith(".xlsx") ? openBook(b) : real.openTable(b, n, o)) };
});
const { Desk } = await import("../src/desk");
const { hostDisk } = await import("../src/hostDisk");
const { Keep, pathKey, VIEWS_PREFIX } = await import("../src/keep");
const { differs, fitted, freeName, holds, holdsAll, leftOut, nameProblem, pack, readSaved, suggestName } = await import("../src/views/saved");
const { tileStep } = await import("../src/views/tiles");
type DeskT = InstanceType<typeof Desk>;

const host = new FakeHost();
fx.host = host;
let desk: DeskT, act: (() => void) | undefined;
const fresh = () => new Desk({ disk: hostDisk("ws-a"), keep: new Keep(host.mini.kv, "ws-a"), settleMs: 0, toast: (text, _label, fn) => { host.toasts.push({ text }); act = fn; }, toastError: (text) => { host.toasts.push({ text, error: true }); } });
const settle = () => new Promise((r) => setTimeout(r, 15));
const CSV = "Item,Status,Cost\npear,Open,10\nfig,Done,9\napple,Open,100\nlime,Late,3\n";
const view = () => { const v = desk.view(); if (!v) throw new Error("no sheet"); return v; };
const list = (f = desk.front) => (f ? desk.saved.of(f).views : []);
const names = () => list().map((v) => v.name);
const id = (name: string) => list().find((v) => v.name === name)?.id ?? "";
const kept = (owner: string) => host.kv.get(`ws-a|${VIEWS_PREFIX}${pathKey(owner)}`) as { views: { name: string }[]; first?: string } | undefined;
const on = () => { const f = desk.front, v = desk.view(), one = f && desk.saved.on(f, v); return one && v ? [one.name, desk.saved.moved(v, one)] : null; };
/** Open orders, dearest first, on a board by status, with "p" in Find: rows 2 and 0. */
const openOrders = () => { desk.setOnly([{ column: 1, is: "any", values: ["Open"] }]); desk.setSort({ column: 2, down: true }); desk.setWords("p"); desk.setLook("board"); desk.setChoices("board", { by: { col: "Status" } }); };
beforeEach(() => { host.reset(); host.put("a.csv", CSV); host.put("b.csv", CSV); desk = fresh(); });
afterEach(async () => { desk.flush(); await new Promise((r) => setTimeout(r, 25)); });

describe("one saved view", () => {
  it("puts the sheet back the way it was, says when something changed since, and can hold that instead", async () => {
    await desk.open("a.csv");
    openOrders();
    expect(view().rows).toEqual([2, 0]);
    expect(desk.saved.save("  Open   orders ")).toBe(true);
    expect(on()).toEqual(["Open orders", false]);
    desk.saved.plain();
    expect([view().rows, view().sort, view().words, view().look.kind, on()]).toEqual([[0, 1, 2, 3], null, "", "table", null]);
    await desk.saved.open(id("Open orders"));
    expect([view().rows, view().sort, view().words, view().look.kind, view().look.sets.board, on()]).toEqual([[2, 0], { column: 2, down: true }, "p", "board", { by: { col: "Status" } }, ["Open orders", false]]);
    desk.setSort(null);
    expect(on()).toEqual(["Open orders", true]);
    desk.setSort({ column: 2, down: true });
    expect(on()).toEqual(["Open orders", false]);
    desk.setSort(null);
    desk.saved.update();
    expect([on(), list()[0].sort]).toEqual([["Open orders", false], undefined]);
    act?.();
    expect([on(), list()[0].sort]).toEqual([["Open orders", true], { by: { col: "Cost" }, down: true }]);
  });

  it("keeps every column of the order, and how wide a column was drawn is no change", async () => {
    await desk.open("a.csv");
    desk.setSort({ column: 1, down: false, also: [{ column: 2, down: true }] });
    desk.saved.save("By status");
    const rows = view().rows;
    desk.saved.plain();
    await desk.saved.open(id("By status"));
    expect([view().sort, view().rows]).toEqual([{ column: 1, down: false, also: [{ column: 2, down: true }] }, rows]);
    desk.setWidths([200]);
    await new Promise((r) => setTimeout(r, 450));
    expect([view().look.sets.table?.widths, on()]).toEqual([[{ col: "Item", px: 200 }], ["By status", false]]);
  });

  it("takes no order of the values of a condition for a change, and a choice in the view for one", async () => {
    await desk.open("a.csv");
    desk.setOnly([{ column: 1, is: "any", values: ["Open", "Late"] }, { column: 2, is: "between", from: 5 }]);
    desk.saved.save("One");
    desk.setOnly([{ column: 2, is: "between", from: 5 }, { column: 1, is: "any", values: ["Late", "Open"] }]);
    expect(on()).toEqual(["One", false]);
    desk.setChoices("table", { hide: [{ col: "Item" }] });
    expect(on()).toEqual(["One", true]);
  });

  it("puts an answer away, since a view is of the rows", async () => {
    await desk.open("a.csv");
    desk.saved.save("All");
    desk.ask({ measure: { of: "sum", column: 2 }, only: [{ column: 1, is: "any", values: ["Open"] }] });
    expect(view().answer).not.toBeNull();
    await desk.saved.open(id("All"));
    expect([view().asked, view().answer, view().only, view().rows.length]).toEqual([null, null, [], 4]);
  });

  it("is found again with the file, still on, and in no other file", async () => {
    await desk.open("a.csv");
    openOrders();
    desk.saved.save("Open orders");
    await settle();
    expect([host.text("a.csv"), kept("a.csv")?.views.length, kept("b.csv")]).toEqual([CSV, 1, undefined]);
    desk = fresh();
    await desk.open("a.csv");
    expect([on(), view().rows]).toEqual([["Open orders", false], [2, 0]]);
    await desk.open("b.csv");
    expect(names()).toEqual([]);
    desk.saved.save("Of b");
    await settle();
    expect([kept("a.csv")?.views.map((v) => v.name), kept("b.csv")?.views.map((v) => v.name)]).toEqual([["Open orders"], ["Of b"]]);
  });
});

describe("the plain table", () => {
  it("leaves no group or hidden column of a saved table behind, and keeps the person's own layout when a board was on", async () => {
    await desk.open("a.csv");
    desk.layOut({ groups: [1], shown: [0, 1], freeze: 1 });
    desk.saved.save("Grouped");
    desk.saved.plain();
    expect(view().look.sets.table).toEqual({});
    await desk.saved.open(id("Grouped"));
    expect([view().look.sets.table?.groups, on()]).toEqual([[{ col: "Status" }], ["Grouped", false]]);
    desk.setLook("board");
    desk.saved.save("Mine");
    desk.saved.plain();
    expect(view().look.sets.table).toEqual({ hide: [{ col: "Cost" }], freeze: 1 });
  });
});

describe("a file that is read anew", () => {
  it("sets aside what was typed while it was read, and stays on the view and the sheet", async () => {
    const disk = hostDisk("ws-a"), stat = disk.stat.bind(disk);
    let looks = 0;
    // The third look at the file is the one of the reading: the person types on during it.
    disk.stat = async (path) => { const st = await stat(path); if (++looks === 3) desk.type(0, 0, "plum"); return st; };
    desk = new Desk({ disk, keep: new Keep(host.mini.kv, "ws-a"), settleMs: 0, toast: () => {}, toastError: () => {} });
    await desk.open("a.csv");
    desk.setLook("board");
    host.put("a.csv", CSV.replace("lime", "lemon"));
    await desk.look();
    expect([looks, view().shown.text(3, 0), view().look.kind, desk.front?.notice]).toEqual([3, "lemon", "board", { kind: "aside", cells: 1 }]);
    await desk.putBack();
    expect(view().shown.text(0, 0)).toBe("plum");
  });
});

describe("columns that changed", () => {
  it("follows a column that gets another name, and Undo of that, also for a view that is not on", async () => {
    await desk.open("a.csv");
    openOrders();
    desk.saved.save("Open orders");
    desk.saved.plain();
    await desk.renameColumn(1, "Stage");
    await settle();
    expect(kept("a.csv")?.views[0]).toMatchObject({ set: { by: { col: "Stage" } }, only: [{ on: { col: "Stage" } }] });
    // The name is not saved in the file yet: it comes back with the other changes, and the view with it.
    desk.flush(); await settle();
    desk = fresh();
    await desk.open("a.csv");
    await desk.saved.open(id("Open orders"));
    expect([view().shown.columns[1].name, view().rows, view().look.sets.board, on()]).toEqual(["Stage", [2, 0], { by: { col: "Stage" } }, ["Open orders", false]]);
    await desk.undo();
    await settle();
    expect(kept("a.csv")?.views[0]).toMatchObject({ set: { by: { col: "Status" } }, only: [{ on: { col: "Status" } }] });
  });

  it("opens with what fits when a column is gone, says so in one line, and has all of it when the column is back", async () => {
    await desk.open("a.csv");
    openOrders();
    desk.saved.save("Open orders");
    desk.saved.plain();
    await desk.removeColumn(1);
    host.toasts = [];
    await desk.saved.open(id("Open orders"));
    expect([view().only, view().sort, view().rows]).toEqual([[], { column: 1, down: true }, [2, 0]]);
    expect(host.toasts.map((t) => t.text)).toEqual(["Opened “Open orders” without the column “Status”, which is not in this table now."]);
    expect(on()).toEqual(["Open orders", false]);
    await desk.undo();
    await desk.saved.open(id("Open orders"));
    expect([view().only, view().rows, host.toasts.length]).toEqual([[{ column: 1, is: "any", values: ["Open"] }], [2, 0], 1]);
  });

  it("says a condition that no longer goes with its column, and copes with a kind of view that is gone", async () => {
    await desk.open("a.csv");
    desk.setOnly([{ column: 2, is: "between", from: 5 }]);
    desk.setLook("gone");
    desk.saved.save("Dear");
    await settle();
    host.put("a.csv", CSV.replace(/,\d+\n/g, ",much\n"));
    desk = fresh();
    await desk.open("a.csv");
    await desk.saved.open(id("Dear"));
    expect([view().only, host.toasts.at(-1)?.text, on()]).toEqual([[], "Opened “Dear” without a condition on “Cost”, which no longer fits what is in there.", ["Dear", false]]);
  });
});

describe("the list of a file", () => {
  it("renames, duplicates beside the first, deletes and brings back where it was", async () => {
    await desk.open("a.csv");
    const f = desk.front;
    if (!f) throw new Error("no file");
    desk.saved.save("A"); desk.saved.save("B", true); desk.saved.save("C");
    desk.saved.rename(f, id("A"), "First");
    desk.saved.duplicate(f, id("First")); desk.saved.duplicate(f, id("First"));
    expect(names()).toEqual(["First", "First copy 2", "First copy", "B", "C"]);
    const b = id("B");
    desk.saved.remove(f, b);
    expect([names().length, desk.saved.of(f).first]).toEqual([4, undefined]);
    act?.();
    await settle();
    expect([names(), kept("a.csv")?.first, kept("a.csv")?.views.map((v) => v.name)]).toEqual([["First", "First copy 2", "First copy", "B", "C"], b, names()]);
  });

  it("loses nothing when two windows with the same file save, and keeps to 30", async () => {
    const other = fresh();
    await desk.open("a.csv"); await other.open("a.csv");
    desk.saved.save("Mine"); other.saved.save("Theirs"); desk.saved.save("Mine too");
    await settle();
    expect(kept("a.csv")?.views.map((v) => v.name).sort()).toEqual(["Mine", "Mine too", "Theirs"]);
    if (desk.front) await desk.saved.look(desk.front);
    expect(names().sort()).toEqual(["Mine", "Mine too", "Theirs"]);
    for (let n = 0; n < 40; n++) desk.saved.save(`More ${n}`);
    await settle();
    expect([names().length, kept("a.csv")?.views.length, desk.saved.save("One more")]).toEqual([30, 30, false]);
  });

  it("goes back to what is kept when a change could not be, and says so", async () => {
    await desk.open("a.csv");
    desk.saved.save("A");
    await settle();
    const swap = host.mini.kv.compareExchange;
    host.mini.kv.compareExchange = async () => { throw new Error("full"); };
    desk.saved.save("B");
    await settle();
    host.mini.kv.compareExchange = swap;
    expect([names(), host.toasts.at(-1)?.error]).toEqual([["A"], true]);
  });

  it("opens the file with the view the person chose, over the place it was left at", async () => {
    await desk.open("a.csv");
    openOrders();
    desk.saved.save("Open orders", true);
    desk.saved.plain();
    desk.setSort({ column: 0, down: false });
    desk.flush(); await settle();
    desk = fresh();
    await desk.open("a.csv");
    expect([on(), view().rows, view().look.kind]).toEqual([["Open orders", false], [2, 0], "board"]);
    if (desk.front) desk.saved.first(desk.front, undefined);
    desk.setSort(null);
    desk.flush(); await settle();
    desk = fresh();
    await desk.open("a.csv");
    expect([on(), view().sort]).toEqual([["Open orders", true], null]);
  });

  it("is of one sheet of a workbook, and leads there from another", async () => {
    host.put("c.xlsx", book({ One: [["x", "y"], ["1", "2"]], Two: [["p", "q"], ["5", "6"], ["9", "1"]] }));
    await desk.open("c.xlsx");
    await desk.setSheet(1);
    desk.setSort({ column: 0, down: true });
    desk.saved.save("Big first");
    await desk.setSheet(0);
    expect([on(), list()[0].sheet]).toEqual([null, { at: 1, name: "Two" }]);
    await desk.renameColumn(0, "p");
    await desk.saved.open(id("Big first"));
    expect([desk.front?.sheet, view().rows, on()]).toEqual([1, [1, 0], ["Big first", false]]);
  });

  it("goes along with a new table that is kept, then saved, and leaves nothing under the old key", async () => {
    const make = { key: "k1", name: "New", columns: ["Item", "Status"], rows: [["pear", "Open"], ["fig", "Done"]] };
    const f = await desk.make(make);
    desk.setOnly([{ column: 1, is: "any", values: ["Open"] }]);
    desk.saved.save("Open ones", true);
    desk.setSort({ column: 0, down: true });
    desk.type(0, 0, "plum");
    desk.close(f); await settle();
    expect(kept("new:k1")?.views).toHaveLength(1);
    desk = fresh();
    await desk.make(make);
    expect([names(), view().rows]).toEqual([["Open ones"], [0]]);
    desk.setSort({ column: 0, down: true });
    expect((await desk.saveMade("new.csv")).ok).toBe(true);
    await settle();
    expect([kept("new.csv")?.views.length, kept("new:k1"), on(), view().sort]).toEqual([1, undefined, ["Open ones", true], { column: 0, down: true }]);
    await desk.make({ ...make, key: "k2" });
    desk.saved.save("Gone");
    await settle();
    if (desk.front) desk.discard(desk.front);
    await settle();
    expect(kept("new:k2")).toBeUndefined();
  });

  it("goes along with a copy the person goes on in, and with one that is only made does not", async () => {
    host.put("locked.csv", CSV, { readonly: true });
    await desk.open("locked.csv");
    desk.saved.save("Mine");
    await desk.saveCopy("", "copy.csv");
    await settle();
    expect([desk.front?.path, names(), kept("locked.csv")?.views.length]).toEqual(["copy.csv", ["Mine"], 1]);
    await desk.saveCopy("", "second.csv");
    expect(kept("second.csv")).toBeUndefined();
    const own = await desk.openComputer("mine.csv", async () => new TextEncoder().encode(CSV));
    desk.saved.save("Here");
    await settle();
    expect([...host.kv.keys()].filter((k) => k.includes(VIEWS_PREFIX))).toHaveLength(2);
    await desk.saveCopy("", "from here.csv", own);
    expect([desk.front?.path, names()]).toEqual(["from here.csv", ["Here"]]);
  });
});

describe("what storage and people hand over", () => {
  it("reads only what is a view, and one bad one does not take the others along", () => {
    const good = { id: "a1", name: " Good ", sheet: { at: 0, name: "" }, kind: "table", set: {}, only: [{ on: { col: "A" }, is: "empty" }, 4, { is: "empty" }], words: "" };
    const l = readSaved({ owner: "a.csv", first: "zz", views: [good, good, { ...good, id: "../x" }, { ...good, id: "b", name: " " }, { ...good, id: "c", kind: 4 }, null, { ...good, id: "d", set: { x: "y".repeat(30_000) } }] }, "a.csv");
    expect(l).toEqual({ views: [{ ...good, name: "Good", only: [{ on: { col: "A" }, is: "empty" }] }] });
    for (const bad of [null, 3, {}, { owner: "b.csv", views: [good] }, { owner: "a.csv", views: {} }]) expect(readSaved(bad, "a.csv")).toEqual({ views: [] });
  });

  it("names and tells a view in the person's words", async () => {
    await desk.open("a.csv");
    const { shown } = view(), seen = (more: object) => ({ look: { kind: "table", sets: {} }, sort: null, only: [], words: "", ...more });
    const open = { column: 1, is: "any" as const, values: ["Open"] };
    expect([seen({ only: [open] }), seen({ only: [open], look: { kind: "board", sets: {} } }), seen({ sort: { column: 2, down: true } }), seen({ look: { kind: "board", sets: {} } }), seen({}), seen({ only: [{ column: 1, is: "empty" }], words: "pear" })].map((s) => suggestName(shown, s, "Board")))
      .toEqual(["Open", "Board, Open", "Cost, highest first", "My board", "My view", "No status, pear"]);
    const h = pack(shown, seen({ only: [open, { column: 2, is: "between", from: 5 }], sort: { column: 2, down: true }, words: "p" }));
    expect(holds(h, "Board")).toBe("Board, 2 conditions, in order of Cost, “p”");
    expect(holdsAll(shown, h)).toEqual(["Status is Open", "Cost is 5 or more", "In order of Cost, highest first", "Rows with “p”"]);
    expect([differs(shown, h, seen({})), fitted(shown, h).gone, leftOut("X", { gone: ["A", "B"], unfit: [] })]).toEqual([true, [], "Opened “X” without the columns “A” and “B”, which are not in this table now."]);
    const l = { views: [{ ...h, id: "a", name: "Open", sheet: { at: 0, name: "" } }] };
    expect([freeName(l, "open"), nameProblem(l, " OPEN "), nameProblem(l, "open", "a"), nameProblem(l, " ")]).toEqual(["open 2", "There is a view with this name already.", "", "Give the view a name."]);
  });

  it("steps over the tiles in two directions and out of them", () => {
    const boxes = [0, 1, 2, 3, 4].map((i) => ({ left: (i % 3) * 100, top: Math.floor(i / 3) * 90, width: 96 }));
    expect([tileStep(boxes, 1, "ArrowDown"), tileStep(boxes, 2, "ArrowDown"), tileStep(boxes, 4, "ArrowUp"), tileStep(boxes, 4, "ArrowDown"), tileStep(boxes, 0, "ArrowUp"), tileStep(boxes, 2, "ArrowRight"), tileStep(boxes, 0, "ArrowLeft"), tileStep(boxes, 4, "ArrowRight")]).toEqual([4, 4, 1, "down", "up", 3, 0, 4]);
  });
});
