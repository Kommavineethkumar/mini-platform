// @vitest-environment happy-dom
// The way of the Editor's drawing onto a board (src/codemap/useCodeArrival.ts): the board it is for, once, and never on one that can't take it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useCodeArrival, type CodeArrivalHost } from "../src/codemap/useCodeArrival";
import { buildTree, type ShapeId } from "../src/model";

const BOARD = "canvas.copy.11111111-1111-4111-8111-111111111111";
const lines = (id: string, own?: unknown) => ({ fromEditor: { v: 1, id, at: Date.now(), title: "isFree", ...(own ? { own } : {}), lines: { place: "src/a.ts, line 3", short: "a.ts, line 3", text: "x", source: { kind: "file", path: "src/a.ts", line: 3 } } } });
let root: HTMLDivElement, host: CodeArrivalHost, take: (p: unknown) => boolean, board: string | null, kept: Map<string, unknown>, n = 0;
const View = () => { take = useCodeArrival({ ...host, board }); return null; };
const draw = () => act(() => { render(<View />, root); });
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 130)); }); };
beforeEach(() => {
  board = null; kept = new Map(); root = document.body.appendChild(document.createElement("div"));
  const go = (b: string | null) => { board = b; draw(); };
  host = {
    kv: { get: async (k: string) => kept.get(k), set: async (k: string, v: unknown) => { kept.set(k, v); } } as never, ready: () => true, board: null, openBoard: vi.fn(go),
    boards: { can: true, make: vi.fn(async (_title: string, id = "canvas.copy.new") => { go(id); return id; }) }, boardReady: async () => {}, status: "live", readOnly: false, past: false, presenting: false, settle: () => true,
    target: () => ({ doc: new Map(), tree: buildTree(new Map()), beside: null, anchor: { x: 0, y: 0 }, nextId: () => `t:${++n}` as ShapeId, shared: board === null }), commit: vi.fn(() => true), show: vi.fn(), toast: vi.fn(),
  };
  draw();
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); });

it("leaves what is not the Editor's to the others", () => { expect([take({}), take({ handoff: {} }), take(null)]).toEqual([false, false, false]); });

it("makes the canvas it is for, by its name, and puts it there once, also after a reload", async () => {
  const p = lines("aaaaaaaa1", { board: BOARD, title: "Code from a.ts" });
  expect([take(p), take(p)]).toEqual([true, true]);
  await settle();
  expect(host.boards.make).toHaveBeenCalledExactlyOnceWith("Code from a.ts", BOARD);
  expect(host.commit).toHaveBeenCalledTimes(1);
  expect(host.show).toHaveBeenCalledWith(expect.anything(), "From Editor: isFree", expect.stringContaining("Open in Editor"));
  act(() => { render(null, root); });
  draw();
  take(p);
  await settle();
  expect(host.commit).toHaveBeenCalledTimes(1);
});

it("goes on the board of this place when that was chosen, from one's own too, without the folders of its path", async () => {
  board = BOARD; draw();
  take(lines("aaaaaaaa2"));
  await settle();
  expect(host.openBoard).toHaveBeenCalledWith(null);
  expect(JSON.stringify(vi.mocked(host.commit).mock.calls[0]?.[0][0])).toContain("isFree\\na.ts, line 3\\n\\nx");
});

it("says why it can't, and adds nothing", async () => {
  host.readOnly = true; draw();
  take(lines("aaaaaaaa3"));
  await settle();
  expect(host.toast).toHaveBeenCalledWith(expect.stringContaining("view only"));
  host.readOnly = false; host.boards.can = false; draw();
  take(lines("aaaaaaaa4", { title: "X" }));
  await settle();
  expect(host.toast).toHaveBeenLastCalledWith(expect.stringContaining("can't be made here"));
  take({ fromEditor: { v: 9 } });
  expect(host.toast).toHaveBeenLastCalledWith("Canvas could not read what was sent. Try again from the Editor.");
  expect(host.commit).not.toHaveBeenCalled();
});
