// @vitest-environment happy-dom
// A build session's cards that are done on the Board and not here (doneOnBoard.ts): the line that offers to move them, its Undo,
// who sees it and what it waits for.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sharedRoom } from "./support/sharedRoom";

const fx = vi.hoisted(() => ({ room: null as unknown, scope: {} as object, call: vi.fn(), cap: vi.fn(), settings: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: { scope: () => fx.scope, onScope: () => () => {}, room: async () => fx.room },
    context: { account: "acc", org: "org", workspace: "ws_1" }, visible: true, cap: fx.cap, call: fx.call, onActive: () => () => {},
    onViewParams: () => () => {}, activeInterval: () => () => {}, settings: fx.settings, on: () => () => {}, request: async () => [], kv: { get: async () => undefined, set: async () => {} },
    ui: { setTitle: () => {}, openView: vi.fn(), toastError: vi.fn() },
  },
}));
import { cardTaskId } from "../src/cardTaskItems";
import { standing, type BoardRead } from "../src/cardTasks";
import { doneOnBoard, doneOnBoardText, moveDoneLabel } from "../src/doneOnBoard";
import { boardOf, LANES, stackId, type Card, type Entry, type Item, type Kind } from "../src/model";
import { Session } from "../src/Session";

const LIST = "teamboard.tasks.list.v1", asha = { id: "me", name: "Asha" };
const card = (id: string, lane: string, at = 1): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane, by: asha, at } });
const link = (of: string): Entry<Item> => ({ id: cardTaskId(of), value: { t: "task", card: of, title: of, by: asha, at: 1, state: "made", task: `t_${of}` } });
const task = (of: string, columnId: string) => ({ id: `t_${of}`, title: of, columnId });

let root: HTMLDivElement, shared: ReturnType<typeof sharedRoom>, tasks: object[], clock: number;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  localStorage.clear(); sessionStorage.clear(); delete fx.settings.labsStacks;
  shared = sharedRoom([card("a", "todo"), card("b", "doing", 2), card("c", "doing", 3), card("d", "done", 4), card("e", "todo", 5), ...["a", "b", "c", "d"].map(link)]);
  tasks = [task("a", "done"), task("b", "done"), task("c", "todo"), task("d", "done")];
  clock = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  fx.cap.mockReset().mockImplementation(async () => ({ actions: [{ id: LIST }, { id: "teamboard.task.create.v1" }] }));
  fx.call.mockReset().mockImplementation(async (action: string) => (action === LIST ? { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [...tasks] } : { tasks: [], total: 0 }));
});
afterEach(async () => { await act(() => render(null, root)); document.body.innerHTML = ""; vi.restoreAllMocks(); });
const flush = async (ms = 10) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
async function open({ kind = "build" as Kind, readOnly = false } = {}) {
  const room = shared.as(asha, readOnly);
  fx.scope = { ...room.scope, account: "acc", orgId: "org", workspaceId: "ws_1" };
  fx.room = { ...room, scope: fx.scope };
  await act(async () => { render(<Session opening={{ session: "s-1", title: "Sprint", kind }} onBack={() => {}} />, root); });
  await flush(); await flush();
}
const buttons = () => [...root.querySelectorAll<HTMLButtonElement>(".creative-notice button")];
const button = (name: string) => buttons().find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);
const press = async (name: string) => { const b = button(name); expect(b, name).toBeTruthy(); await act(async () => { b?.click(); }); await flush(); };
const notices = () => [...root.querySelectorAll(".creative-notice .mini-banner-text")].map((n) => n.textContent);
const lanes = () => ["a", "b", "c", "d", "e"].map((id) => (shared.value(id) as Card).lane);
const LINE = "2 cards are done on the Board";

it("offers the cards done on the Board, moves them as one step, and Undo puts each back where it was", async () => {
  await open();
  expect(notices()).toEqual([LINE]);
  // Nothing moves by itself.
  expect(lanes()).toEqual(["todo", "doing", "doing", "done", "todo"]);
  const before = fx.call.mock.calls.length;
  button("Move them to Done")?.focus();
  await press("Move them to Done");
  expect(lanes()).toEqual(["done", "done", "doing", "done", "todo"]);
  expect(notices()).toEqual(["2 cards moved to Done"]);
  expect(root.querySelector('main > span.sr-only[role="status"]')?.textContent).toBe("2 cards moved to Done");
  // The keyboard went on to a card, and the Board heard nothing.
  expect(document.activeElement?.closest(".card")).toBeTruthy();
  expect(fx.call.mock.calls.slice(before)).toEqual([]);
  await press("Undo");
  expect(lanes()).toEqual(["todo", "doing", "doing", "done", "todo"]);
  expect(notices()).toEqual([LINE]);
});

it("moves the cards it names and not the ones that are selected", async () => {
  await open();
  await act(async () => { root.querySelector('[data-card="e"]')?.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true })); });
  await press("Move them to Done");
  expect(lanes()).toEqual(["done", "done", "doing", "done", "todo"]);
});

it("moves a done card out of its stack alone, and Undo makes the stack whole again (Labs)", async () => {
  fx.settings.labsStacks = true;
  await shared.write([{ op: "set", id: stackId("e"), value: { t: "stack", card: "e", onto: "a", by: asha, at: 1 } }]);
  await open();
  await press("Move them to Done");
  expect(lanes()).toEqual(["done", "done", "doing", "done", "todo"]);
  await press("Undo");
  expect(lanes()).toEqual(["todo", "doing", "doing", "done", "todo"]);
  expect(shared.value(stackId("e"))).toBeTruthy();
});

it("can be put away for this visit, also when more is done meanwhile", async () => {
  await open();
  await press("Dismiss");
  expect(notices()).toEqual([]);
  tasks = tasks.map((t) => ({ ...t, columnId: "done" }));
  clock += 5000;
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  await flush();
  expect(root.querySelector('[data-card="c"] .card-task')?.textContent).toBe("Done");
  expect(notices()).toEqual([]);
  await act(() => render(null, root));
  await open();
  expect(notices()).toEqual(["3 cards are done on the Board"]);
});

it("tells someone who can only look, without a button to move them", async () => {
  await open({ readOnly: true });
  expect(notices()).toEqual([LINE]);
  expect(buttons().map((b) => b.getAttribute("aria-label"))).toEqual(["Dismiss"]);
});

it("stays while Undo is offered over the foot of the board, and gives way to a failed change", async () => {
  await open();
  await act(async () => { root.querySelector('[data-card="e"]')?.dispatchEvent(new KeyboardEvent("keydown", { key: "2", bubbles: true })); });
  await flush();
  expect(notices()).toEqual([LINE, "Card moved to Building"]);
  await act(async () => { root.querySelector<HTMLButtonElement>('.creative-undo [aria-label="Dismiss"]')?.click(); });
  expect(notices()).toEqual([LINE]);
  shared.gate.fail = new Error("No answer.");
  await press("Move them to Done");
  expect(notices()).toHaveLength(1);
  expect(notices()[0]).toContain("The card was not moved: No answer.");
  expect(lanes()[0]).toBe("todo");
});

it("shows nothing in a kind without a finished lane, or without the Board", async () => {
  await open({ kind: "brainstorm" });
  expect(notices()).toEqual([]);
  await act(() => render(null, root));
  fx.cap.mockImplementation(async () => ({ actions: [] }));
  await open();
  expect(notices()).toEqual([]);
});

it("goes by the card's lane and a task that is known to be done", () => {
  const read: BoardRead = { tasks: new Map([["t_a", { id: "t_a", title: "", column: "Done", done: true }], ["t_c", { id: "t_c", title: "", column: "To do", done: false }]]), whole: true, asked: new Set(["t_a", "t_b", "t_c"]) };
  const shown = new Map(["a", "b", "c"].map((id) => [id, { standing: standing(read, `t_${id}`) }]));
  const of = (kind: Kind) => doneOnBoard(boardOf([...LANES[kind].map((l, i) => card("abc"[i] ?? "", l.id, i))], kind, "me"), kind, shown);
  const got = of("build");
  expect([got?.lane.id, got?.cards.map((c) => c.id)]).toEqual(["done", ["a"]]);
  expect(["meeting", "brainstorm", "review"].map((k) => of(k as Kind))).toEqual([null, null, null]);
  expect(got && [doneOnBoardText(1), moveDoneLabel(got)]).toEqual(["1 card is done on the Board", "Move it to Done"]);
});
