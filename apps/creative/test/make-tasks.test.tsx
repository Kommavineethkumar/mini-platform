// @vitest-environment happy-dom
// Make tasks… on the Board (MakeTasks.tsx): several cards of a session become linked tasks in one press, over one room, with the Board
// played by a few lines; and what the recap and its copies then say came of them (taskOutcome.ts).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sharedRoom } from "./support/sharedRoom";

const fx = vi.hoisted(() => ({ room: null as unknown, scope: {} as object, openView: vi.fn(), call: vi.fn(), send: vi.fn(), cap: vi.fn(), active: new Set<(a: boolean) => void>() }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: { scope: () => fx.scope, onScope: () => () => {}, room: async () => fx.room },
    context: { account: "acc", org: "org", workspace: "ws_1" }, visible: true, cap: fx.cap, call: fx.call, intents: { send: fx.send },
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
const card = (text: string, lane: string, at: number): Item => ({ t: "card", text, lane, by: asha, at });
const link = (id: string, task: string): Item => ({ t: "task", card: id, title: "Any", by: ben, at: 1, state: "made", task }) as Item;

let root: HTMLDivElement, shared: ReturnType<typeof sharedRoom>, clock: number, installed: boolean, tasks: Record<string, unknown>[], refuse: string | null, wait: Promise<void> | undefined;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  shared = sharedRoom([
    { id: "c1", value: card("Book the boat\nFor twelve", "decided", 1) }, { id: "c2", value: card("Ask Lisbon", "decided", 2) }, { id: "c3", value: card("Hack week", "ideas", 3) },
  ]);
  installed = true; tasks = []; refuse = null; wait = undefined; clock = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  fx.openView.mockReset(); fx.send.mockReset().mockResolvedValue({ ok: true }); fx.active.clear();
  fx.cap.mockReset().mockImplementation(async () => ({ actions: installed ? [{ id: LIST }, { id: CREATE }, { id: WHO }] : [] }));
  fx.call.mockReset().mockImplementation(async (action: string, input: Record<string, unknown>) => {
    if (action === WHO) return { people: [{ id: "u2", name: "Ben" }, { id: "me", name: "Asha" }] };
    if (action === LIST) return { board: { columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "In progress" }, { id: "done", name: "Done" }] }, tasks: [...tasks] };
    if (action !== CREATE) return { tasks: [], total: 0 };
    await wait;
    if (input.title === refuse) throw Object.assign(new Error("Priority is required"), { code: "invalid_input" });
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
const row = (name: string) => rows().find((r) => words(r) === name);
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const button = (name: string) => [...(dialog()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === name);
const fill = async (el: Element | null | undefined, value: string) => {
  const f = el as HTMLInputElement;
  await act(async () => { f.value = value; f.dispatchEvent(new Event(f.tagName === "SELECT" ? "change" : "input", { bubbles: true })); });
};
const calls = (action: string) => fx.call.mock.calls.filter(([a]) => a === action);

const sheet = () => document.querySelector<HTMLElement>(".creative-offer");
const buttons = () => [...(sheet()?.querySelectorAll(".df button") ?? [])].map((b) => b.textContent?.trim());
const line = (text: string) => [...(sheet()?.querySelectorAll<HTMLElement>(".offer-list li") ?? [])].find((l) => l.textContent?.includes(text));
const tick = async (text: string) => { await press(line(text)?.querySelector("input")); };
const said = () => [...root.querySelectorAll('.sr-only[role="status"]')].map((x) => x.textContent).join("");
const recap = async () => { await press(root.querySelector(".recap-toggle")); };
const fromRecap = async () => { if (!root.querySelector(".recap.open")) await recap(); await press([...root.querySelectorAll(".recap-foot button")].find((b) => b.textContent?.trim() === "What next")); await press(row("Make tasks…")); };
const gate = () => { let go = () => {}; wait = new Promise<void>((r) => { go = r; }); return async () => { wait = undefined; await act(async () => go()); await flush(); await flush(); }; };
const byBen = async (id: string, task: string, columnId = "todo") => { tasks.push({ id: task, title: "Any", columnId, assignee: "Ben" }); await act(async () => { await shared.write([{ op: "set", id: cardTaskId(id), value: link(id, task) }]); }); await flush(); };

it("makes the ticked cards into linked tasks on the session's Board, each for whom the person says", async () => {
  await open();
  await fromRecap();
  expect(sheet()?.textContent).toContain("They go on the Board in Team, where everyone can see them.");
  expect(buttons()).toEqual(["Cancel", "Send to…", "Make 2 tasks"]);
  // Who: only beside a ticked card, me first.
  expect(line("Hack week")?.querySelector("select")).toBeNull();
  const who = line("Ask Lisbon")?.querySelector("select");
  expect([who?.getAttribute("aria-label"), ...[...(who?.options ?? [])].map((x) => x.textContent)]).toEqual(["Who does “Ask Lisbon”", "Nobody yet", "Asha (you)", "Ben"]);
  await fill(who, "u2");
  expect(sheet()?.textContent).toContain("Whoever you pick will be told it is theirs.");
  await press(button("Make 2 tasks"));
  await flush(); await flush();
  const back = (id: string) => ({ from: "creative", title: "A card in Offsite ideas", back: { session: "s-offsite", title: "Offsite ideas", kind: "brainstorm", card: id } });
  expect(calls(CREATE).map(([, x]) => x)).toEqual([
    { title: "Book the boat", notes: "For twelve\n\nFrom the session “Offsite ideas”.", work: back("c1") },
    { title: "Ask Lisbon", notes: "From the session “Offsite ideas”.", assignee: "user:u2", work: back("c2") },
  ]);
  expect(calls(CREATE)[0]?.[2]).toMatchObject({ context: CONTEXT });
  expect(shared.value(cardTaskId("c2"))).toMatchObject({ t: "task", state: "made", task: "tsk_2", by: asha });
  expect([sheet(), chip("c1")?.textContent, chip("c2")?.textContent, chip("c3")]).toEqual([null, "To do", "Ben · To do", null]);
  expect(said()).toBe("2 tasks added to the Board.");
  expect(fx.send).not.toHaveBeenCalled();
});

it("shows where it is, keeps what was refused with its reason, and tries only that again", async () => {
  await open();
  await fromRecap();
  await tick("Hack week");
  refuse = "Ask Lisbon";
  const go = gate();
  await press(button("Make 3 tasks"));
  expect(sheet()?.textContent).toContain("Making 1 of 3 tasks…");
  expect([line("Book the boat")?.textContent, buttons(), sheet()?.querySelector('[role="status"]')?.textContent]).toEqual(["Book the boat For twelveMaking…", ["Close", "Send to…", "Making…"], ""]);
  await go();
  // The two that were made left the list; the one that was not says why.
  expect(sheet()?.querySelector('[role="status"]')?.textContent).toBe("2 tasks added to the Board. 1 card has no task yet.");
  expect(line("Ask Lisbon")?.textContent).toContain("No task was made. Priority is required.");
  expect([...(sheet()?.querySelectorAll(".offer-there-row") ?? [])].map((x) => x.textContent)).toEqual(["Book the boat For twelveTo do", "Hack weekTo do"]);
  expect([buttons(), said()]).toEqual([["Cancel", "Send to…", "Try again"], ""]);
  refuse = null;
  await press(button("Try again"));
  await flush();
  expect([sheet(), calls(CREATE).length, chip("c2")?.textContent, said()]).toEqual([null, 4, "To do", "1 task added to the Board."]);
});

it("goes on when the sheet is closed, and says in the session what failed", async () => {
  await open();
  await fromRecap();
  refuse = "Ask Lisbon";
  const go = gate();
  await press(button("Make 2 tasks"));
  await press(button("Close"));
  expect(sheet()).toBeNull();
  await go();
  expect(chip("c1")?.textContent).toBe("To do");
  expect(root.querySelector(".creative-notice")?.textContent).toContain("1 task added to the Board. “Ask Lisbon” has no task yet. No task was made. Priority is required.");
  // Opened again, it is there to try again.
  await fromRecap();
  expect(line("Ask Lisbon")?.textContent).toContain("Priority is required.");
  expect(buttons()).toContain("Try again");
});

it("leaves a card alone that someone else took meanwhile, and says who", async () => {
  await open();
  await fromRecap();
  const go = gate();
  await press(button("Make 2 tasks"));
  await byBen("c2", "tsk_9");
  await go();
  expect(calls(CREATE)).toHaveLength(1);
  expect(sheet()?.textContent).toContain("1 task added to the Board. Someone else was first with 1 card.");
  expect(sheet()?.querySelector(".offer-there")?.textContent).toContain("Ben already made a task from this card.");
});

it("does not offer a card that has a task again, opens that one, and has no main button once every card has one", async () => {
  await byBen("c1", "tsk_1", "doing");
  await open();
  await fromRecap();
  expect(buttons()).toEqual(["Cancel", "Send to…", "Make 1 task"]);
  const there = () => [...(sheet()?.querySelectorAll<HTMLButtonElement>(".offer-there-row") ?? [])];
  expect(there().map((x) => x.textContent)).toEqual(["Book the boat For twelveBen · In progress"]);
  await press(there()[0]);
  expect(sheet()).toBeNull();
  expect(fx.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_1" } });
  await byBen("c2", "tsk_2"); await byBen("c3", "tsk_3");
  await fromRecap();
  expect(sheet()?.textContent).toContain("Every card here is already on the Board.");
  expect([buttons(), there().length]).toEqual([["Close"], 3]);
});

it("makes only the selected cards from the bar over them", async () => {
  await open();
  for (const id of ["c3", "c1"]) await act(async () => { cardEl(id)?.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true })); });
  await press([...root.querySelectorAll(".picked-bar button")].find((b) => b.textContent === "Make tasks"));
  expect([...(sheet()?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [])].map((x) => x.checked)).toEqual([true, true]);
  expect(line("Ask Lisbon")).toBeUndefined();
  await press(button("Make 2 tasks"));
  await flush(); await flush();
  expect(calls(CREATE).map(([, x]) => (x as { title: string }).title)).toEqual(["Hack week", "Book the boat"]);
});

it("has nobody to give them to on a personal workspace", async () => {
  await open({ personal: true });
  await fromRecap();
  expect(sheet()?.textContent).toContain("They go on your own Board, on this device.");
  expect([sheet()?.querySelector("select"), calls(WHO).length]).toEqual([null, 0]);
  await press(button("Make 2 tasks"));
  await flush(); await flush();
  expect([calls(CREATE).length, sheet()]).toEqual([2, null]);
});

it("is the sheet it was without the Board, or for someone who can only look", async () => {
  installed = false;
  await open();
  await fromRecap();
  expect([buttons(), sheet()?.querySelector("select"), sheet()?.querySelector(".st")]).toEqual([["Cancel", "Send to…"], null, null]);
  await press(button("Send to…"));
  expect(fx.send).toHaveBeenCalledWith(expect.objectContaining({ intent: "share.text", choose: true, data: expect.objectContaining({ text: "- [ ] Book the boat For twelve\n- [ ] Ask Lisbon\n" }) }));
  await act(() => render(null, root));
  installed = true;
  await open({ readOnly: true });
  await fromRecap();
  expect(buttons()).toEqual(["Cancel", "Send to…"]);
});

it("says in the recap and in its copies what came of the cards", async () => {
  const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  await open();
  await recap();
  const copy = async (name: string) => { await press([...root.querySelectorAll(".recap button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name)); return writeText.mock.lastCall?.[0]; };
  expect(root.querySelector(".recap-came")).toBeNull();
  expect(await copy("Copy Decided")).toBe("## Decided\n\n- Book the boat For twelve\n- Ask Lisbon\n");
  await byBen("c1", "tsk_1", "done"); await byBen("c2", "tsk_2", "doing");
  expect(root.querySelector(".recap-came")?.textContent).toBe("On the Board: 1 of 2 tasks done");
  expect([...root.querySelectorAll(".recap-task")].map((x) => x.textContent)).toEqual(["Done", "Ben · In progress"]);
  expect(await copy("Copy Decided")).toBe("## Decided\n\n- [x] Book the boat For twelve\n- [ ] Ask Lisbon (Ben, In progress)\n");
  expect(await copy("Copy summary")).toContain("## Ideas\n\n- Hack week\n\n## Decided\n\n- [x] Book the boat For twelve\n- [ ] Ask Lisbon (Ben, In progress)\n");
});

it("counts a card made from a Board task as on the Board: not offered again, and in what came of them", async () => {
  await shared.write([{ op: "set", id: "c1", value: { ...card("Book the boat", "decided", 1), source: { app: "dev.mini.teamboard", title: "Book the boat", back: { view: "main", params: { task: "tsk_9" } } } } as Item }]);
  tasks = [{ id: "tsk_9", title: "Book the boat", columnId: "done", assignee: "Ben" }];
  await open();
  await fromRecap();
  expect(buttons()).toEqual(["Cancel", "Send to…", "Make 1 task"]);
  expect(sheet()?.querySelector(".offer-there")?.textContent).toBe("Already on the BoardBook the boatDone");
  expect(root.querySelector(".recap")?.textContent).toContain("On the Board: 1 task, done");
});
