// @vitest-environment happy-dom
// The timeline on the screen (Timeline.tsx, useTimeline.ts): choosing cards, moving them with the keyboard and in the panel, two people on
// one timeline, Undo, and what someone who can only look may do.
import { render } from "preact";
import { useMemo, useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCollabRoom } from "@mini/kit";
import { sharedRoom } from "./support/sharedRoom";
import { actionId } from "../src/actionItems";
import type { CardTasks } from "../src/CardTask";
import { boardOf, type Entry, type Item, type Person } from "../src/model";
import type { Room } from "../src/rooms";
import { Timeline } from "../src/Timeline";
import { whenId, type When } from "../src/timelineItems";
import { useUndo } from "../src/undo";
import { useTimeline } from "../src/useTimeline";
import { dayOf } from "../src/whoWhen";
import { addDays } from "../src/cardDays";

const MIA = { id: "mia", name: "Mia" }, BEN = { id: "ben", name: "Ben" }, TODAY = dayOf(Date.now());
const card = (id: string, lane = "actions", text = id): Entry<Item> => ({ id, value: { t: "card", text, lane, by: BEN, at: Date.now() - 1000 } });
const when = (id: string, start: string | null, end: string | null, who: Person | null = null): Entry<Item> => ({ id: whenId(id), value: { t: "when", card: id, start, end, who, by: BEN, at: 5 } });
const due = (id: string) => ({ is: "known", state: { id: "tsk_1", title: id, column: "Doing", done: false, due: addDays(TODAY, 4) } }) as const;
const tasksWith = (id?: string): CardTasks => ({
  shown: new Map(id ? [[id, { task: "tsk_1", title: id, standing: due(id) }]] : []), looked: true, act: () => null, open: vi.fn(), gone: () => false, waiting: false,
  task: (c: string) => (c === id ? { t: "task", card: id, title: id, by: BEN, at: 1, state: "made", task: "tsk_1" } : undefined),
}) as unknown as CardTasks;

let roots: HTMLDivElement[] = [], said: string[] = [];
const closed = vi.fn(), failed = vi.fn();
beforeEach(() => { roots = []; said = []; closed.mockReset(); failed.mockReset(); });
afterEach(async () => { for (const r of roots) await act(() => render(null, r)); document.body.innerHTML = ""; });

function Screen({ room, me, narrow = false, namesOff = false, tasks }: { room: Room<Item>; me: Person; narrow?: boolean; namesOff?: boolean; tasks: CardTasks }) {
  const rs = useCollabRoom<Item, unknown>(room), board = useMemo(() => boardOf(rs.entries, "meeting", me.id), [rs.entries]);
  const { offer, offerUndo, undo, drop } = useUndo<Item>(room);
  const [here] = useState<Person[]>([]);
  const timeline = useTimeline({ room, entries: rs.entries, board, me, here, hues: new Map(), readonly: room.readOnly, namesOff, tasks, track: (p) => p, failed: (w) => (e) => { failed(w, e); }, offerUndo, dropUndo: drop, said: (t) => { said.push(t); }, tell: (t) => { said.push(t); } });
  return <div class="creative-app"><Timeline here={timeline} kind="meeting" narrow={narrow} only={null} onClose={closed} />{offer && <button type="button" onClick={() => { void undo(); }}>Undo</button>}</div>;
}
const flush = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function open(shared: ReturnType<typeof sharedRoom>, me: Person = MIA, { readOnly = false, narrow = false, namesOff = false, tasks = tasksWith() } = {}) {
  const root = document.body.appendChild(document.createElement("div"));
  roots.push(root);
  const room = shared.as(me, readOnly) as unknown as Room<Item>;
  await act(() => render(<Screen room={room} me={me} narrow={narrow} namesOff={namesOff} tasks={tasks} />, root));
  await flush();
  return root;
}
const named = (root: ParentNode, name: string | RegExp) => [...root.querySelectorAll<HTMLElement>("button")].find((b) => { const n = (b.getAttribute("aria-label") ?? b.textContent ?? "").trim(); return typeof name === "string" ? n === name : name.test(n); });
const press = async (el: HTMLElement | null | undefined) => { expect(el, "something to press").toBeTruthy(); await act(async () => { el?.click(); }); await flush(); };
const type = async (el: HTMLInputElement, value: string) => { await act(async () => { el.value = value; for (const e of ["input", "change"]) el.dispatchEvent(new Event(e, { bubbles: true })); }); await flush(); };
const bar = (root: ParentNode, id: string) => root.querySelector<HTMLElement>(`.tl-b[data-when="${id}"]`);
const key = async (el: HTMLElement | null, k: string, o: KeyboardEventInit = {}) => { await act(async () => { el?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); };

it("starts empty, and puts the chosen cards on it with what their words say", async () => {
  const s = sharedRoom([card("Topic", "agenda"), card("Signs", "actions", "Ben to print the signs tomorrow"), card("Till")]), root = await open(s);
  expect(root.textContent).toContain("Nothing on the timeline yet");
  await press(named(root, "Choose cards"));
  await press(named(document, "Put 2 cards on the timeline"));
  expect(s.value(whenId("Signs"))).toMatchObject({ start: null, end: addDays(TODAY, 1), who: BEN, by: MIA });
  expect(bar(root, "Signs")).toBeTruthy();
  expect(root.querySelector(".tl-tray")?.textContent).toContain("Till");
  await press(named(root, "Undo"));
  expect(s.ids().filter((id) => id.startsWith("when:"))).toEqual([]);
});

it("moves with the keyboard as one step, for everyone, and Undo puts it back", async () => {
  const s = sharedRoom([card("Till"), when("Till", TODAY, addDays(TODAY, 2), BEN)]), mine = await open(s), theirs = await open(s, BEN);
  const b = bar(mine, "Till");
  for (let i = 0; i < 3; i++) await key(b, "ArrowRight");
  await key(b, "ArrowRight", { shiftKey: true });
  expect(s.value(whenId("Till"))).toMatchObject({ start: TODAY });
  await flush(760);
  expect(s.value(whenId("Till"))).toMatchObject({ start: addDays(TODAY, 3), end: addDays(TODAY, 6), who: BEN, by: MIA });
  expect(bar(theirs, "Till")?.getAttribute("aria-label")?.replace("You", "Ben")).toBe(bar(mine, "Till")?.getAttribute("aria-label"));
  await press(named(mine, "Undo"));
  expect(s.value(whenId("Till"))).toMatchObject({ start: TODAY, end: addDays(TODAY, 2) });
});

it("leaves a newer change of somebody else as it is when Undo comes later", async () => {
  const s = sharedRoom([card("Till"), when("Till", TODAY, TODAY)]), root = await open(s);
  await key(bar(root, "Till"), "ArrowRight");
  await flush(760);
  await act(() => s.as(BEN).update(whenId("Till"), { ...(s.value(whenId("Till")) as When), end: addDays(TODAY, 9), by: BEN, at: Date.now() }).then(() => {}));
  await press(named(root, "Undo"));
  expect(s.value(whenId("Till"))).toMatchObject({ end: addDays(TODAY, 9) });
  expect(said).toContain("Someone changed this card's dates since, so they stay as they are.");
});

it("writes an action item's day on the action item, and keeps no second one", async () => {
  const s = sharedRoom([card("Call"), { id: actionId("Call"), value: { t: "todo", card: "Call", owner: BEN, due: TODAY, by: BEN, at: 1 } }]), root = await open(s);
  await key(bar(root, "Call"), "ArrowRight");
  await flush(760);
  expect(s.value(actionId("Call"))).toMatchObject({ due: addDays(TODAY, 1), owner: BEN });
  await key(bar(root, "Call"), "ArrowLeft", { altKey: true });
  await flush(760);
  expect(s.value(whenId("Call"))).toMatchObject({ start: TODAY, end: null, who: null });
});

it("shows a Board task's day without changing it here, and only its start can be set", async () => {
  const s = sharedRoom([card("Pay")]), tasks = tasksWith("Pay"), root = await open(s, MIA, { tasks });
  await key(bar(root, "Pay"), "ArrowRight");
  await key(bar(root, "Pay"), "ArrowRight", { shiftKey: true });
  await flush(760);
  expect(s.ids()).toEqual(["Pay"]);
  await press(bar(root, "Pay"));
  const [start, end] = [...document.querySelectorAll<HTMLInputElement>('.tl-edit input[type="date"]')];
  expect([start?.disabled, end?.disabled, end?.value]).toEqual([false, true, addDays(TODAY, 4)]);
  await press(named(document, "Open its task"));
  expect(tasks.open).toHaveBeenCalledWith("tsk_1");
  await type(start as HTMLInputElement, TODAY);
  expect(s.value(whenId("Pay"))).toMatchObject({ start: TODAY, end: null });
});

it("takes a card off, one with an action item too, and Undo brings it back", async () => {
  const s = sharedRoom([card("Call"), { id: actionId("Call"), value: { t: "todo", card: "Call", owner: BEN, due: TODAY, by: BEN, at: 1 } }, card("Till"), when("Till", null, TODAY)]), root = await open(s);
  await key(bar(root, "Till"), "Delete");
  await flush();
  expect(s.value(whenId("Till"))).toBeUndefined();
  await press(named(root, "Undo"));
  expect(s.value(whenId("Till"))).toMatchObject({ end: TODAY });
  await key(bar(root, "Call"), "Delete");
  await flush();
  expect(bar(root, "Call")).toBeNull();
  expect(s.value(whenId("Call"))).toMatchObject({ off: true });
  expect(s.value(actionId("Call"))).toMatchObject({ due: TODAY });
});

it("says why a change was not saved, and shows the days as they are", async () => {
  const s = sharedRoom([card("Till"), when("Till", null, TODAY)]), root = await open(s), before = bar(root, "Till")?.getAttribute("aria-label");
  s.gate.fail = new Error("No connection.");
  await press(bar(root, "Till"));
  const end = document.querySelectorAll<HTMLInputElement>('.tl-edit input[type="date"]')[1] as HTMLInputElement;
  await type(end, addDays(TODAY, 3));
  expect(failed).toHaveBeenCalledWith("The dates were not saved", expect.any(Error));
  expect(bar(root, "Till")?.getAttribute("aria-label")).toBe(before);
  expect(named(root, "Undo")).toBeUndefined();
});

it("lets someone who can only look read it and change nothing", async () => {
  const s = sharedRoom([card("Till"), when("Till", TODAY, addDays(TODAY, 2), BEN), card("Plan"), when("Plan", null, null)]), root = await open(s, MIA, { readOnly: true });
  await key(bar(root, "Till"), "ArrowRight");
  await key(bar(root, "Till"), "Delete");
  await flush(760);
  expect(s.value(whenId("Till"))).toMatchObject({ start: TODAY });
  expect(named(root, "Choose cards")).toBeUndefined();
  expect(root.querySelector(".tl-grip")).toBeNull();
  await press(bar(root, "Till"));
  expect(document.querySelector(".tl-edit input, .tl-edit select")).toBeNull();
  expect(document.querySelector(".tl-edit")?.textContent).toContain("3 days · Ben");
});

it("is a list by date in a narrow window, with the same panel", async () => {
  const s = sharedRoom([card("Late one"), when("Late one", null, addDays(TODAY, -2)), card("Now"), when("Now", TODAY, addDays(TODAY, 2)), card("Later"), when("Later", addDays(TODAY, 5), null), card("Plan"), when("Plan", null, null)]);
  const root = await open(s, MIA, { narrow: true });
  expect([...root.querySelectorAll(".tl-part")].map((p) => p.getAttribute("aria-label"))).toEqual(["Late", "On now", "Coming up", "No date yet"]);
  await press(root.querySelector<HTMLElement>('.tl-item[data-when="Plan"]'));
  await press(named(document, "Tomorrow"));
  expect(s.value(whenId("Plan"))).toMatchObject({ end: addDays(TODAY, 1) });
  await press(named(document, "Show in the lanes"));
  expect(closed).toHaveBeenCalledWith("Plan");
});

it("moves and stretches with a mouse, opens nothing after a drag, and lets go with Escape", async () => {
  const s = sharedRoom([card("Till"), when("Till", TODAY, addDays(TODAY, 2), BEN)]), root = await open(s);
  // Weeks are drawn at 22 pixels a day.
  const drag = async (from: Element | null | undefined, days: number, stop?: "Escape", pointerType = "mouse") => {
    const b = bar(root, "Till") as HTMLElement, at = (type: string, x: number) => new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, button: 0, pointerId: 1, pointerType });
    await act(async () => { from?.dispatchEvent(at("pointerdown", 100)); b.dispatchEvent(at("pointermove", 110)); b.dispatchEvent(at("pointermove", 100 + days * 22)); });
    if (stop) await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: stop, bubbles: true, cancelable: true })); });
    await act(async () => { b.dispatchEvent(at("pointerup", 100 + days * 22)); b.click(); });
    await flush();
  };
  await drag(bar(root, "Till"), 3);
  expect(s.value(whenId("Till"))).toMatchObject({ start: addDays(TODAY, 3), end: addDays(TODAY, 5) });
  expect(document.querySelector(".tl-edit")).toBeNull();
  await drag(bar(root, "Till")?.querySelector('[data-grip="end"]'), 2);
  expect(s.value(whenId("Till"))).toMatchObject({ start: addDays(TODAY, 3), end: addDays(TODAY, 7) });
  await drag(bar(root, "Till")?.querySelector('[data-grip="start"]'), -1);
  expect(s.value(whenId("Till"))).toMatchObject({ start: addDays(TODAY, 2), end: addDays(TODAY, 7) });
  await drag(bar(root, "Till"), 4, "Escape");
  await drag(bar(root, "Till"), 4, undefined, "touch");
  expect(s.value(whenId("Till"))).toMatchObject({ start: addDays(TODAY, 2), end: addDays(TODAY, 7) });
});

it("says who just moved a card, and does not while names are off", async () => {
  const s = sharedRoom([card("Till"), when("Till", TODAY, addDays(TODAY, 2), BEN)]), mine = await open(s), quiet = await open(s, MIA, { namesOff: true });
  await act(async () => { await s.as(BEN).update(whenId("Till"), { ...(s.value(whenId("Till")) as When), end: addDays(TODAY, 3), at: 9 }); });
  await flush();
  expect([bar(mine, "Till")?.classList.contains("moved"), bar(quiet, "Till")?.classList.contains("moved")]).toEqual([true, false]);
});

describe("recent timeline captions belong to the current visible Names Off visit", () => {
  async function mountMoveScreen(s: ReturnType<typeof sharedRoom>) {
    const root = document.body.appendChild(document.createElement("div"));
    roots.push(root);
    const room = s.as(MIA) as unknown as Room<Item>, tasks = tasksWith();
    const draw = (namesOff = false, current = room) => act(() => render(<Screen room={current} me={MIA} namesOff={namesOff} tasks={tasks} />, root));
    await draw();
    await flush();
    return { root, draw };
  }
  const move = (s: ReturnType<typeof sharedRoom>, id: string, at: number, by = BEN) =>
    act(async () => { await s.as(by).update(whenId(id), { ...(s.value(whenId(id)) as When), end: addDays(TODAY, at), by, at }); });

  it("retires an already displayed name as soon as Names Off is turned on and never revives it after On", async () => {
    const s = sharedRoom([card("Till"), when("Till", TODAY, TODAY, BEN)]), { root, draw } = await mountMoveScreen(s);
    vi.useFakeTimers();
    try {
      await move(s, "Till", 9);
      expect(bar(root, "Till")?.classList.contains("moved")).toBe(true);
      await draw(true);
      expect(bar(root, "Till")?.classList.contains("moved")).toBe(false);
      await move(s, "Till", 10);
      await draw(false);
      expect(bar(root, "Till")?.classList.contains("moved")).toBe(false);
      await move(s, "Till", 11);
      expect(bar(root, "Till")?.classList.contains("moved")).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it("keeps each name only for its own expiry despite unrelated snapshots or a later different card's move", async () => {
    const s = sharedRoom([card("Till"), card("Print"), when("Till", TODAY, TODAY, BEN), when("Print", TODAY, TODAY, BEN)]), { root } = await mountMoveScreen(s);
    vi.useFakeTimers();
    try {
      await move(s, "Till", 9);
      expect(bar(root, "Till")?.classList.contains("moved")).toBe(true);
      await act(() => { vi.advanceTimersByTime(1000); });
      await move(s, "Print", 10);
      expect(bar(root, "Till")?.classList.contains("moved")).toBe(true);
      expect(bar(root, "Print")?.classList.contains("moved")).toBe(true);
      await act(() => { vi.advanceTimersByTime(1601); });
      expect(bar(root, "Till")?.classList.contains("moved")).toBe(false);
      expect(bar(root, "Print")?.classList.contains("moved")).toBe(true);
      await act(() => { vi.advanceTimersByTime(1000); });
      expect(bar(root, "Print")?.classList.contains("moved")).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it("does not reuse a caption for a newer self move or a replacement room with the same card id", async () => {
    const s = sharedRoom([card("Till"), when("Till", TODAY, TODAY, BEN)]), { root, draw } = await mountMoveScreen(s);
    vi.useFakeTimers();
    try {
      await move(s, "Till", 9);
      expect(bar(root, "Till")?.classList.contains("moved")).toBe(true);
      await move(s, "Till", 10, MIA);
      expect(bar(root, "Till")?.classList.contains("moved")).toBe(false);
      await move(s, "Till", 11);
      expect(bar(root, "Till")?.classList.contains("moved")).toBe(true);
      const other = sharedRoom([card("Till"), when("Till", TODAY, TODAY, BEN)], "other").as(MIA) as unknown as Room<Item>;
      await draw(false, other);
      expect(bar(root, "Till")?.classList.contains("moved")).toBe(false);
    } finally { vi.useRealTimers(); }
  });
});
