// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Occurrence, ScheduleEvent } from "../src/model";

// Monday 5 February 2024, 9:30 in the morning.
const at = (hour: number, minute = 0) => new Date(2024, 1, 5, hour, minute).getTime();

const mock = vi.hoisted(() => ({
  settings: { labsRiver: true } as Record<string, unknown>,
  onSettings: undefined as ((s: Record<string, unknown>) => void) | undefined,
  room: vi.fn(),
  call: vi.fn(),
  openView: vi.fn(),
  shared: [] as { id: string; value: unknown; seq: number }[],
  mine: [] as { id: string; value: unknown; seq: number }[],
}));
vi.mock("@mini/sdk", async (load) => ({
  ...await load<typeof import("@mini/sdk")>(),
  mini: {
    context: { account: "fixture", workspace: "team:first" },
    get settings() { return mock.settings; },
    on: (name: string, cb: (s: Record<string, unknown>) => void) => { if (name === "settings") mock.onSettings = cb; return () => { mock.onSettings = undefined; }; },
    collab: { room: mock.room, onScope: () => () => {} },
    ui: { setTitle: vi.fn(), openView: mock.openView },
    activeInterval: (fn: () => void, _ms: number, o?: { immediate?: boolean }) => { if (o?.immediate) fn(); return () => {}; },
    cap: async () => ({}),
    call: mock.call,
    request: async () => [{ id: "dev.mini.teamboard" }],
  },
}));
vi.mock("@mini/kit", async (load) => ({
  ...await load<typeof import("@mini/kit")>(),
  useCollabRoom: (room: { scope?: { key: string } } | null) => ({
    entries: room?.scope?.key === "private" ? mock.mine : room ? mock.shared : [],
    peers: [], readOnly: false, status: "connected",
  }),
  CollabStatusPill: () => null,
}));
import { App } from "../src/App";
import { River } from "../src/RiverView";
import { PRIVATE_ROOM } from "../src/model";
import { PLANNED_NOTE } from "../src/river";

const need = <T,>(v: T | null | undefined, what: string): T => {
  if (v == null) throw new Error(`Missing ${what}`);
  return v;
};

const host = { id: "me", name: "Rico" };
const ev = (o: Partial<ScheduleEvent>): ScheduleEvent => ({ title: "Event", kind: "meeting", start: at(10), end: at(11), host, attendees: [], ...o });

let root: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at(9, 30));
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  vi.useRealTimers();
  mock.room.mockReset();
  mock.call.mockReset();
  mock.openView.mockReset();
  mock.settings = { labsRiver: true };
});

/** The event name Preact listens on for `on<Name>`: lower case where the element knows the handler, as it is as written otherwise. */
const evName = (el: Element, name: string) => (`on${name.toLowerCase()}` in el ? name.toLowerCase() : name);
const buttons = () => [...root.querySelectorAll("button")];
const button = (text: string) => buttons().find((b) => b.textContent?.trim() === text);
const buttonStarting = (text: string) => buttons().find((b) => b.textContent?.trim().startsWith(text));

describe("the River in Schedule", () => {
  const sharedUpdate = vi.fn(async () => ({ seq: 1 }));
  const sharedRemove = vi.fn(async () => {});
  const mineUpdate = vi.fn(async (id: string, value: unknown) => { mock.mine.push({ id, value, seq: 7 }); return { id, value, seq: 7 }; });
  const mineRemove = vi.fn(async () => {});
  const mineGet = vi.fn((id: string) => mock.mine.find((e) => e.id === id));

  beforeEach(() => {
    mock.shared = [
      { id: "standup", seq: 1, value: ev({ title: "Standup", start: at(9), end: at(9, 15) }) },
      { id: "review", seq: 1, value: ev({ title: "Design review", kind: "review", start: at(10, 15), end: at(11), attendees: [{ id: "u2", name: "Ama" }] }) },
      { id: "oneone", seq: 1, value: ev({ title: "1:1 with Ama", start: at(10, 30), end: at(11, 15), attendees: [{ id: "u2", name: "Ama" }] }) },
    ];
    mock.mine = [];
    for (const f of [sharedUpdate, sharedRemove, mineUpdate, mineRemove, mineGet]) f.mockClear();
    mock.room.mockImplementation(async (name: string) => name === PRIVATE_ROOM
      ? { scope: { key: "private", label: { workspace: "Me" }, kind: "personal" }, status: "connected", close: vi.fn(), update: mineUpdate, remove: mineRemove, get: mineGet }
      : { scope: { key: "team", label: { workspace: "Team" }, kind: "workspace", self: host }, status: "connected", close: vi.fn(), update: sharedUpdate, remove: sharedRemove, get: vi.fn() });
    mock.call.mockImplementation(async (action: string) => action === "teamboard.tasks.list.v1"
      ? { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [{ id: "t1", title: "Write the release notes", due: "2024-02-05", columnId: "todo" }] }
      : Promise.reject(new Error("not here")));
  });

  it("offers the River only while the lab is on", async () => {
    mock.settings = {};
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(button("Week")).toBeTruthy());
    expect(button("River")).toBeUndefined();
    await act(() => mock.onSettings?.({ labsRiver: true }));
    expect(button("River")).toBeTruthy();
    await act(() => need(button("River"), "River").click());
    expect(root.querySelector(".river-view")).toBeTruthy();
    await act(() => mock.onSettings?.({ labsRiver: false }));
    expect(root.querySelector(".river-view")).toBeNull();
    expect(button("River")).toBeUndefined();
  });

  it("labels free time, shows the overlap, and plans a task as an Only me block that can be undone", async () => {
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(button("River")).toBeTruthy());
    await act(() => need(button("River"), "River").click());
    await vi.waitFor(() => expect(root.textContent).toContain("Write the release notes"));

    const text = root.textContent!;
    expect(text).toContain("45 minutes free before Design review");
    expect(text).toContain("1:1 with Ama and Design review overlap for 30 minutes");
    expect(text).toContain("6 hours 45 minutes free after 1:1 with Ama");
    expect(root.querySelector(".river-now")?.getAttribute("aria-label")).toContain("Now");

    // Pick the task, then place it in the open water before Design review.
    await act(() => need(buttonStarting("Write the release notes"), "release notes block").click());
    const pool = [...root.querySelectorAll(".river-pool")].find((p) => p.getAttribute("aria-label")?.startsWith("45 minutes free before Design review"))!;
    const here = [...pool.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Plan here"))!;
    await act(async () => { here.click(); });

    expect(mineUpdate).toHaveBeenCalledTimes(1);
    const [, value] = mineUpdate.mock.calls[0]!;
    expect(value).toEqual({ title: "Write the release notes", kind: "build", start: at(9, 30), end: at(10, 15), host, attendees: [], notes: PLANNED_NOTE });
    // Nothing that is shared, and no event with guests, was touched.
    expect(sharedUpdate).not.toHaveBeenCalled();
    expect(sharedRemove).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(root.querySelector(".river-planned")?.textContent).toContain("only on this device"));

    await act(async () => { need(button("Undo"), "Undo").click(); });
    const id = need(mineUpdate.mock.calls[0], "first update")[0];
    expect(mineRemove).toHaveBeenCalledExactlyOnceWith(id, { ifSeq: 7 });
    expect(root.querySelector(".river-planned")).toBeNull();
    expect(root.textContent).toContain("back off the river");
  });

  it("shows no undo from a plan that finished after the lab was turned off", async () => {
    let finish: () => void = () => {};
    mineUpdate.mockImplementationOnce((id: string, value: unknown) => new Promise((resolve) => {
      finish = () => { mock.mine.push({ id, value, seq: 7 }); resolve({ id, value, seq: 7 }); };
    }));
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(button("River")).toBeTruthy());
    await act(() => need(button("River"), "River").click());
    await vi.waitFor(() => expect(root.textContent).toContain("Write the release notes"));
    await act(() => need(buttonStarting("Write the release notes"), "release notes block").click());
    await act(async () => { need(buttonStarting("Plan here"), "Plan here").click(); });
    await act(() => mock.onSettings?.({ labsRiver: false }));
    await act(async () => { finish(); });
    await act(() => mock.onSettings?.({ labsRiver: true }));
    await act(() => need(button("River"), "River").click());
    expect(root.querySelector(".river-planned")).toBeNull();
  });

  it("undoes one private block once without removing the newer undo offer", async () => {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    mineRemove.mockReturnValueOnce(held);
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(button("River")).toBeTruthy());
    await act(() => need(button("River"), "River").click());
    await vi.waitFor(() => expect(root.textContent).toContain("Write the release notes"));
    const plan = async () => {
      await act(() => need(buttonStarting("Write the release notes"), "release notes block").click());
      await act(() => need(buttonStarting("Plan here"), "Plan here").click());
      await vi.waitFor(() => expect(button("Undo")).toBeTruthy());
    };
    await plan();
    const first = need(mineUpdate.mock.calls[0], "first update")[0];
    const undo = need(button("Undo"), "Undo");
    try {
      await act(() => { undo.click(); undo.click(); });
      expect(mineRemove).toHaveBeenCalledExactlyOnceWith(first, { ifSeq: 7 });
      await plan();
      expect(mineUpdate).toHaveBeenCalledTimes(2);
    } finally {
      await act(async () => { release(); await held; });
    }
    const second = need(mineUpdate.mock.calls[1], "second update")[0];
    expect(second).not.toBe(first);
    expect(button("Undo")).toBeTruthy();
    expect(root.textContent).not.toContain("back off the river");
    await act(() => need(button("Undo"), "Undo").click());
    expect(mineRemove).toHaveBeenLastCalledWith(second, { ifSeq: 7 });
    expect(sharedRemove).not.toHaveBeenCalled();
  });

  it("leaves a block that changed after it was planned", async () => {
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(button("River")).toBeTruthy());
    await act(() => need(button("River"), "River").click());
    await vi.waitFor(() => expect(root.textContent).toContain("Write the release notes"));
    await act(() => need(buttonStarting("Write the release notes"), "release notes block").click());
    await act(async () => { need(buttonStarting("Plan here"), "Plan here").click(); });
    await vi.waitFor(() => expect(button("Undo")).toBeTruthy());
    mock.mine[0]!.seq = 8;
    await act(async () => { need(button("Undo"), "Undo").click(); });
    expect(mineRemove).not.toHaveBeenCalled();
    expect(root.textContent).toContain("changed after you planned it");
  });
});

describe("the River on its own", () => {
  const occ = (id: string, value: ScheduleEvent): Occurrence => ({ id, eventId: id, value, day: "2024-02-05", repeating: false, private: false, readOnly: false });
  const task = { id: "board:t1", title: "Write the release notes", due: "2024-02-05", when: "due" as const, open: { app: "dev.mini.teamboard", view: "main" } };
  const props = (o: Partial<Parameters<typeof River>[0]> = {}): Parameters<typeof River>[0] => ({
    day: new Date(2024, 1, 5).getTime(), entries: [occ("r", ev({ title: "Design review", start: at(13), end: at(14) }))], tasks: [task], tasksNote: null,
    now: at(9, 30), hour12: true, cannotPlan: null, onlyMe: true, planned: null,
    onOpen: vi.fn(), onOpenTask: vi.fn(), onPlan: vi.fn(), onUndo: vi.fn(), onDismissPlanned: vi.fn(), ...o,
  });

  it("plans where a task is dropped, from the quarter hour, for an hour", async () => {
    const p = props();
    await act(async () => render(<River {...p} />, root));
    const pick = buttonStarting("Write the release notes")!;
    const start = new Event(evName(pick, "DragStart"), { bubbles: true });
    await act(() => { pick.dispatchEvent(start); });
    const pool = [...root.querySelectorAll<HTMLElement>(".river-pool")].find((x) => x.getAttribute("aria-label")?.includes("before Design review"))!;
    const drop = new Event(evName(pool, "Drop"), { bubbles: true, cancelable: true });
    // The pool is drawn from 8 AM; a drop 3 hours 40 minutes down it is 11:40, so the block starts at 11:30.
    Object.defineProperty(drop, "clientY", { value: (3 * 60 + 40) * 1.2 });
    await act(() => { pool.dispatchEvent(drop); });
    expect(p.onPlan).toHaveBeenCalledExactlyOnceWith(task, { from: 11 * 60 + 30, to: 12 * 60 + 30 });
  });

  it("says a planned block is Only me only where there is an Only me room to put it in", async () => {
    await act(async () => render(<River {...props()} />, root));
    expect(root.querySelector(".river-hint")?.textContent).toContain("It becomes an Only me block on this device");
    await act(async () => render(<River {...props({ onlyMe: false })} />, root));
    const hint = root.querySelector(".river-hint")?.textContent ?? "";
    expect(hint).toContain("It becomes a block on this schedule, which stays on this device; nobody is invited or told.");
    expect(hint).not.toContain("Only me");
  });

  it("opens an event from its stone and never plans on a day that has passed", async () => {
    const p = props({ cannotPlan: "This day has passed, so nothing can be planned on it.", now: at(9, 30) + 86_400_000 });
    await act(async () => render(<River {...p} />, root));
    expect(root.textContent).toContain("This day has passed");
    expect(buttonStarting("Write the release notes")!.hasAttribute("disabled")).toBe(true);
    expect(buttonStarting("Plan here")).toBeUndefined();
    expect(root.querySelector(".river-now")).toBeNull();
    await act(() => buttonStarting("Design review")!.click());
    expect(p.onOpen).toHaveBeenCalledTimes(1);
  });

  it("names why there is nothing to plan, and says nothing more than the words on an empty day", async () => {
    await act(async () => render(<River {...props({ entries: [], tasks: [], tasksNote: "Team board is not installed here, so there are no tasks to plan." })} />, root));
    expect(root.textContent).toContain("Team board is not installed here");
    expect(root.textContent).toContain("8 hours 30 minutes free, nothing planned");
  });
});
