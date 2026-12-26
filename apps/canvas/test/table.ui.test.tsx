// @vitest-environment happy-dom
// Tables on the real Canvas: the tool puts one down ready to type in, the keys go from cell to cell, rows and columns come and go, a
// spreadsheet pastes in and out, and a teammate typing in the next cell keeps their work through a write and through an Undo. The
// rooms are the SDK's real ones over a stand-in portal (teamNet.ts); the 2D context is faked.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { CollabRole } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, kv: undefined as unknown, settings: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    get collab() { return mocks.collab; }, get kv() { return mocks.kv; }, get messages() { return undefined; }, get context() { return { workspace: "ws_1" }; },
    get settings() { return mocks.settings; }, view: { params: {} }, on: () => () => {}, ui: { setTitle: vi.fn(), toast: vi.fn() }, activeInterval: () => () => {},
  },
}));
import { App } from "../src/App";
import { liveCell, type CanvasRoom } from "../src/collab";
import { commands } from "../src/commands";
import type { BoxShape, Shape, ShapeId } from "../src/model";
import { cellKey, makeTable, sizedTable, tableOf, tableRows, withCells, type Table } from "../src/table";
import { fakeCollab, fakeKv, relay, teamScope } from "./teamNet";

const must = <T,>(v: T | undefined | null, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (s: string) => ({ width: s.length * 7 }) : () => {}) })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
for (const [prop, size] of [["clientWidth", 1000], ["clientHeight", 700]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const host = document.createElement("div");
document.body.append(host);
let net: ReturnType<typeof relay>;
const opened: { close(): void }[] = [];
beforeEach(() => { net = relay(); mocks.kv = fakeKv(); mocks.settings = {}; });
afterEach(() => { render(null, host); for (const r of opened.splice(0)) r.close(); mocks.collab = undefined; });

const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const teammate = async (name = "Asha"): Promise<CanvasRoom> => {
  const room = (await fakeCollab(teamScope("member", { id: `usr_${name.toLowerCase()}`, name }), net).collab.room<Shape, never>("canvas")) as unknown as CanvasRoom;
  opened.push(room);
  return room;
};
const mount = async (role: CollabRole = "member") => { mocks.collab = fakeCollab(teamScope(role), net).collab; await act(async () => { render(<App />, host); }); await tick(40); };
const T = "ash:1" as ShapeId;
/** A board with one table on it, 280 by 114 at (100, 100): the view starts at (-40, -40), so on the page it is at 140. */
const board = async (rows = [["Owner", "Budget"], ["Priya", "1200"], ["Dev", "900"]], role: CollabRole = "member") => {
  const asha = await teammate();
  const shape = sizedTable({ kind: "table", parent: { id: "root", pos: "V" }, x: 100, y: 100, w: 1, h: 1, rot: 0, fill: "neutral", stroke: "neutral", table: makeTable(rows, { head: true }) } as BoxShape);
  await asha.batch([{ op: "arr", key: "coords", value: { relativeAfter: 0 } }, { op: "set", id: T, value: shape, ifSeq: 0 }]);
  await mount(role);
  return asha;
};
const stored = (id: string = T): BoxShape => must(net.entries.get(id), id).value as BoxShape;
const table = (id: string = T): Table => must(tableOf(stored(id)), "table");
const words = (id: string = T) => tableRows(table(id));
const canvas = () => must(host.querySelector("canvas"), "canvas");
const field = () => host.querySelector<HTMLTextAreaElement>(".table-field");
const at = async (el: Element, type: string, x: number, y: number, o: PointerEventInit = {}) => { await act(async () => { el.dispatchEvent(new PointerEvent(type, { clientX: x + 40, clientY: y + 40, bubbles: true, cancelable: true, button: 0, pointerId: 1, ...o })); }); };
const click = async (x: number, y: number, o: PointerEventInit = {}) => { const el = host.querySelector(".table-cells") ?? canvas(); await at(el, "pointerdown", x, y, o); await at(el, "pointerup", x, y, o); await tick(); };
const key = async (k: string, o: KeyboardEventInit = {}) => { await act(async () => { must(field(), "field").dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await tick(); };
const type = async (text: string) => { await act(async () => { const f = must(field(), "field"); f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); }); };
const press = async (label: string) => { const b = [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.getAttribute("aria-label") === label || x.textContent?.trim() === label); await act(async () => { must(b, label).click(); }); await tick(); };
/** Into the table: a click selects it, a second one puts the cell under it in hand. */
const into = async (x: number, y: number) => { await click(x, y); await click(x, y); };
const clip = (type: string, data: Record<string, string>) => { const d = { ...data }; const e = new Event(type, { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown }; Object.defineProperty(e, "clipboardData", { value: { getData: (k: string) => d[k] ?? "", setData: (k: string, v: string) => { d[k] = v; }, types: Object.keys(d), files: [], items: [] } }); return { e: e as unknown as ClipboardEvent, d }; };

it("puts a table down from its tool, ready to type in, and one Undo takes a cell back", async () => {
  await mount();
  await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "g", bubbles: true })); });
  await click(100, 100);
  const [id] = [...net.entries.keys()];
  expect(words(id)).toEqual([["", "", ""], ["", "", ""], ["", "", ""], ["", "", ""]]);
  expect(field()?.getAttribute("aria-label")).toBe("Column A, row 1, empty");
  await type("Owner"); await key("Tab"); await type("Due"); await key("Enter");
  expect(words(id)[0]).toEqual(["Owner", "Due", ""]);
  // Down a row, in the column it was typed in, and the headings name the cell.
  expect(field()?.getAttribute("aria-label")).toBe("Due, row 2, empty");
  await key("z", { ctrlKey: true });
  expect(words(id)[0]).toEqual(["Owner", "", ""]);
  await key("z", { ctrlKey: true, shiftKey: true });
  expect(words(id)[0]).toEqual(["Owner", "Due", ""]);
  await key("Escape");
  expect(field()).toBeNull();
});

it("goes into a cell by a second click, types over it, and Escape leaves it as it was", async () => {
  await board();
  await click(120, 160);
  expect(field()).toBeNull();
  await click(120, 160);
  expect(field()?.getAttribute("aria-label")).toBe("Owner, row 2: Priya");
  await type("Nope"); await key("Escape");
  expect(words()[1]).toEqual(["Priya", "1200"]);
  await key("Enter");
  expect(field()?.value).toBe("Priya");
  await type("Priya R"); await key("Enter");
  expect(words()[1]).toEqual(["Priya R", "1200"]);
  await key("ArrowRight"); await key("Delete");
  expect(words()[2]).toEqual(["Dev", ""]);
  // Past the last cell Tab makes a new row.
  await key("Tab");
  expect(words()).toHaveLength(4);
  expect(field()?.getAttribute("aria-label")).toBe("Owner, row 4, empty");
});

it("keeps a teammate's cell when both type at once, and when one of them takes theirs back", async () => {
  const asha = await board(), t = table(), k = (r: number, c: number) => cellKey(t.rows[r]!.id, t.cols[c]!.id);
  await into(120, 160);
  await type("Meera");
  // Asha's change gets to the portal first, and is on its way here while this one is written against the table before it.
  net.hold("usr_me");
  const was = must(asha.get(T)).value as BoxShape;
  await asha.batch([{ op: "set", id: T, value: { ...was, table: withCells(must(tableOf(was)), [[k(2, 1), "950"]]) } as Shape, base: was }]);
  await key("Enter");
  net.release("usr_me");
  await tick(40);
  expect(words()).toEqual([["Owner", "Budget"], ["Meera", "1200"], ["Dev", "950"]]);
  const now = must(asha.get(T)).value as BoxShape;
  await act(async () => { await asha.batch([{ op: "set", id: T, value: { ...now, table: withCells(must(tableOf(now)), [[k(2, 0), "Devika"]]) } as Shape, base: now }]); });
  await tick(40);
  await key("z", { ctrlKey: true });
  await tick(40);
  expect(words()).toEqual([["Owner", "Budget"], ["Priya", "1200"], ["Devika", "950"]]);
});

it("tells a teammate which cell someone is in, and draws the ring of theirs", async () => {
  const asha = await board(), me = () => { const p = asha.presence().find((x) => x.id === "usr_me"); return p ? liveCell(p) : null; };
  const t = table(), spot = (r: number, c: number) => cellKey(must(t.rows[r]).id, must(t.cols[c]).id);
  expect(me()).toBeNull();
  await into(150, 160); await tick(120);
  expect(me()).toEqual({ id: T, cell: spot(1, 0) });
  await key("ArrowRight"); await key("5"); await type("50"); await tick(120);
  expect(me()?.cell).toBe(spot(1, 1));
  await key("Escape"); await key("Escape"); await tick(120);
  expect(me()).toBeNull();
  // Theirs: a cell that is there, one that is not, and one that does not read all leave the board standing.
  for (const cell of [spot(2, 1), "gone.gone", 7]) { asha.setPresence({ selection: [T], live: { cell: { id: T, cell } } } as never); await tick(120); }
  expect(host.querySelector("canvas")).not.toBeNull();
});
it("hands back what was typed for a cell someone else changed, and never writes over theirs", async () => {
  const asha = await board(), t = table();
  await into(120, 160);
  await type("Meera");
  const was = must(asha.get(T)).value as BoxShape;
  await act(async () => { await asha.batch([{ op: "set", id: T, value: { ...was, table: withCells(must(tableOf(was)), [[cellKey(t.rows[1]!.id, t.cols[0]!.id), "Ravi"]]) } as Shape, base: was }]); });
  await tick(40);
  await key("Enter");
  expect(words()[1]![0]).toBe("Ravi");
  expect([...host.querySelectorAll<HTMLTextAreaElement>("textarea")].some((x) => x.value === "Meera") || host.textContent?.includes("Meera")).toBe(true);
});

it("adds, moves, colours and deletes rows and columns from its bar, menu and keys", async () => {
  await board();
  await into(120, 160);
  await press("Add a row under this one");
  expect(words().map((r) => r[0])).toEqual(["Owner", "Priya", "", "Dev"]);
  await key("ArrowDown", { altKey: true });
  expect(words().map((r) => r[0])).toEqual(["Owner", "Priya", "Dev", ""]);
  await press("Add a column to the right");
  expect(words()[0]).toEqual(["Owner", "", "Budget"]);
  await press("Cell colour: none"); await press("Green");
  expect(Object.values(stored().table ? table().raw.fills : {})).toEqual(["ok"]);
  await press("Heading row");
  expect(table().head).toBe(false);
  await press("More for this table"); await press("Delete column");
  expect(words()[0]).toEqual(["Owner", "Budget"]);
  await press("More for this table"); await press("Delete row");
  expect(words()).toHaveLength(3);
});

it("copies a range as a spreadsheet does, and pastes rows that make the table larger", async () => {
  await board();
  await into(120, 160);
  await key("ArrowRight", { shiftKey: true }); await key("ArrowDown", { shiftKey: true });
  const out = clip("copy", {});
  await act(async () => { must(field()).dispatchEvent(out.e); });
  expect(out.d["text/plain"]).toBe("Priya\t1200\nDev\t900");
  expect(out.d["text/html"]).toContain("<td>Priya</td>");
  await key("ArrowDown");
  await act(async () => { must(field()).dispatchEvent(clip("paste", { "text/plain": "x\ty\tz\n1\t2\t3\n" }).e); });
  await tick();
  expect(words().at(-1)).toEqual(expect.arrayContaining(["1", "2"]));
  expect(words()[0]).toHaveLength(4);
});

it("makes a table of rows pasted on the board, and leaves an outline an outline", async () => {
  await mount();
  await act(async () => { document.body.dispatchEvent(clip("paste", { "text/plain": "City\tPeople\nPune\t7,000,000\nKochi\t700,000\n" }).e); });
  await tick(40);
  const [id] = [...net.entries.keys()].filter((x) => stored(x)?.kind === "table");
  expect(words(must(id))).toEqual([["City", "People"], ["Pune", "7,000,000"], ["Kochi", "700,000"]]);
  expect(table(must(id)).head).toBe(true);
  expect(table(must(id)).cols[1]!.align).toBe("right");
});

it("sizes its columns when the shape is resized, and writes no size of its own", async () => {
  await board();
  await click(120, 160);
  // The corner at (380, 214).
  await at(canvas(), "pointerdown", 380, 214); await at(canvas(), "pointermove", 480, 254); await at(canvas(), "pointermove", 520, 294); await at(canvas(), "pointerup", 520, 294);
  await tick(40);
  expect(stored().w).toBe(280);
  const s = sizedTable(stored());
  expect(s.w).toBeGreaterThan(380); expect(s.h).toBeGreaterThan(150);
  expect(table().cols[0]!.w).toBe(table().cols[1]!.w);
});

it("can be read and copied on a board that is view only, and nothing in it changes", async () => {
  await board(undefined, "viewer");
  await into(120, 160);
  expect(field()?.readOnly).toBe(true);
  expect(host.querySelector(".table-bar, .table-add")).toBeNull();
  await key("Delete"); await key("Enter");
  const out = clip("copy", {});
  await act(async () => { must(field()).dispatchEvent(out.e); });
  expect(out.d["text/plain"]).toBe("Priya");
  expect(words()[1]).toEqual(["Priya", "1200"]);
});

it("is deleted, brought back and in the command menu like any shape", async () => {
  await board();
  await click(120, 160);
  await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })); });
  await tick(40);
  expect(net.entries.get(T)?.tomb).toBe(true);
  await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true })); });
  await tick(40);
  expect(words()).toHaveLength(3);
  expect(commands.list().map((c) => c.id)).toEqual(expect.arrayContaining(["table.new", "table.paste", "table.row", "table.column"]));
});
