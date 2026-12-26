// @vitest-environment happy-dom
// A card that becomes a task on the Board (CardTask.tsx): the whole session for people who write and who only look, over one room,
// with the Board played by a few lines. Making one once under a race is in cardTasks.test.ts.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sharedRoom } from "./support/sharedRoom";

const fx = vi.hoisted(() => ({ room: null as unknown, scope: {} as object, openView: vi.fn(), call: vi.fn(), cap: vi.fn(), active: new Set<(a: boolean) => void>() }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: { scope: () => fx.scope, onScope: () => () => {}, room: async () => fx.room },
    context: { account: "acc", org: "org", workspace: "ws_1" }, visible: true, cap: fx.cap, call: fx.call,
    onActive: (cb: (a: boolean) => void) => { fx.active.add(cb); cb(true); return () => { fx.active.delete(cb); }; },
    onViewParams: () => () => {}, activeInterval: () => () => {}, settings: {}, on: () => () => {}, request: async () => [], kv: { get: async () => undefined, set: async () => {} },
    ui: { setTitle: () => {}, openView: fx.openView, toastError: vi.fn() },
  },
  liveSession: () => ({
    snapshot: () => ({ state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Asha", hand: false, host: false }, hostHere: false, canStart: true, canControl: false, canTakeOver: false }),
    subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
  }),
}));
import { cardTaskId } from "../src/cardTaskItems";
import type { Item } from "../src/model";
import { Session } from "../src/Session";

const LIST = "teamboard.tasks.list.v1", CREATE = "teamboard.task.create.v1", WHO = "teamboard.project.people.v1";
const CONTEXT = { account: "acc", org: "org", workspace: "ws_1" };
const asha = { id: "me", name: "Asha" }, ben = { id: "u2", name: "Ben" };
const card = (text: string): Item => ({ t: "card", text, lane: "ideas", by: asha, at: 1 });
const link = (over: object = {}): Item => ({ t: "task", card: "c1", title: "Fix login", by: ben, at: 1, state: "made", task: "tsk_1", ...over }) as Item;

const fromBoard = (task = "tsk_9"): Item => ({ ...card("Fix login"), source: { app: "dev.mini.teamboard", title: "Fix login", back: { view: "main", params: { task } } } }) as Item;

let root: HTMLDivElement, shared: ReturnType<typeof sharedRoom>, clock: number, installed: boolean, tasks: Record<string, unknown>[], refuse: Error | null;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  shared = sharedRoom([{ id: "c1", value: card("Fix login\nOnly on Safari") }, { id: "c2", value: card("Hack week") }]);
  installed = true; tasks = []; refuse = null; clock = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  fx.openView.mockReset(); fx.active.clear();
  fx.cap.mockReset().mockImplementation(async () => ({ actions: installed ? [{ id: LIST }, { id: CREATE }, { id: WHO }] : [] }));
  fx.call.mockReset().mockImplementation(async (action: string, input: Record<string, unknown>) => {
    if (action === WHO) return { people: [{ id: "u2", name: "Ben" }, { id: "me", name: "Asha" }] };
    if (action === LIST) return { board: { columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "In progress" }, { id: "done", name: "Done" }] }, tasks: [...tasks] };
    if (action !== CREATE) return { tasks: [], total: 0 };
    if (refuse) throw refuse;
    const task = { id: `tsk_${tasks.length + 1}`, title: input.title, columnId: "todo", assignee: input.assignee === "user:u2" ? "Ben" : null };
    tasks.push(task);
    return { task };
  });
});
afterEach(async () => { await act(() => render(null, root)); document.body.innerHTML = ""; vi.restoreAllMocks(); });

const flush = async (ms = 10) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const press = async (el: Element | null | undefined) => { expect(el, "something to press").toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await flush(); };
async function open({ readOnly = false, personal = false } = {}) {
  const room = shared.as(asha, readOnly);
  fx.scope = personal ? { ...room.scope, kind: "personal", workspaceId: "ws_p", self: undefined, capabilities: { ...room.scope.capabilities, isPersonal: true } }
    : { ...room.scope, account: "acc", orgId: "org", workspaceId: "ws_1" };
  fx.room = { ...room, scope: fx.scope };
  await act(async () => { render(<Session opening={{ session: "s-offsite", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await flush(); await flush();
}
const cardEl = (id: string) => root.querySelector<HTMLElement>(`[data-card="${id}"]`);
const chip = (id = "c1") => cardEl(id)?.querySelector<HTMLButtonElement>(".card-task") ?? null;
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const words = (r: Element) => r.querySelector(".t")?.textContent?.trim() ?? r.textContent?.trim();
const menu = async (id: string) => { await press(cardEl(id)?.querySelector(".card-more button")); return rows().map(words); };
const row = (name: string) => rows().find((r) => words(r) === name);
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const button = (name: string) => [...(dialog()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === name);
const fill = async (el: Element | null | undefined, value: string) => {
  const f = el as HTMLInputElement;
  await act(async () => { f.value = value; f.dispatchEvent(new Event(f.tagName === "SELECT" ? "change" : "input", { bubbles: true })); });
};
const calls = (action: string) => fx.call.mock.calls.filter(([a]) => a === action);
const back = async () => { clock += 5000; await act(async () => { window.dispatchEvent(new Event("focus")); }); await flush(); };

it("makes a task from a card with the session's name in its notes, shows it on the card and opens it", async () => {
  await open();
  expect(calls(LIST)).toHaveLength(0);
  expect(await menu("c1")).toEqual(["Edit", "Details", "Copy", "Label", "Move to Shortlist", "Move to Decided", "Make a task", "Ask someone to look…", "More for this card", "Delete"]);
  await press(row("Make a task"));
  expect(dialog()?.textContent).toContain("It goes on the Board in Team.");
  const title = dialog()?.querySelector<HTMLInputElement>('input:not([type="date"])'), notes = dialog()?.querySelector("textarea");
  expect([title?.value, notes?.value, dialog()?.querySelector("details")?.open]).toEqual(["Fix login", "Only on Safari\n\nFrom the session “Offsite ideas”.", true]);
  expect([...(dialog()?.querySelectorAll("option") ?? [])].map((x) => x.textContent)).toEqual(["Nobody yet", "Asha (you)", "Ben"]);
  await fill(dialog()?.querySelector("select"), "u2");
  await fill(dialog()?.querySelector('input[type="date"]'), "2027-01-08");
  expect(dialog()?.textContent).toContain("Ben will be told it is theirs.");
  await press(button("Create task"));
  await flush();
  // The card's words and the session's name go; who wrote the card and its votes do not.
  expect(calls(CREATE)).toEqual([[CREATE, { title: "Fix login", notes: "Only on Safari\n\nFrom the session “Offsite ideas”.", assignee: "user:u2", due: "2027-01-08",
    work: { from: "creative", title: "A card in Offsite ideas", back: { session: "s-offsite", title: "Offsite ideas", kind: "brainstorm", card: "c1" } } }, expect.objectContaining({ context: CONTEXT })]]);
  expect(shared.value(cardTaskId("c1"))).toMatchObject({ t: "task", card: "c1", state: "made", task: "tsk_1", by: asha });
  expect([dialog(), document.activeElement === cardEl("c1"), chip()?.textContent, chip("c2")]).toEqual([null, true, "Ben · To do", null]);
  expect(chip()?.getAttribute("aria-label")).toBe("Task: Fix login. Ben has it, in To do. Open it on the Board");
  await press(chip());
  expect(fx.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_1" } });
  expect(await menu("c1")).toContain("Open its task");
  expect(rows().map(words)).not.toContain("Make a task");
});

it("says where the task stands now when the person comes back, and nothing once it was deleted", async () => {
  await shared.write([{ op: "set", id: cardTaskId("c1"), value: link() }]);
  tasks = [{ id: "tsk_1", title: "Fix login on Safari", columnId: "doing", assignee: "Priya" }];
  await open();
  expect([chip()?.textContent, chip()?.title, chip()?.dataset.arriving]).toEqual(["Priya · In progress", "Fix login on Safari. Open it on the Board", undefined]);
  expect(calls(LIST)).toHaveLength(1);
  tasks[0] = { ...tasks[0], columnId: "done" };
  await back();
  expect([chip()?.textContent, chip()?.dataset.done, calls(LIST).length]).toEqual(["Done", "", 2]);
  // An answer that does not come leaves what was read.
  fx.call.mockRejectedValueOnce(new Error("no"));
  await back();
  expect(chip()?.textContent).toBe("Done");
  tasks = [];
  await back();
  expect(chip()).toBeNull();
  expect(await menu("c1")).toContain("Make a task");
});

it("shows a teammate's task as soon as it is made, and offers nobody else one meanwhile", async () => {
  await open();
  await press(cardEl("c1")?.querySelector(".card-more button"));
  await press(row("Make a task"));
  await act(async () => { await shared.write([{ op: "set", id: cardTaskId("c1"), value: link({ state: "making", task: undefined }) }].map((o) => ({ ...o, value: JSON.parse(JSON.stringify(o.value)) as Item })) as never); });
  await flush();
  expect(dialog()?.textContent).toContain("Ben is making a task from this card right now.");
  expect(button("Create task")?.disabled).toBe(true);
  tasks = [{ id: "tsk_1", title: "Fix login", columnId: "todo" }];
  await act(async () => { await shared.write([{ op: "set", id: cardTaskId("c1"), value: link() }]); });
  await flush();
  expect(dialog()?.textContent).toContain("Ben already made a task from this card.");
  expect(chip()?.textContent).toBe("To do");
  await press(button("Open its task"));
  expect(fx.openView).toHaveBeenCalledTimes(1);
});

it("keeps what was typed when the Board says no, and gives the card back", async () => {
  await open();
  await menu("c2");
  await press(row("Make a task"));
  await fill(dialog()?.querySelector('input:not([type="date"])'), "Plan the hack week");
  refuse = Object.assign(new Error("Priority is required"), { code: "invalid_input" });
  await press(button("Create task"));
  expect(dialog()?.textContent).toContain("No task was made. Priority is required.");
  expect(dialog()?.querySelector<HTMLInputElement>('input:not([type="date"])')?.value).toBe("Plan the hack week");
  expect([shared.value(cardTaskId("c2")), chip("c2")]).toEqual([undefined, null]);
  // The card keeps what was sent, so there is nothing to ask about.
  await leave();
  expect(dialog()).toBeNull();
  await menu("c2"); await press(row("Make a task"));
  expect(dialog()?.querySelector<HTMLInputElement>('input:not([type="date"])')?.value).toBe("Plan the hack week");
});

const leave = async () => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await flush(30); };
it("asks before what was typed is lost, and only then", async () => {
  await open();
  const ask = async () => { await menu("c1"); await press(row("Make a task")); }, asked = () => document.body.textContent?.includes("Leave without saving?");
  await ask(); await leave();
  expect([dialog(), asked()]).toEqual([null, false]);
  await ask();
  await fill(dialog()?.querySelector("textarea"), "Ask support for the Safari versions");
  await leave();
  expect(asked()).toBe(true);
  await press([...document.querySelectorAll("button")].find((b) => b.textContent === "Keep editing"));
  expect(dialog()?.querySelector("textarea")?.value).toBe("Ask support for the Safari versions");
  await press(button("Create task"));
  expect(tasks).toHaveLength(1);
  await leave();
  expect([dialog(), asked()]).toEqual([null, false]);
});

it("lets someone who can only look open a task but make none", async () => {
  await shared.write([{ op: "set", id: cardTaskId("c1"), value: link() }]);
  tasks = [{ id: "tsk_1", title: "Fix login", columnId: "todo" }];
  await open({ readOnly: true });
  await press(chip());
  expect(fx.openView).toHaveBeenCalledTimes(1);
  const key = async (id: string) => { await act(async () => { cardEl(id)?.dispatchEvent(new KeyboardEvent("keydown", { key: "t", bubbles: true })); }); await flush(); };
  await key("c1");
  expect(fx.openView).toHaveBeenCalledTimes(2);
  await key("c2");
  expect(dialog()).toBeNull();
});

it("offers and shows nothing without the Board, and asks it nothing", async () => {
  await shared.write([{ op: "set", id: cardTaskId("c1"), value: link() }]);
  installed = false;
  await open();
  expect(chip()).toBeNull();
  expect(await menu("c1")).not.toContain("Open its task");
  expect(rows().map(words)).not.toContain("Make a task");
  expect(calls(LIST)).toHaveLength(0);
});

it("goes with a deleted card and comes back with Undo", async () => {
  await shared.write([{ op: "set", id: cardTaskId("c1"), value: link() }]);
  tasks = [{ id: "tsk_1", title: "Fix login", columnId: "todo" }];
  await open();
  await menu("c1");
  await press(row("Delete"));
  expect(shared.ids()).toEqual(["c2"]);
  await press([...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Undo"));
  expect(chip()?.textContent).toBe("To do");
});

it("uses this device's own Board on a personal workspace, with nobody to give it to", async () => {
  await open({ personal: true });
  await act(async () => { cardEl("c2")?.dispatchEvent(new KeyboardEvent("keydown", { key: "t", bubbles: true })); });
  await flush();
  expect(dialog()?.textContent).toContain("It goes on your own Board, on this device.");
  expect([dialog()?.querySelector("select"), dialog()?.querySelector("details")?.open]).toEqual([null, false]);
  await press(button("Create task"));
  await flush();
  expect(calls(CREATE)).toEqual([[CREATE, { title: "Hack week", notes: "From the session “Offsite ideas”.",
    work: { from: "creative", title: "A card in Offsite ideas", back: { session: "s-offsite", title: "Offsite ideas", kind: "brainstorm", card: "c2" } } }, { timeoutMs: expect.any(Number) }]]);
  expect(calls(WHO)).toHaveLength(0);
  expect(chip("c2")?.textContent).toBe("To do");
});

const source = (id = "c1") => cardEl(id)?.querySelector<HTMLButtonElement>(".card-source") ?? null;
const chips = (id = "c1") => [source(id)?.textContent, chip(id)?.textContent];
const key = async (id: string, k: string) => { await act(async () => { cardEl(id)?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); }); await flush(); };

it("shows where the Board task a card was made from stands, in one chip, and makes no second one", async () => {
  await shared.write([{ op: "set", id: "c1", value: fromBoard() }]);
  tasks = [{ id: "tsk_9", title: "Fix login", columnId: "doing", assignee: "Priya" }];
  // Until the Board has answered, the chip that was always there.
  const answer = fx.call.getMockImplementation();
  let go = () => {};
  const wait = new Promise<void>((r) => { go = r; });
  fx.call.mockImplementation(async (...a: unknown[]) => { await wait; return answer?.(...a); });
  await open();
  expect(chips()).toEqual(["Board", undefined]);
  await act(async () => go());
  await flush();
  expect([chips(), chips("c2"), calls(LIST).length]).toEqual([[undefined, "Priya · In progress"], [undefined, undefined], 1]);
  expect(chip()?.getAttribute("aria-label")).toBe("Task: Fix login. Priya has it, in In progress. Open it on the Board");
  await press(chip());
  await key("c1", "t");
  await key("c1", "o");
  expect(fx.openView.mock.calls).toEqual(Array.from({ length: 3 }, () => [{ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_9" } }]));
  expect(dialog()).toBeNull();
  expect(await menu("c1")).toContain("Open its task");
  expect(rows().map(words)).not.toContain("Make a task");
  tasks = [{ ...tasks[0], columnId: "done" }];
  await back();
  expect([chips(), chip()?.dataset.done]).toEqual([[undefined, "Done"], ""]);
  // Read off the card: the room was written nothing.
  expect(shared.ids()).toEqual(["c1", "c2"]);
});

it("says only where a card came from without the Board, or when it does not answer", async () => {
  await shared.write([{ op: "set", id: "c1", value: fromBoard() }]);
  installed = false;
  await open();
  await key("c1", "t");
  expect([chips(), calls(LIST).length, dialog(), fx.openView.mock.calls.length]).toEqual([["Board", undefined], 0, null, 0]);
  installed = true;
  fx.call.mockRejectedValue(new Error("no"));
  await back();
  expect([chips(), calls(LIST).length]).toEqual([["Board", undefined], 1]);
  // It has a task, though nobody knows where it stands.
  await key("c1", "t");
  expect([dialog(), fx.openView.mock.calls.length]).toEqual([null, 1]);
});

it("can make a task again once the one a card came from was deleted, and then shows both", async () => {
  await shared.write([{ op: "set", id: "c1", value: fromBoard("tsk_gone") }]);
  await open();
  expect(chips()).toEqual(["Board", undefined]);
  await menu("c1");
  await press(row("Make a task"));
  await press(button("Create task"));
  await flush();
  expect(shared.value(cardTaskId("c1"))).toMatchObject({ state: "made", task: "tsk_1" });
  expect(chips()).toEqual(["Board", "To do"]);
});
