// The desk against a folder in memory: what is kept, what is saved, and what is said when it cannot be.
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
const { Keep } = await import("../src/keep");
type DeskT = InstanceType<typeof Desk>;

const host = new FakeHost();
fx.host = host;
let desk: DeskT, act: (() => void) | undefined;
const fresh = () => { act = undefined; return new Desk({ disk: hostDisk("ws-a"), keep: new Keep(host.mini.kv, "ws-a"), settleMs: 0, toast: (text, _label, fn) => { host.toasts.push({ text }); act = fn; }, toastError: (text) => { host.toasts.push({ text, error: true }); } }); };
const settle = () => new Promise((r) => setTimeout(r, 5));
const cell = (r: number, c: number) => desk.view()?.shown.text(r, c);
const left = () => (desk.front ? desk.unsaved(desk.front) : -1);
const said = () => host.toasts.at(-1)?.text;
const CSV = "Item,Cost\npear,10\nfig,9\napple,100\n";
beforeEach(() => { host.reset(); host.put("a.csv", CSV); host.put("b.xlsx", book({ One: [["x", "y"], ["1", "2"]], Two: [["p", "total"], ["5", "=SUM(A1)"]] })); desk = fresh(); });
// What a desk still has to write must not land in the storage of the next test, on a busy machine either.
afterEach(async () => { desk.flush(); await new Promise((r) => setTimeout(r, 25)); });

describe("saving", () => {
  it("puts what was typed in the file, and Undo puts the first bytes back with the changes unsaved again", async () => {
    await desk.open("a.csv");
    desk.type(1, 1, "12");
    expect(await desk.save()).toBe(true);
    expect([host.text("a.csv"), said(), left()]).toEqual([CSV.replace("fig,9", "fig,12"), "Saved a.csv", 0]);
    act?.();
    await settle();
    expect([host.text("a.csv"), left(), cell(1, 1)]).toEqual([CSV, 1, "12"]);
    expect(said()).toBe("a.csv is as it was before you saved. Your 1 change is still here.");
    expect(host.names()).toEqual(["a.csv", "b.xlsx"]);
  });

  it("does not take a save back once another app has written the file", async () => {
    await desk.open("a.csv");
    desk.type(0, 0, "plum");
    await desk.save();
    host.put("a.csv", "Item,Cost\nother,1\n");
    act?.();
    await settle();
    expect([host.text("a.csv"), said()]).toEqual(["Item,Cost\nother,1\n", "a.csv changed since you saved it, so it was left as it is."]);
  });

  it("saves again after a save, and after a step back past it", async () => {
    await desk.open("a.csv");
    desk.type(0, 0, "plum"); await desk.save();
    desk.type(1, 0, "kiwi"); await desk.save();
    expect(host.text("a.csv")).toBe("Item,Cost\nplum,10\nkiwi,9\napple,100\n");
    await desk.undo(); await desk.undo();
    expect(left()).toBe(2);
    await desk.save();
    expect(host.text("a.csv")).toBe(CSV);
  });

  it("saves and keeps an added row again that Undo brings back after a save without it", async () => {
    await desk.open("a.csv");
    desk.typeAll([{ row: 3, col: 0, text: "lime" }, { row: 3, col: 1, text: "4" }]);
    await desk.removeRows([3]);
    desk.type(0, 0, "plum");
    await desk.save();
    await desk.undo(); await desk.undo();
    expect([cell(3, 0), left()]).toEqual(["lime", 2]);
    desk.type(0, 0, "plum");
    expect(left()).toBe(1);
    desk.flush();
    await settle();
    desk = fresh();
    await desk.open("a.csv");
    expect([cell(3, 0), cell(3, 1), left()]).toEqual(["lime", "4", 2]);
    expect(await desk.save()).toBe(true);
    expect(host.text("a.csv")).toBe(`${CSV.replace("pear", "plum")}lime,4\n`);
  });

  it("keeps every cell of a column that Undo brings back after a save without it", async () => {
    await desk.open("a.csv");
    await desk.addColumn();
    desk.typeAll([{ row: 0, col: 2, text: "ripe" }, { row: 3, col: 0, text: "lime" }, { row: 3, col: 1, text: "4" }]);
    await desk.removeColumn(2); await desk.removeColumn(1);
    await desk.save();
    expect(host.text("a.csv")).toBe("Item\npear\nfig\napple\nlime\n");
    await desk.undo(); await desk.undo();
    const all = () => [0, 3].map((r) => [cell(r, 0), cell(r, 1), cell(r, 2)]), then = [["pear", "10", "ripe"], ["lime", "4", ""]];
    expect(all()).toEqual(then);
    desk.flush();
    await settle();
    desk = fresh();
    await desk.open("a.csv");
    expect(all()).toEqual(then);
  });

  it("shows no row that is not there when a new name is taken back in a table without rows", async () => {
    host.put("a.csv", "Item,Cost\n");
    await desk.open("a.csv");
    await desk.renameColumn(1, "Price");
    await desk.undo();
    expect([desk.view()?.shown.columns[1].name, desk.view()?.rows]).toEqual(["Cost", []]);
  });

  it("adds a row at the end, and writes no row that was left empty", async () => {
    await desk.open("a.csv");
    expect(desk.addRow()).toBe(3);
    expect([desk.view()?.rows, left(), await desk.save()]).toEqual([[0, 1, 2, 3], 0, false]);
    desk.type(3, 0, "lime"); desk.addRow();
    await desk.save();
    expect(host.text("a.csv")).toBe(`${CSV}lime,\n`);
  });

  it("keeps the changes and never writes over a file that changed on disk", async () => {
    await desk.open("a.csv");
    desk.type(0, 0, "plum");
    host.put("a.csv", "Item,Cost\nnew,1\npear,10\n");
    expect(await desk.save()).toBe(false);
    expect([host.text("a.csv"), desk.front?.notice?.kind, cell(0, 0)]).toEqual(["Item,Cost\nnew,1\npear,10\n", "changed", "plum"]);
    // Looking at the new one sets the changes aside; they can be put back.
    await desk.reload();
    expect([cell(0, 0), desk.front?.notice, left()]).toEqual(["new", { kind: "aside", cells: 1 }, 0]);
    await desk.putBack();
    expect([cell(0, 0), left(), desk.front?.notice]).toEqual(["plum", 1, null]);
    expect(await desk.save()).toBe(true);
  });

  it("goes on in a copy when the file itself cannot be saved into", async () => {
    await desk.open("a.csv");
    desk.type(0, 0, "plum");
    host.put("a.csv", "Item,Cost\nnew,1\n");
    await desk.save();
    expect(await desk.saveCopy("", "a.csv")).toEqual({ ok: false, words: "There is already a file called a.csv there. Choose another name." });
    expect((await desk.saveCopy("", "a copy.csv")).ok).toBe(true);
    expect([desk.front?.path, cell(0, 0), left(), host.text("a copy.csv")]).toEqual(["a copy.csv", "plum", 0, CSV.replace("pear", "plum")]);
    await settle();
    await desk.open("a.csv");
    expect([cell(0, 0), desk.front?.notice]).toEqual(["new", null]);
  });

  it.each([
    ["the disk is full", { code: "internal", message: "No space left on device" }, /^The disk is full/, ["again"]],
    ["writing is not allowed", { code: "forbidden", message: "host.fs is granted read-only for this app" }, /may not change files/, ["library"]],
    ["Mini does not answer", { code: "network_error", message: "x" }, /could not reach Mini/, ["again"]],
  ])("says what happened and keeps the changes when %s", async (_, error, title, ways) => {
    await desk.open("a.csv");
    desk.type(0, 0, "plum");
    host.fault = (op) => { if (op === "create") throw Object.assign(new Error(error.message), error); };
    expect(await desk.save()).toBe(false);
    const n = desk.front?.notice;
    expect(n?.kind === "failed" && [n.failure.ways, /still here/.test(n.failure.body)]).toEqual([ways, true]);
    expect(n?.kind === "failed" && n.failure.title).toMatch(title);
    expect([host.text("a.csv"), cell(0, 0), host.names()]).toEqual([CSV, "plum", ["a.csv", "b.xlsx"]]);
    host.fault = undefined;
    expect([await desk.save(), desk.front?.notice]).toEqual([true, null]);
  });

  it("takes what was typed while a copy was written along into the copy", async () => {
    host.put("a.csv", CSV, { readonly: false });
    await desk.open("a.csv");
    desk.type(0, 0, "plum");
    host.put("a.csv", `${CSV}more,1\n`);
    expect(await desk.save()).toBe(false);
    let more = true;
    host.fault = (op) => { if (op === "rename" && more) { more = false; desk.type(1, 0, "kiwi"); } };
    await desk.saveCopy("", "a copy.csv");
    host.fault = undefined;
    await settle();
    expect([host.text("a copy.csv"), desk.front?.path, cell(1, 0)]).toEqual([CSV.replace("pear", "plum").replace("fig", "kiwi"), "a copy.csv", "kiwi"]);
  });

  it("passes on the words of a change the file cannot take", async () => {
    await desk.open("b.xlsx");
    desk.type(0, 0, "impossible");
    await desk.save();
    const n = desk.front?.notice;
    expect(n?.kind === "failed" && n.failure.body).toContain("part of a merged block");
    expect(host.calls.some((c) => c.op === "create")).toBe(false);
  });

  it("keeps what is typed while a save is under way as a change of its own", async () => {
    await desk.open("a.csv");
    desk.type(0, 0, "plum");
    const saving = desk.save();
    desk.type(1, 0, "kiwi");
    await saving;
    expect([host.text("a.csv"), left()]).toEqual([CSV.replace("pear", "plum"), 1]);
  });

  it("opens a locked file and a link to read", async () => {
    host.put("locked.csv", CSV, { readonly: true });
    host.put("link.csv", CSV, { link: true });
    for (const [path, why] of [["locked.csv", "locked"], ["link.csv", "link"]] as const) {
      await desk.open(path);
      desk.type(0, 0, "plum");
      expect([desk.front?.readOnly, cell(0, 0), desk.addRow()]).toEqual([why, "pear", null]);
    }
  });
});

describe("changes not saved yet", () => {
  const leave = async () => { desk.type(0, 0, "plum"); desk.flush(); await settle(); desk = fresh(); };
  it("come along when the file was moved or renamed meanwhile, once", async () => {
    await desk.open("a.csv"); await leave();
    host.files.delete("a.csv"); host.put("new/b.csv", CSV);
    await desk.open("a.csv");
    expect(desk.front?.problem).toBe("a.csv is not in the workspace any more. Your 1 unsaved change to it is kept. If it was moved or renamed, open it where it is now and it comes back.");
    await desk.open("new/b.csv");
    expect([cell(0, 0), desk.front?.notice]).toEqual(["plum", { kind: "back", cells: 1 }]);
    await desk.save();
    expect(host.text("new/b.csv")).toBe(CSV.replace("pear", "plum"));
    host.put("again.csv", CSV);
    desk = fresh();
    await desk.open("again.csv");
    expect([cell(0, 0), desk.front?.notice]).toEqual(["pear", null]);
  });
  it("stay with their file while it is there, and with one that has other rows by now", async () => {
    await desk.open("a.csv"); await leave();
    host.put("copy.csv", CSV);
    await desk.open("copy.csv");
    expect([cell(0, 0), desk.front?.notice]).toEqual(["pear", null]);
    host.files.delete("a.csv"); host.put("other.csv", `${CSV}kiwi,3\n`);
    await desk.open("other.csv");
    expect([cell(0, 0), desk.front?.notice]).toEqual(["pear", null]);
  });

  it("come back when the file is opened again, as one step", async () => {
    await desk.open("a.csv");
    desk.type(0, 0, "plum"); desk.type(3, 1, "7");
    desk.flush();
    await settle();
    desk = fresh();
    await desk.open("a.csv");
    expect([cell(0, 0), cell(3, 1), desk.front?.notice, left()]).toEqual(["plum", "7", { kind: "back", cells: 2 }, 2]);
    await desk.undo();
    expect([cell(0, 0), left()]).toEqual(["pear", 0]);
    await settle();
    desk = fresh();
    await desk.open("a.csv");
    expect([cell(0, 0), desk.front?.notice]).toEqual(["pear", null]);
  });

  it("wait to be put back or left out when the file changed meanwhile, also next to new ones", async () => {
    await desk.open("a.csv");
    desk.type(0, 0, "plum"); desk.addRow(); desk.type(3, 0, "lime");
    desk.close();
    expect(said()).toBe("Your 2 changes to a.csv are kept for when you open it again.");
    await settle();
    host.put("a.csv", `${CSV}kiwi,3\n`);
    desk = fresh();
    await desk.open("a.csv");
    expect([cell(0, 0), desk.front?.notice]).toEqual(["pear", { kind: "aside", cells: 2 }]);
    desk.type(1, 0, "date");
    desk.close();
    await settle();
    desk = fresh();
    await desk.open("a.csv");
    expect([cell(1, 0), desk.front?.notice]).toEqual(["date", { kind: "aside", cells: 2 }]);
    await desk.putBack();
    // The row that was added at the end is still added at the end, after the one the file got since.
    expect([cell(0, 0), cell(3, 0), cell(4, 0)]).toEqual(["plum", "kiwi", "lime"]);
    await desk.undo();
    desk.leaveOut();
    await settle();
    desk = fresh();
    await desk.open("a.csv");
    expect(desk.front?.notice).toEqual({ kind: "back", cells: 1 });
  });

  it("go on waiting when the file changes once more, and with those typed since", async () => {
    await desk.open("a.csv");
    desk.typeAll([{ row: 0, col: 0, text: "plum" }, { row: 1, col: 0, text: "date" }, { row: 3, col: 0, text: "lime" }]);
    desk.close();
    await settle();
    host.put("a.csv", `${CSV}kiwi,3\n`);
    desk = fresh();
    await desk.open("a.csv");
    // Another app saves it again while the line about them is on screen.
    host.put("a.csv", `${CSV}kiwi,4\n`);
    await desk.look();
    expect([cell(3, 1), desk.front?.notice]).toEqual(["4", { kind: "aside", cells: 3 }]);
    // And once more, with something typed in between.
    desk.typeAll([{ row: 1, col: 0, text: "sloe" }, { row: 4, col: 0, text: "leek" }]);
    await settle();
    host.put("a.csv", `${CSV}kiwi,5\n`);
    desk.flush();
    desk = fresh();
    await desk.open("a.csv");
    expect(desk.front?.notice).toEqual({ kind: "aside", cells: 4 });
    await settle();
    desk = fresh();
    await desk.open("a.csv");
    expect(desk.front?.notice).toEqual({ kind: "aside", cells: 4 });
    await desk.putBack();
    expect([0, 1, 3, 4, 5].map((r) => cell(r, 0))).toEqual(["plum", "sloe", "kiwi", "leek", "lime"]);
  });

  it("are no longer asked about when the file is as it was again", async () => {
    await desk.open("a.csv");
    desk.type(0, 0, "plum");
    host.put("a.csv", `${CSV}kiwi,3\n`);
    await desk.look();
    expect(desk.front?.notice).toEqual({ kind: "changed" });
    host.put("a.csv", CSV);
    await desk.look();
    expect([desk.front?.notice, left()]).toEqual([null, 1]);
  });

  it("are asked about before closing when they are too many to keep", async () => {
    await desk.open("a.csv");
    desk.type(0, 0, "x".repeat(950 * 1024));
    expect((!!desk.front && desk.wouldLose(desk.front))).toBe(true);
    desk.type(0, 0, "x");
    expect((!!desk.front && desk.wouldLose(desk.front))).toBe(false);
  });

  it("are said to be more than can be kept as soon as they are, once, and not only when the file is closed", async () => {
    await desk.open("a.csv");
    desk.type(0, 0, "x".repeat(950 * 1024));
    await settle();
    expect(host.toasts.filter((t) => t.error).map((t) => t.text)).toEqual(["Your changes to a.csv can't be kept for later. Save them before you close Mini."]);
    desk.type(1, 0, "kiwi");
    await settle();
    expect(host.toasts.filter((t) => t.error)).toHaveLength(1);
    desk.type(0, 0, "x");
    await settle();
    desk.type(0, 0, "x".repeat(950 * 1024));
    await settle();
    expect(host.toasts.filter((t) => t.error)).toHaveLength(2);
  });

  it("typed while Mini was away are kept once it answers again, or at the latest when the view goes", async () => {
    await desk.open("a.csv");
    await settle();
    const away = vi.spyOn(host.mini.kv, "compareExchange").mockRejectedValue(new Error("Mini is not answering."));
    desk.type(0, 0, "plum");
    await settle();
    away.mockRestore();
    desk.keepAgain();
    await settle();
    desk = fresh();
    await desk.open("a.csv");
    expect([cell(0, 0), left()]).toEqual(["plum", 1]);
    const again = vi.spyOn(host.mini.kv, "compareExchange").mockRejectedValue(new Error("Mini is not answering."));
    desk.type(1, 0, "kiwi");
    await settle();
    again.mockRestore();
    desk.flush();
    await settle();
    desk = fresh();
    await desk.open("a.csv");
    expect([cell(0, 0), cell(1, 0), left()]).toEqual(["plum", "kiwi", 2]);
  });

  it("can all be taken back at once, and brought again", async () => {
    await desk.open("a.csv");
    desk.type(0, 0, "plum"); desk.type(1, 0, "kiwi");
    desk.leaveChanges();
    expect([cell(0, 0), said()]).toEqual(["pear", "Took back 2 changes"]);
    act?.();
    expect(cell(0, 0)).toBe("plum");
  });
});

describe("the Undo of a line that is still on screen", () => {
  it("says so when the change was undone another way, and when its table is closed", async () => {
    const f = await desk.open("a.csv");
    await desk.removeRows([0]);
    const undo = act;
    await desk.undo();
    expect(cell(0, 0)).toBe("pear");
    undo?.();
    expect([cell(0, 0), said()]).toEqual(["pear", "That is already undone."]);
    if (f) desk.close(f, { drop: true });
    undo?.();
    expect(said()).toBe("a.csv is closed, so nothing was changed.");
  });
});

describe("looking", () => {
  it("keeps the sheet, the order and the words of each file while others are open, and after they are closed", async () => {
    await desk.open("b.xlsx");
    await desk.setSheet(1);
    desk.setSort({ column: 0, down: true });
    await desk.open("a.csv");
    desk.setSort({ column: 0, down: false });
    desk.setWords("pe");
    desk.scrolled(40, 0);
    expect(desk.view()?.rows).toEqual([0]);
    await desk.open("b.xlsx");
    expect([desk.front?.sheet, desk.view()?.sort]).toEqual([1, { column: 0, down: true }]);
    for (const f of [...desk.files]) desk.close(f);
    await settle();
    desk = fresh();
    const shown: unknown[] = [];
    desk.subscribe(() => { if (desk.front?.status === "ready") shown.push(desk.view()?.top); });
    await desk.open("a.csv");
    expect(shown[0]).toBe(40); // never at the top first
    expect(desk.view()).toMatchObject({ words: "pe", sort: { column: 0, down: false }, top: 40, rows: [0] });
    await desk.open("b.xlsx");
    expect([desk.front?.sheet, desk.view()?.sort]).toEqual([1, { column: 0, down: true }]);
  });

  it("does not move or hide a row while it is typed into", async () => {
    await desk.open("a.csv");
    desk.setSort({ column: 0, down: false });
    expect(desk.view()?.rows).toEqual([2, 1, 0]);
    desk.type(2, 0, "zebra");
    desk.addRow();
    expect(desk.view()?.rows).toEqual([2, 1, 0, 3]);
    await desk.undo();
    expect(desk.view()?.rows).toEqual([2, 1, 0]);
  });

  it("does not type over a formula", async () => {
    await desk.open("b.xlsx");
    await desk.setSheet(1);
    desk.type(0, 1, "7");
    expect([cell(0, 1), said()]).toEqual(["=SUM(A1)", "A formula works this cell out, so it cannot be typed over."]);
  });

  it("does not type under a joined cell of Excel, so that the rest can be saved", async () => {
    const f = await desk.open("b.xlsx"), v = desk.view();
    if (!v) throw new Error("no view");
    const joined = (_r: number, c: number) => c === 1;
    v.base = Object.assign(Object.create(v.base), { joined }); v.shown = v.base;
    desk.type(0, 1, "7");
    expect([cell(0, 1), said(), left()]).toEqual(["2", "This cell is joined with others in Excel. Type in the first of them.", 0]);
    desk.typeAll([{ row: 0, col: 0, text: "8" }, { row: 0, col: 1, text: "9" }]);
    expect(f.edits.count()).toBe(1);
  });

  it("goes to the sheet a step back was on", async () => {
    await desk.open("b.xlsx");
    desk.type(0, 0, "9");
    await desk.setSheet(1);
    expect([await desk.undo(), desk.front?.sheet]).toEqual([{ sheet: 0, row: 0, col: 0 }, 0]);
  });

  it("sets aside what is still being typed when the file is read anew, and never puts it into another row", async () => {
    await desk.open("a.csv");
    host.put("a.csv", "Item,Cost\nnew,1\npear,10\nfig,9\napple,100\n");
    // A cell that is typed in while the new file is read: the table asks for it when it leaves the front.
    let typing = false, reads = 0;
    desk.leaving = () => { if (typing) { typing = false; desk.type(0, 1, "11"); } };
    host.after = (op) => { if (op === "read" && ++reads === 2) typing = true; };
    await desk.look();
    host.after = undefined;
    desk.leaving?.();
    expect([[0, 1, 2, 3].map((r) => cell(r, 0)), cell(0, 1), cell(1, 1), desk.front?.notice]).toEqual([["new", "pear", "fig", "apple"], "1", "10", { kind: "aside", cells: 1 }]);
    desk.leaving = undefined;
  });

  it("shows what another app saved, and only asks when there are changes here", async () => {
    await desk.open("a.csv");
    desk.setSort({ column: 0, down: true });
    host.put("a.csv", "Item,Cost\nnew,1\n");
    await desk.look();
    expect([cell(0, 0), desk.view()?.sort, desk.front?.notice]).toEqual(["new", { column: 0, down: true }, null]);
    desk.type(0, 0, "mine");
    host.put("a.csv", CSV);
    await desk.look();
    expect([cell(0, 0), desk.front?.notice?.kind]).toEqual(["mine", "changed"]);
    // Written again with the same bytes: nothing to say.
    host.reset(); host.put("a.csv", CSV); desk = fresh();
    await desk.open("a.csv");
    desk.type(0, 0, "mine");
    host.put("a.csv", CSV);
    await desk.look();
    expect(desk.front?.notice).toBeNull();
  });

  it("says why a file does not open, and lets go of files not used lately but never of changes", async () => {
    await desk.open("gone.csv");
    expect([desk.front?.status, desk.front?.problem]).toEqual(["failed", "gone.csv is not in the workspace any more. It may have been moved, renamed or deleted."]);
    await expect(desk.open("../x.csv")).rejects.toThrow("outside your workspace");
    await expect(desk.open(".ssh/x.csv")).rejects.toThrow("passwords and keys");
    await expect(desk.open("old.xls")).rejects.toThrow("Save old.xls as one of those first");
    await desk.open("a.csv");
    desk.type(0, 0, "plum");
    for (let i = 0; i < 8; i++) { host.put(`f${i}.csv`, CSV); await desk.open(`f${i}.csv`); }
    expect(desk.files.map((f) => f.name)).toEqual(["a.csv", "f2.csv", "f3.csv", "f4.csv", "f5.csv", "f6.csv", "f7.csv"]);
  });

  it("opens a file of this computer to read, and goes on in its copy", async () => {
    const bytes = new TextEncoder().encode(CSV);
    await desk.openComputer("mine.csv", async () => bytes);
    desk.type(0, 0, "plum");
    expect([desk.front?.readOnly, cell(0, 0)]).toEqual(["computer", "pear"]);
    expect((await desk.saveCopy("", "mine.csv")).ok).toBe(true);
    expect([desk.front?.path, desk.front?.readOnly, desk.files.length]).toEqual(["mine.csv", null, 1]);
    expect(await desk.openComputer("photo.png", async () => bytes)).toBeNull();
    expect(said()).toBe("photo.png is not a table. Tables opens files that end in .xlsx, .csv or .tsv.");
  });

  it("stops opening when asked, and asks nothing of a workspace the person has left", async () => {
    let go = () => {};
    const opening = desk.openComputer("slow.csv", (signal) => new Promise((ok, no) => { go = () => ok(new Uint8Array()); signal.addEventListener("abort", () => no(new Error("stop"))); }));
    desk.stopOpening();
    go();
    await opening;
    expect([desk.files, host.toasts]).toEqual([[], []]);
    await desk.open("a.csv");
    desk.type(0, 0, "plum");
    host.workspace = "ws-b";
    host.calls = [];
    expect(await desk.save()).toBe(false);
    expect(host.calls).toEqual([]);
    host.workspace = "ws-a";
  });
});

describe("a long table", () => {
  const long = ["Kind,Cost", ...Array.from({ length: 6000 }, (_, i) => `${i % 3 ? "a" : "b"},${i % 7}`)].join("\n");
  const q = { measure: { of: "sum", column: 1 }, by: { column: 0 }, only: [], order: "most" } as const;
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it("is drawn before anything slow is worked out of it, and nothing slow is done while someone types in a cell", async () => {
    let typing = true;
    desk = new Desk({ disk: hostDisk("ws-a"), keep: new Keep(host.mini.kv, "ws-a"), settleMs: 0, toast: () => {}, toastError: () => {}, quiet: () => !typing });
    host.put("long.csv", long);
    await desk.open("long.csv");
    expect([desk.front?.status, desk.view()?.starters]).toEqual(["ready", null]);
    desk.ask({ ...q, only: [] });
    const before = desk.view()?.answer?.all.shown;
    desk.type(1, 1, "100");
    await wait(500);
    expect([desk.view()?.starters, desk.view()?.answer?.all.shown]).toEqual([null, before]);
    typing = false;
    await wait(700);
    expect(desk.view()?.starters?.length).toBeGreaterThan(0);
    expect(desk.view()?.answer?.all.value).toBe((Array.from({ length: 6000 }, (_, i) => i % 7).reduce((a, b) => a + b, 0)) - 1 + 100);
  });
});

it("shows a cell taken back even where a condition has left its row out", async () => {
  await desk.open("a.csv");
  desk.type(1, 0, "kiwi");
  desk.setOnly([{ column: 0, is: "any", values: ["pear"] }]);
  expect(desk.view()?.rows).toEqual([0]);
  expect(await desk.undo()).toMatchObject({ row: 1 });
  expect(desk.view()?.rows).toEqual([0, 1]);
});

describe("rows and columns of a file", () => {
  const rows = () => desk.view()?.rows.map((r) => cell(r, 0));

  it("are taken out, put in and renamed, saved, and taken back", async () => {
    await desk.open("a.csv");
    expect(await desk.removeRows([0, 2])).toBe(true);
    expect([rows(), left(), said()]).toEqual([["fig"], 2, "Removed 2 rows"]);
    const at = await desk.insertRow(0, false);
    desk.type(at as number, 0, "kiwi");
    await desk.renameColumn(1, " Price ");
    const c = await desk.addColumn();
    desk.type(1, c as number, "x");
    expect(await desk.save()).toBe(true);
    expect(host.text("a.csv")).toBe("Item,Price,Column 3\nkiwi,,\nfig,9,x\n");
    for (let i = 0; i < 6; i++) await desk.undo();
    expect(await desk.save()).toBe(true);
    expect(host.text("a.csv")).toBe(CSV);
  });

  it("are taken out by the hundred thousand, and as quickly from a table in many pieces", async () => {
    host.put("long.csv", `Id,Kind\n${Array.from({ length: 190_000 }, (_, i) => `${i},${i % 3}`).join("\n")}\n`);
    await desk.open("long.csv");
    expect(await desk.removeRows(Array.from({ length: 60_000 }, (_, i) => i * 3))).toBe(true);
    const before = performance.now();
    expect(await desk.removeRows(Array.from({ length: 129_000 }, (_, i) => i + 500))).toBe(true);
    expect(performance.now() - before).toBeLessThan(3000);
    expect([desk.view()?.shown.rows, cell(0, 0), cell(500, 0)]).toEqual([1000, "1", "189500"]);
    await desk.undo();
    expect([desk.view()?.shown.rows, cell(500, 0)]).toEqual([130_000, "751"]);
  }, 30_000);

  it("stay beside the row they were asked at in a table that is in another order", async () => {
    await desk.open("a.csv");
    desk.setSort({ column: 1, down: true });
    const at = await desk.insertRow(0, true); // below pear, which is the second of three here
    desk.type(at as number, 0, "new");
    expect(rows()).toEqual(["apple", "pear", "new", "fig"]);
  });

  it("come a second time right under the ones they were made from, in one step", async () => {
    await desk.open("a.csv");
    desk.setSort({ column: 1, down: true });
    expect(rows()).toEqual(["apple", "pear", "fig"]);
    const at = await desk.duplicateRows([2, 0]);
    expect([cell(at as number, 0), cell(at as number, 1)]).toEqual(["apple", "100"]);
    expect(rows()).toEqual(["apple", "pear", "apple", "pear", "fig"]);
    expect(await desk.save()).toBe(true);
    expect(host.text("a.csv")).toBe("Item,Cost\npear,10\napple,100\npear,10\nfig,9\napple,100\n");
    await desk.undo();
    expect(rows()).toEqual(["apple", "pear", "fig"]);
  });

  it("take the question, the conditions and the order along when a column goes", async () => {
    await desk.open("a.csv");
    desk.setSort({ column: 1, down: true });
    desk.start({ measure: { of: "sum", column: 1 }, only: [] });
    await desk.removeColumn(0);
    expect([desk.view()?.sort, desk.view()?.asked?.measure, desk.view()?.answer?.all.shown]).toEqual([{ column: 0, down: true }, { of: "sum", column: 0 }, "119"]);
    await desk.undo();
    expect(desk.view()?.asked?.measure).toEqual({ of: "sum", column: 1 });
    await desk.removeColumn(1);
    expect([desk.view()?.asked, desk.view()?.sort, rows()?.length]).toEqual([null, null, 3]);
  });

  it("come back when they were not saved, and only into a file that is still the same", async () => {
    await desk.open("a.csv");
    await desk.removeRows([1]); await desk.renameColumn(0, "Fruit"); desk.type(1, 1, "101");
    desk.close();
    await settle();
    desk = fresh();
    await desk.open("a.csv");
    expect([rows(), desk.view()?.shown.columns[0].name, cell(1, 1), desk.front?.notice]).toEqual([["pear", "apple"], "Fruit", "101", { kind: "back", cells: 3 }]);
    desk.close();
    await settle();
    host.put("a.csv", `${CSV}more,1\n`);
    desk = fresh();
    await desk.open("a.csv");
    expect(desk.front?.notice).toEqual({ kind: "aside", cells: 3 });
    await desk.putBack();
    expect([rows()?.length, said()]).toEqual([4, "Those changes no longer fit this file, so nothing was changed."]);
  });

  it("say why a workbook cannot, and go on in a CSV copy", async () => {
    await desk.open("b.xlsx");
    const f = desk.front;
    if (!f?.table) throw new Error("not open");
    f.table.refuses = async () => "A formula uses it.";
    expect(await desk.removeRows([0])).toBe(false);
    expect([f.refused, rows(), left()]).toEqual([{ words: "A formula uses it.", copy: true }, ["1"], 0]);
    await desk.copyAsCsv();
    expect([desk.front?.path, host.text("b, One.csv"), rows()]).toEqual(["b, One.csv", "x,y\r\n1,2\r\n", ["1"]]);
  });
});

describe("a table that is no file yet", () => {
  it("is typed from nothing, kept on this device, and saved under a name", async () => {
    await desk.begin();
    expect([left(), desk.view()?.shown.rows, desk.view()?.shown.columns.map((c) => c.unnamed)]).toEqual([0, 5, [true, true, true]]);
    desk.type(0, 0, "Tea"); desk.type(0, 1, "4.50"); await desk.renameColumn(0, "Item");
    desk.close();
    await settle();
    desk = fresh();
    const [kept] = await new Keep(host.mini.kv, "ws-a").made();
    expect([kept.name, kept.columns]).toEqual(["New table", ["Item", "", ""]]);
    await desk.make(kept);
    expect([left() > 0, cell(0, 1), desk.view()?.shown.columns[1].kind]).toEqual([true, "4.50", "number"]);
    expect(await desk.saveMade("a.csv")).toEqual({ ok: false, words: "There is already a file called a.csv there. Choose another name." });
    expect(await desk.saveMade("Tea.csv")).toEqual({ ok: true, path: "Tea.csv" });
    await settle();
    expect([host.text("Tea.csv"), desk.front?.path, left(), await new Keep(host.mini.kv, "ws-a").made()]).toEqual(["Item,Column 2\r\nTea,4.50\r\n", "Tea.csv", 0, []]);
  });

  it("leaves nothing behind when nothing was typed", async () => {
    await desk.begin();
    desk.close();
    await settle();
    expect([desk.files, await new Keep(host.mini.kv, "ws-a").made()]).toEqual([[], []]);
  });

  it("takes a pasted table with its names, also one wider than it is", async () => {
    await desk.begin();
    const lines = [["Name", "Cost", "Day", "Shop"], ["Tea", "4", "2026-01-02", "Corner"], ["Cake", "5", "2026-01-03", "Market"]];
    desk.typeAll(lines.flatMap((l, row) => l.map((text, col) => ({ row, col, text }))));
    expect([desk.view()?.shown.columns.map((c) => c.name), cell(1, 3)]).toEqual([lines[0], "Market"]);
    await desk.undo();
    expect(left()).toBe(0);
  });

  it("comes back whole, however many rows it has and however much one cell holds", async () => {
    const long = "a word ".repeat(5000), rows = [[long], ["\u200fשלום"], ...Array.from({ length: 60_000 }, (_, i) => [String(i)])];
    await desk.make({ name: "Pasted table", columns: ["All"], rows });
    desk.type(2, 0, "first");
    desk.close();
    await vi.waitFor(async () => expect(host.kv.size).toBeGreaterThan(0));
    await settle();
    const [kept] = await new Keep(host.mini.kv, "ws-a").made();
    expect([kept?.rows.length, kept?.rows[0]?.[0] === long, kept?.rows[1]?.[0], kept?.rows[2]?.[0]]).toEqual([60_002, true, "\u200fשלום", "first"]);
  });

  it("goes into its file with what was typed while it was written", async () => {
    await desk.begin();
    desk.type(0, 0, "Tea");
    let more = true;
    host.fault = (op) => { if (op === "rename" && more) { more = false; desk.type(1, 0, "Cake"); } };
    const r = await desk.saveMade("Tea.csv");
    host.fault = undefined;
    await settle();
    expect([r, host.text("Tea.csv"), desk.front?.path, cell(1, 0)]).toEqual([{ ok: true, path: "Tea.csv" }, "Column 1\r\nTea\r\nCake\r\n", "Tea.csv", "Cake"]);
    expect(host.names()).toEqual(["Tea.csv", "a.csv", "b.xlsx"]);
  });

  it("is still in the list when very many are kept", async () => {
    const keep = new Keep(host.mini.kv, "ws-a"), made = (key: string, at: number) => ({ key, name: `Table ${at}`, at, columns: ["a"], rows: [["1"]] });
    // Keys that begin alike among them: storage gives a hundred at a time, by their keys.
    for (let i = 0; i < 150; i++) await keep.keepMade(made(`b${i.toString(36).padStart(7, "0")}`, i));
    for (let i = 150; i < 290; i++) await keep.keepMade(made(`${(i % 36).toString(36)}${i.toString(36).padStart(7, "x")}`, i));
    const all = await keep.made();
    expect([all.length, new Set(all.map((m) => m.key)).size, all[0].name, all.at(-1)?.name]).toEqual([290, 290, "Table 289", "Table 0"]);
  });

  it("takes very many pasted cells", async () => {
    await desk.begin();
    desk.typeAll(Array.from({ length: 180_000 }, (_, i) => ({ row: Math.floor(i / 3), col: i % 3, text: i < 3 ? `Name ${i}` : String(i) })));
    expect([desk.view()?.shown.columns.map((c) => c.name), desk.view()?.shown.rows, cell(0, 0)]).toEqual([["Name 0", "Name 1", "Name 2"], 59_999, "3"]);
  }, 30_000);

  it("writes what a page said as text, never as a formula", async () => {
    await desk.make({ name: "Prices", columns: ["Item", "Note"], rows: [["Tea", "=HYPERLINK(\"http://x\")"], ["-5", "+cmd|x"]] });
    await desk.saveMade("Prices.csv");
    expect(host.text("Prices.csv")).toBe("Item,Note\r\nTea,\"'=HYPERLINK(\"\"http://x\"\")\"\r\n-5,\"'+cmd|x\"\r\n");
  });
});

describe("a closed file whose changes this device could not keep", () => {
  it("is open again with them, and says so", async () => {
    await desk.open("a.csv");
    const real = { ...host.mini.kv }, full = async () => { throw Object.assign(new Error("database or disk is full"), { code: "internal" }); };
    Object.assign(host.mini.kv, { set: full, compareExchange: full });
    desk.type(0, 0, "plum");
    desk.close();
    await settle();
    Object.assign(host.mini.kv, real);
    expect(desk.files.map((f) => f.name)).toEqual(["a.csv"]);
    desk.show(desk.files[0] ?? null);
    expect([cell(0, 0), left()]).toEqual(["plum", 1]);
    expect(said()).toMatch(/^Your 1 change to a\.csv could not be kept/);
  });
});

describe("one file open in two windows", () => {
  const wait = () => new Promise((r) => setTimeout(r, 25));
  it("keeps the unsaved changes of both when Mini quits, and says so when the file is opened again", async () => {
    const a = desk, b = fresh();
    await a.open("a.csv"); await b.open("a.csv");
    a.type(0, 0, "plum"); a.type(1, 0, "kiwi");
    await wait();
    b.type(2, 1, "120");
    await wait();
    a.flush(); b.flush();
    await wait();
    desk = fresh();
    await desk.open("a.csv");
    expect(desk.front?.notice).toEqual({ kind: "aside", cells: 2 });
    expect(cell(2, 1)).toBe("120");
    await desk.putBack();
    expect([cell(0, 0), cell(1, 0), cell(2, 1), left()]).toEqual(["plum", "kiwi", "120", 3]);
  });
  it("keeps the other window's changes when this one saves or takes its own back", async () => {
    const a = desk, b = fresh();
    await a.open("a.csv"); await b.open("a.csv");
    b.type(1, 1, "12");
    await wait();
    a.type(0, 0, "plum");
    await wait();
    a.type(1, 0, "kiwi");
    b.type(2, 1, "120"); // the newest words are b's now
    await wait();
    expect(await a.save()).toBe(true);
    await wait();
    desk = fresh();
    await desk.open("a.csv");
    expect(desk.front?.notice).toEqual({ kind: "aside", cells: 2 });
    await desk.putBack();
    expect([cell(0, 0), cell(1, 1), cell(2, 1)]).toEqual(["plum", "12", "120"]);
  });
  it("sets nothing aside when only this window changes the file, however fast", async () => {
    await desk.open("a.csv");
    for (const w of ["p", "pl", "plu", "plum"]) { desk.type(0, 0, w); desk.flush(); }
    await wait();
    desk = fresh();
    await desk.open("a.csv");
    expect([desk.front?.notice, cell(0, 0)]).toEqual([{ kind: "back", cells: 1 }, "plum"]);
  });
});

describe("the question before this one", () => {
  const sum = { measure: { of: "sum" as const, column: 1 }, only: [] }, rows = { measure: { of: "rows" as const }, only: [] };
  it("comes back with its words and conditions, one after another", async () => {
    await desk.open("a.csv");
    desk.ask(sum, { words: "total cost" });
    expect(desk.view()?.past).toEqual([]);
    desk.say({ words: "how many" }); // typed into the field before it is asked
    desk.ask(rows, { words: "how many" });
    desk.change({ ...rows, by: { column: 0 } });
    desk.back();
    expect([desk.view()?.asked, desk.view()?.talk.words]).toEqual([{ measure: { of: "rows" } }, "how many"]);
    desk.back();
    expect([desk.view()?.asked, desk.view()?.talk.words, desk.view()?.answer?.all.shown]).toEqual([{ measure: { of: "sum", column: 1 } }, "total cost", "119"]);
    desk.back();
    expect(desk.view()?.asked).toEqual({ measure: { of: "sum", column: 1 } });
  });
  it("is one step back from a condition with several values ticked, and is forgotten with the answer or a column", async () => {
    await desk.open("a.csv");
    desk.ask(sum);
    for (const values of [["pear"], ["pear", "fig"], ["pear", "fig", "apple"]]) desk.change({ ...sum, only: [{ column: 0, is: "any", values }] });
    expect(desk.view()?.past).toHaveLength(1);
    desk.back();
    expect([desk.view()?.only, desk.view()?.answer?.all.shown]).toEqual([[], "119"]);
    desk.ask(rows);
    desk.putAway();
    expect(desk.view()?.past).toEqual([]);
    desk.ask(sum); desk.ask(rows);
    await desk.removeColumn(0);
    expect(desk.view()?.past).toEqual([]);
  });
});
