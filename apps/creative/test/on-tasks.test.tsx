// @vitest-environment happy-dom
// Which Board tasks a session is on (OnTasks.tsx), beside its kind and in the recap: one task, several, none, no Board, another
// session opened meanwhile, and a task picked just now.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({ room: null as unknown, openView: vi.fn(), call: vi.fn(), listed: undefined as unknown, active: new Set<(a: boolean) => void>() }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: { scope: () => ({ kind: "workspace", key: "k", label: { workspace: "k" }, capabilities: { isPersonal: false } }), onScope: () => () => {}, room: async () => fx.room },
    cap: async (capability: string, op: string) => { if (capability !== "actions.invoke" || op !== "list" || fx.listed instanceof Error) throw new Error("no"); return fx.listed; },
    call: fx.call, onActive: (cb: (a: boolean) => void) => { fx.active.add(cb); cb(true); return () => { fx.active.delete(cb); }; },
    onViewParams: () => () => {}, activeInterval: () => () => {}, settings: {}, on: () => () => {},
    request: async () => [{ id: "dev.mini.teamboard", enabled: true }], kv: { get: async () => undefined, set: async () => {} },
    ui: { setTitle: () => {}, openView: fx.openView, toastError: vi.fn() },
  },
  liveSession: () => ({
    snapshot: () => ({ state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Asha", hand: false, host: false }, hostHere: false, canStart: true, canControl: false, canTakeOver: false }),
    subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
  }),
}));
import type { Opening } from "../src/model";
import { Session } from "../src/Session";

const ACTION = "teamboard.work.tasks.v1", by = { id: "me", name: "Asha" };
const LOGIN = { id: "tsk_1", title: "Fix login", column: "In progress", done: false, assignee: "Priya" };
const OFFSITE: Opening = { session: "s-offsite", title: "Offsite ideas", kind: "brainstorm" }, RETRO: Opening = { session: "s-retro", title: "Retro", kind: "review" };
const makeRoom = (readOnly: boolean) => {
  const can = { canArrange: !readOnly, canRead: true, canWrite: !readOnly }, entries = [{ id: "c1", value: { t: "card", text: "Hack week", lane: "ideas", by, at: 1 } }];
  return {
    scope: { kind: "workspace", key: "k", label: { workspace: "k" }, self: by, capabilities: { ...can, isPersonal: false } }, status: "live", readOnly, capabilities: can,
    entries: () => entries, arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {}, subscribe: () => () => {},
    get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(), patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
};

let root: HTMLDivElement, clock = 0;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  fx.listed = { actions: [{ id: ACTION }] }; fx.call.mockReset().mockResolvedValue({ tasks: [], total: 0 }); fx.openView.mockReset();
  clock = Date.now(); vi.spyOn(Date, "now").mockImplementation(() => clock);
});
afterEach(async () => { await act(() => render(null, root)); document.body.innerHTML = ""; vi.restoreAllMocks(); });
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await flush(); };
const show = async (opening: Opening) => { await act(async () => { render(<Session opening={opening} onBack={() => {}} />, root); }); await flush(); await flush(); };
const open = async (readOnly = false) => { fx.room = makeRoom(readOnly); await show(OFFSITE); };
const head = () => root.querySelector<HTMLElement>(".heading .on-tasks");
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
/** Back to Creative from another view, later than the last look. */
const back = async () => { clock += 5000; await act(async () => { for (const cb of [...fx.active]) { cb(false); cb(true); } window.dispatchEvent(new Event("focus")); }); await flush(); };

it.each([["someone who can write", false], ["someone who can only look", true]])("says the one task to %s, in the header and the recap, and opens it on the Board", async (_who, readOnly) => {
  fx.call.mockResolvedValue({ tasks: [LOGIN], total: 1 });
  await open(readOnly);
  // The way back as "Add to a task…" sends it, asked once for both places.
  expect(fx.call).toHaveBeenCalledExactlyOnceWith(ACTION, { from: "creative", back: { session: "s-offsite", title: "Offsite ideas", kind: "brainstorm" } });
  expect(head()?.textContent).toBe("On the Board: Fix login · In progress · Priya");
  await press(root.querySelector(".recap-toggle"));
  const foot = root.querySelector(".recap-foot .on-tasks");
  expect(foot?.textContent).toBe(head()?.textContent);
  for (const line of [head(), foot]) {
    fx.openView.mockReset();
    await press(line);
    expect(fx.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_1" } });
  }
});

it("lists several behind one line, says how many more there are, and opens the one pressed", async () => {
  fx.call.mockResolvedValue({ tasks: [LOGIN, { id: "tsk_2", title: "Tell support", column: "To do", done: false }], total: 5 });
  await open();
  const line = head()?.querySelector("button");
  expect([line?.textContent, line?.getAttribute("aria-expanded")]).toEqual(["On 5 tasks", "false"]);
  await press(line);
  expect(rows().map((r) => r.querySelector(".t")?.textContent)).toEqual(["Fix login, In progress · Priya", "Tell support, To do", "3 more on the Board"]);
  await press(rows()[1]);
  expect(rows()).toEqual([]);
  expect(fx.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_2" } });
});

it("says that a task is done where its column does not", async () => {
  fx.call.mockResolvedValue({ tasks: [{ ...LOGIN, column: "Shipped", done: true }, { id: "tsk_2", title: "Tell support", column: "Done", done: true }], total: 2 });
  await open();
  await press(head()?.querySelector("button"));
  expect(rows().map((r) => r.querySelector(".t")?.textContent)).toEqual(["Fix login, Done · Shipped · Priya", "Tell support, Done"]);
});

it("shows nothing for a session on no task or when the Board refuses, and asks nobody when the Board is not there", async () => {
  await open();
  await press(root.querySelector(".recap-toggle"));
  expect(fx.call).toHaveBeenCalledTimes(1);
  expect(root.querySelector(".on-tasks")).toBeNull();
  fx.call.mockRejectedValue(new Error("forbidden"));
  await back();
  expect(fx.call).toHaveBeenCalledTimes(2);
  expect(root.querySelector(".on-tasks")).toBeNull();
  fx.listed = { actions: [{ id: "schedule.live.upcoming.v1" }] };
  await back();
  expect(fx.call).toHaveBeenCalledTimes(2);
  expect(root.querySelector(".on-tasks")).toBeNull();
});

it("never shows the tasks of the session that was open before", async () => {
  let answer: (v: unknown) => void = () => {};
  fx.call.mockImplementation((_a: string, i: { back: { session: string } }) => (i.back.session === "s-offsite" ? new Promise((r) => { answer = r; }) : Promise.resolve({ tasks: [], total: 0 })));
  await open();
  await show(RETRO);
  await act(async () => { answer({ tasks: [LOGIN], total: 1 }); });
  await flush();
  // Which sessions were asked about, not how often: the room is let go and opened again in between.
  expect([...new Set(fx.call.mock.calls.map(([, i]) => i.back.session))]).toEqual(["s-offsite", "s-retro"]);
  expect(root.querySelector(".on-tasks")).toBeNull();
});

it("shows the task the session was just added to once the person is back, and takes it away when it is gone", async () => {
  await open();
  await press(root.querySelector('header.bar button[aria-label="More"]'));
  fx.call.mockClear().mockResolvedValue({ tasks: [LOGIN], total: 1 });
  await press(rows().find((r) => r.textContent?.trim() === "Add to a task…"));
  expect(fx.openView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ params: { addWork: expect.objectContaining({ from: "creative" }) } }));
  expect(head()).toBeNull();
  await back();
  expect(fx.call).toHaveBeenCalledTimes(1);
  expect(head()?.textContent).toContain("Fix login");
  fx.call.mockResolvedValue({ tasks: [], total: 0 });
  await back();
  expect(head()).toBeNull();
});
