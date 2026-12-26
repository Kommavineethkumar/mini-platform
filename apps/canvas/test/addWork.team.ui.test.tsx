// @vitest-environment happy-dom
// Add to a task… on a team board (addWork.ts over the relay in teamNet.ts): what opens Board for the selection and for the whole
// board, that a view-only member is not offered it, what is said when it can't be sent, and that a teammate who follows the way back lands
// on the same frame. Nothing is written to the board on the way.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { CollabRole } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, params: {} as unknown, apps: [] as unknown, openView: vi.fn() }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "acc_1/ws_1" }; }, settings: {},
      get view() { return { params: mocks.params }; }, on: () => () => {}, handle, duplicate: real.makeDuplicate(handle),
      request: async () => mocks.apps,
      ui: { setTitle: () => {}, toast: vi.fn(), openView: (o: unknown) => mocks.openView(o) },
      activeInterval: () => () => {},
    },
  };
});
import { App } from "../src/App";
import { ONLY_HERE } from "../src/addWork";
import type { CanvasRoom } from "../src/collab";
import type { BoxShape, Shape, ShapeId } from "../src/model";
import { closeMenus, menuRows, moreRow, rowLabel } from "./fixtures/boardMenus";
import { fakeCollab, relay, teamScope } from "./teamNet";

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (t: string) => ({ width: 7 * String(t).length }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const FRAME = "s1:1" as ShapeId, NOTE = "s1:2" as ShapeId;
const shape = (o: Partial<BoxShape>): BoxShape => ({ kind: "frame", parent: { id: "root", pos: "a" }, x: 0, y: 0, w: 300, h: 200, rot: 0, fill: "accent", stroke: "accent", ...o });
const el = document.createElement("div");
document.body.append(el);
const tick = async (ms = 40) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const canvas = () => { const c = el.querySelector("canvas"); if (!c) throw new Error("no canvas"); return c; };

let net: ReturnType<typeof relay>;
let asha: CanvasRoom;
const mount = async (role: CollabRole, params: unknown = {}, self = { id: "usr_me", name: "Me" }) => {
  mocks.params = params;
  mocks.collab = fakeCollab(teamScope(role, self), net).collab;
  await act(async () => { render(<App />, el); });
  await tick(80);
};
/** The view starts at -40, -40 at 100%, so client = board + 40. */
const rightClick = async (x: number, y: number) => {
  await act(async () => { canvas().dispatchEvent(new MouseEvent("contextmenu", { clientX: x + 40, clientY: y + 40, bubbles: true, cancelable: true, button: 2 })); });
  await tick();
};
const press = async (row: HTMLElement | null | undefined, what: string) => {
  if (!row) throw new Error(`no "${what}"`);
  await act(async () => { row.click(); });
  await tick(60);
};
const LABEL = "Add to a task…", SELECTION = "Selection";
const inMenu = async (label: string) => {
  const menu = document.querySelector('[role="menu"]')?.getAttribute("aria-label") ?? SELECTION;
  const find = (l: string) => menuRows(menu).find((b) => rowLabel(b) === l);
  if (!find(label) && find("More…")) await press(find("More…"), "More…");
  await press(find(label), label);
};
const opened = () => mocks.openView.mock.calls.map((c) => c[0] as { app: string; view: string; params: { addWork: Record<string, unknown> } });

beforeEach(async () => {
  mocks.openView.mockReset();
  mocks.apps = [{ id: "dev.mini.teamboard", enabled: true }];
  net = relay();
  asha = (await fakeCollab(teamScope("member", { id: "usr_asha", name: "Asha" }), net).collab.room<Shape, never>("canvas")) as CanvasRoom;
  await asha.batch([
    { op: "set", id: FRAME, value: shape({ text: "Checkout flow" }), ifSeq: 0 },
    { op: "set", id: NOTE, value: shape({ kind: "sticky", parent: { id: "root", pos: "b" }, x: 500, w: 160, h: 160, text: "Ask legal\n\n3 votes" }), ifSeq: 0 },
  ]);
});
afterEach(async () => { await closeMenus(); render(null, el); asha.close(); });

it("sends a teammate's frame with its name and the way back, and the way back opens on it for someone else", async () => {
  await mount("member");
  const before = net.log.length;
  await rightClick(100, 100);
  await inMenu(LABEL);
  expect(opened()).toHaveLength(1);
  const [sent] = opened();
  expect(sent).toMatchObject({ app: "dev.mini.teamboard", view: "main", params: { addWork: { v: 1, from: "canvas", title: "Checkout flow", back: { go: FRAME } } } });
  expect(Object.keys(sent?.params ?? {})).toEqual(["addWork"]);
  expect(Object.keys(sent?.params.addWork ?? {})).toEqual(["v", "id", "at", "from", "title", "back"]);
  expect(net.log.length).toBe(before);
  // Priya presses Open on the task: her Canvas shows and selects the same frame.
  render(null, el);
  await mount("member", sent?.params.addWork.back, { id: "usr_priya", name: "Priya" });
  await tick(100);
  expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes, 1 selected");
});

it("offers the whole board in More with nothing selected, and the selection's own words with one", async () => {
  await mount("member");
  const row = await moreRow(LABEL, el);
  expect(row?.textContent).toContain("This board");
  await press(row, LABEL);
  expect(opened().at(-1)?.params.addWork).toMatchObject({ title: "Design", back: {} });
  await rightClick(560, 80);
  await closeMenus();
  const again = await moreRow(LABEL, el);
  expect(again?.textContent).toContain("Selection");
  await press(again, LABEL);
  // The sticky's idea, not its votes.
  expect(opened().at(-1)?.params.addWork).toMatchObject({ title: "Ask legal", back: { go: NOTE } });
});

it("is not offered to someone whose access is view only, since Board would refuse the link", async () => {
  await mount("viewer");
  expect(await moreRow(LABEL, el)).toBeFalsy();
  await closeMenus();
  await rightClick(100, 100);
  const rows = [...document.querySelectorAll('[role^="menuitem"]')].map((b) => b.textContent ?? "");
  expect(rows.some((r) => r.startsWith("Zoom to selection"))).toBe(true);
  expect(rows.some((r) => r.startsWith(LABEL))).toBe(false);
  expect(opened()).toEqual([]);
});

it("says so when Board is missing or off, and opens nothing", async () => {
  mocks.apps = [];
  await mount("member");
  await press(await moreRow(LABEL, el), LABEL);
  expect(el.textContent).toContain("Board is not installed here. Install it from the Library, then try again.");
  mocks.apps = [{ id: "dev.mini.teamboard", enabled: false }];
  await press(await moreRow(LABEL, el), LABEL);
  expect(el.textContent).toContain("Board is turned off. Turn it on in the Library, then try again.");
  expect(opened()).toEqual([]);
});

it("does not put a board that only this device has on a team's task", async () => {
  await mount("member", { board: "canvas.copy.mine" });
  await press(await moreRow(LABEL, el), LABEL);
  expect(el.textContent).toContain(ONLY_HERE);
  expect(opened()).toEqual([]);
});
