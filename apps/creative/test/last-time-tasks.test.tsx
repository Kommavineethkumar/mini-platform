// @vitest-environment happy-dom
// Carry on from last time with the Board (lastTimeTasks.ts): actions whose task is done there stay behind and the line says so, the
// others come with their task, and without an answer from the Board everything is as it was without one.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actionId } from "../src/actionItems";
import { cardTaskId, type CardTask } from "../src/cardTaskItems";
import { readBoard } from "../src/cardTasks";
import { LAST_ALL_DONE, type LastTime } from "../src/lastTime";
import { BOARD_WAIT_MS, broughtOps, sinceThen } from "../src/lastTimeTasks";
import { LAST_ID, lastDay, validItem, type Card, type Entry, type Item, type Person } from "../src/model";
import { sharedRoom } from "./support/sharedRoom";

type Shared = ReturnType<typeof sharedRoom>;
type Ops = Parameters<Shared["write"]>[0];
const fx = vi.hoisted(() => ({ rooms: new Map<string, unknown>(), me: { id: "u_ana", name: "Ana" }, call: vi.fn(), cap: vi.fn(), openView: vi.fn() }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: {
      scope: () => ({ kind: "workspace", key: "k", label: { workspace: "Team" } }), onScope: () => () => {},
      room: async (name: string) => {
        const r = fx.rooms.get(name) as Shared | undefined;
        if (!r) throw new Error("This room cannot be opened.");
        const room = r.as(fx.me);
        return { ...room, scope: { ...room.scope, account: "acc", orgId: "org", workspaceId: "ws_1" } };
      },
    },
    context: { account: "acc", org: "org", workspace: "ws_1" }, visible: true, cap: fx.cap, call: fx.call,
    settings: {}, on: () => () => {}, onActive: () => () => {}, ui: { setTitle: () => {}, openView: fx.openView }, request: async () => [],
    kv: { get: async () => undefined, set: async () => {} }, onViewParams: () => () => {}, activeInterval: () => () => {},
  },
}));
const { Session } = await import("../src/Session");

const LIST = "teamboard.tasks.list.v1", CREATE = "teamboard.task.create.v1";
const ANA = { id: "u_ana", name: "Ana" }, BEN = { id: "u_ben", name: "Ben" };
const NOW = Date.now(), THEN = NOW - 7 * 86_400_000, DAY = lastDay(THEN);
const card = (id: string, text: string): Entry<Item> => ({ id, value: { t: "card", text, lane: "actions", by: BEN, at: THEN + 1 } });
const link = (of: string, task: string): Entry<Item> => ({ id: cardTaskId(of), value: { t: "task", card: of, title: `Task ${task}`, by: BEN, at: THEN + 5, state: "made", task } });
const CARDS = [card("a", "Book the venue"), card("b", "Ask for the budget"), card("c", "Draft the invite")];
const LIVE = { "mini.live": { v: 1, title: "Weekly sync", kind: "meeting", host: ANA, startedAt: THEN, endedAt: THEN + 1000, timer: null, spotlight: null } };
const COLUMNS = [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }];
const SESSIONS = [{ id: "old", value: { title: "Weekly sync", kind: "meeting" as const, by: ANA, at: THEN } }, { id: "new", value: { title: "Weekly sync", kind: "meeting" as const, by: ANA, at: NOW } }];

let roots: HTMLDivElement[] = [], tasks: Record<string, unknown>[], installed: boolean, board: Shared, old: Shared;
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); fx.rooms.clear(); fx.me = ANA; installed = true;
  tasks = [{ id: "t1", title: "Venue", columnId: "todo", assignee: "Priya" }, { id: "t2", title: "Budget", columnId: "done" }];
  fx.cap.mockReset().mockImplementation(async () => ({ actions: installed ? [{ id: LIST }, { id: CREATE }] : [] }));
  fx.call.mockReset().mockImplementation(async (action: string) => (action === LIST ? { board: { columns: COLUMNS }, tasks: [...tasks] } : { tasks: [], total: 0 }));
  put([...CARDS, link("a", "t1"), link("b", "t2")]);
});
afterEach(async () => { for (const r of roots) { await act(() => render(null, r)); r.remove(); } roots = []; });
function put(entries: Entry<Item>[], into = sharedRoom()) { old = sharedRoom(entries, "k", LIVE); board = into; fx.rooms.set("s.old", old); fx.rooms.set("s.new", board); }
const settle = async () => { for (let n = 0; n < 5; n++) await act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); }); };
const pass = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function open(me: Person = ANA) {
  fx.me = me;
  const root = document.body.appendChild(document.createElement("div"));
  roots.push(root);
  await act(async () => { render(<Session opening={{ session: "new", title: "Weekly sync", kind: "meeting" }} onBack={() => {}} sessions={SESSIONS} />, root); });
  await settle();
  const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);
  return {
    root, button, line: () => root.querySelector(".last-time .catch-text")?.textContent ?? null,
    press: async (name: string) => { await act(async () => { const b = button(name); if (!b) throw new Error(`No ${name}`); b.click(); }); await settle(); },
    said: () => root.querySelector('main > span.sr-only[role="status"]')?.textContent,
    cards: () => [...root.querySelectorAll(".card[data-card]")].map((c) => [c.querySelector(".card-text")?.textContent, c.querySelector(".card-task")?.textContent]),
  };
}
const links = () => board.ids().filter((i) => i.startsWith("task:"));

describe("with the Board", () => {
  it("leaves out what is done there, says how many, and brings the others with their task", async () => {
    const a = await open();
    const offer = `Last time, on ${DAY}: 2 actions still open, 1 done on the Board`;
    expect([a.line(), a.said()]).toEqual([offer, offer]);
    expect(fx.call.mock.calls.filter(([x]) => x === LIST)).toHaveLength(1);
    await a.press("Bring them in");
    expect(a.cards()).toEqual([["Book the venue", "Priya · To do"], ["Draft the invite", undefined]]);
    // The same task, as it was made, on the new card; nothing was made on the Board or linked there.
    const id = links()[0] ?? "", of = (board.value(id) as CardTask).card;
    expect(links()).toHaveLength(1);
    expect(board.value(id)).toEqual({ t: "task", card: of, title: "Task t1", by: BEN, at: THEN + 5, state: "made", task: "t1" });
    expect((board.value(of) as Card).text).toBe("Book the venue");
    expect(board.value(LAST_ID)).toMatchObject({ cards: 2 });
    expect(fx.call.mock.calls.map(([x]) => x)).not.toContain(CREATE);
    // The one that is done was not taken up here.
    expect(["a", "b", "c"].map((i) => (old.value(i) as Card).taken?.session)).toEqual(["new", undefined, "new"]);
  });

  it("knows the task of an action item that was sent before a card had one task, and brings it as the card's own", async () => {
    const sent = (of: string, task: string): Entry<Item> => ({ id: actionId(of), value: { t: "todo", card: of, owner: null, due: null, by: BEN, at: THEN + 4, task: { id: task, by: BEN, at: THEN + 5 } } });
    put([...CARDS, sent("a", "t1"), sent("b", "t2")]);
    const a = await open();
    expect(a.line()).toBe(`Last time, on ${DAY}: 2 actions still open, 1 done on the Board`);
    await a.press("Bring them in");
    expect(a.cards()).toEqual([["Book the venue", "Priya · To do"], ["Draft the invite", undefined]]);
    expect(links().map((id) => (board.value(id) as CardTask & { task: string }).task)).toEqual(["t1"]);
  });

  it("Undo takes the cards and their links off again; a task made since keeps its card", async () => {
    const a = await open();
    await a.press("Bring them in");
    await a.press("Undo");
    expect(board.ids()).toEqual([]);
    await a.press("Bring them in");
    const plain = board.ids().find((i) => (board.value(i) as Card).text === "Draft the invite") ?? "";
    await act(async () => { await board.write([{ op: "set", ...link(plain, "t9") } as Ops[number]]); });
    await a.press("Undo");
    expect(board.ids()).toEqual([LAST_ID, plain, cardTaskId(plain)]);
  });

  it("says one calm thing when all of it is done, brings nothing and can be put away for good", async () => {
    put([...CARDS.slice(0, 2), link("a", "t2"), link("b", "t2")]);
    const a = await open();
    expect([a.line(), a.said()]).toEqual([LAST_ALL_DONE, LAST_ALL_DONE]);
    expect([a.button("Bring them in"), a.button("Bring it in")]).toEqual([undefined, undefined]);
    await a.press("Dismiss");
    expect(a.line()).toBeNull();
    expect((await open()).line()).toBeNull();
    expect(board.ids()).toEqual([]);
  });

  it("asks nothing when no action became a task, and brings no link to a task that was deleted", async () => {
    put(CARDS);
    expect((await open()).line()).toBe(`Last time, on ${DAY}: 3 actions`);
    expect(fx.call.mock.calls.filter(([x]) => x === LIST)).toHaveLength(0);
    put([...CARDS, link("a", "t7")]);
    const b = await open(BEN);
    await b.press("Bring them in");
    expect([b.cards().length, links()]).toEqual([3, []]);
  });
});

it("goes by the task a card was made from too, and brings it as the card's source, with no link", async () => {
  const from = (id: string, text: string, task: string): Entry<Item> => ({ id, value: { ...card(id, text).value as Card, source: { app: "dev.mini.teamboard", title: text, back: { view: "main", params: { task } } } } });
  put([from("a", "Book the venue", "t1"), from("b", "Ask for the budget", "t2")]);
  const a = await open();
  expect(a.line()).toBe(`Last time, on ${DAY}: 1 action still open, 1 done on the Board`);
  await a.press("Bring it in");
  expect([a.cards(), links()]).toEqual([[["Book the venue", "Priya · To do"]], []]);
  await a.press("Undo");
  expect(board.ids()).toEqual([]);
});

describe("without an answer", () => {
  const today = `Last time, on ${DAY}: 3 actions`;
  it("is as before when the Board is not installed or cannot be read, and the links still come", async () => {
    installed = false;
    expect((await open()).line()).toBe(today);
    installed = true;
    fx.call.mockImplementation(async () => { throw Object.assign(new Error("No."), { code: "forbidden" }); });
    const b = await open(BEN);
    expect(b.line()).toBe(today);
    await b.press("Bring them in");
    expect([b.cards().map(([text]) => text), links().length]).toEqual([["Book the venue", "Ask for the budget", "Draft the invite"], 2]);
  });

  it("waits a short moment for a slow one, then shows, and changes when it comes", async () => {
    let answer = () => {};
    const slow = new Promise<void>((r) => { answer = r; });
    fx.call.mockImplementation(async (action: string) => { if (action === LIST) await slow; return { board: { columns: COLUMNS }, tasks }; });
    const a = await open();
    expect(a.line()).toBeNull();
    await pass(BOARD_WAIT_MS + 50);
    expect([a.line(), a.said()]).toEqual([today, today]);
    answer();
    await settle();
    expect(a.line()).toBe(`Last time, on ${DAY}: 2 actions still open, 1 done on the Board`);
    expect(a.said()).toBe(a.line());
  });
});

it("two people who know different things of the Board press at once: one of them brings, and only theirs is there", async () => {
  // As the portal does it: each write of a batch stands alone, and the refused ones are thrown at the end.
  const alone = sharedRoom(), as = alone.as;
  const real = { ...alone, as: (me: Person) => ({ ...as(me), batch: async (ops: Ops, o?: { onApplied?: (i: number, seq: number) => void }) => {
    let no: unknown;
    for (const [i, op] of ops.entries()) await alone.write([op]).then(() => o?.onApplied?.(i, op.op === "set" ? as(me).get(op.id)?.seq ?? 0 : 0), (e: unknown) => { no ??= e; });
    if (no) throw no;
  } }) };
  put([...CARDS, link("a", "t1"), link("b", "t2")], real as Shared);
  const a = await open(ANA);
  installed = false;
  const b = await open(BEN);
  expect([a.line()?.includes("1 done"), b.line()]).toEqual([true, `Last time, on ${DAY}: 3 actions`]);
  let go = () => {};
  alone.gate.wait = new Promise((r) => { go = r; });
  await act(async () => { a.button("Bring them in")?.click(); });
  await act(async () => { b.button("Bring them in")?.click(); });
  go();
  await settle();
  expect(alone.ids().filter((i) => i.startsWith("l:")).map((i) => (alone.value(i) as Card).text)).toEqual(["Book the venue", "Draft the invite"]);
  expect(links()).toHaveLength(1);
  for (const p of [a, b]) expect([p.cards().length, p.root.querySelector('.creative-notice[data-tone="danger"]')]).toEqual([2, null]);
});

describe("the rules", () => {
  const made = (task: string) => link("a", task).value as LastTime["cards"][number]["task"];
  const last = (n: number, task?: string): LastTime => ({ session: "old", title: "x", at: 1, cards: Array.from({ length: n }, (_, i) => ({ id: `c${i}`, card: CARDS[0]?.value as Card, ...(task ? { task: made(task) } : {}) })) });
  it("goes by done alone: not known, not listed on a full Board or no Board at all leaves an action open", () => {
    const read = readBoard({ board: { columns: COLUMNS }, tasks: [{ id: "t1", columnId: "todo" }, { id: "t2", columnId: "done" }] }, ["t1", "t2"]);
    const of = (task: string, r = read) => { const l = sinceThen(last(1, task), r); return [l.cards.length, l.done]; };
    expect([of("t1"), of("t2"), of("t3"), of("t2", null)]).toEqual([[1, 0], [0, 1], [1, 0], [1, 0]]);
  });

  it("never asks for more writes than go in one step, and every one of them is an entry the room takes", () => {
    expect([sinceThen(last(60), null).cards.length, sinceThen(last(60, "t1"), null).cards.length]).toEqual([40, 24]);
    // A task that comes along as the card's source is no write of its own.
    const from = last(60, "t1");
    expect(sinceThen({ ...from, cards: from.cards.map((c) => ({ ...c, ...(c.task ? { task: { ...c.task, from: true as const } } : {}) })) }, null).cards.length).toBe(40);
    const ops = broughtOps([{ id: "l:1", card: CARDS[0]?.value as Card, task: made("t1") }, { id: "l:2", card: CARDS[1]?.value as Card }]);
    expect(ops.map((o) => [o.id, o.ifSeq, validItem(o.id, o.value)])).toEqual([["l:1", 0, null], ["task:l:1", 0, null], ["l:2", 0, null]]);
  });
});
