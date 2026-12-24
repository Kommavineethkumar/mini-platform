// @vitest-environment happy-dom
// A card is one task, for whom and when it says, whichever way it is made: Make a task, Make tasks… and an action item's Send to Tasks
// (Labs), over one room, with the Board played by a few lines; what the card then shows, and the recap's line about the cards that
// could be tasks too. What the words say is in action-items.test.ts, and making one once in cardTasks.test.ts.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sharedRoom } from "./support/sharedRoom";

const fx = vi.hoisted(() => ({ room: null as unknown, scope: {} as object, settings: {} as Record<string, unknown>, ended: false, openView: vi.fn(), call: vi.fn(), cap: vi.fn() }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: { scope: () => fx.scope, onScope: () => () => {}, room: async () => fx.room },
    context: { account: "acc", org: "org", workspace: "ws_1" }, visible: true, cap: fx.cap, call: fx.call, onActive: () => () => {},
    onViewParams: () => () => {}, activeInterval: () => () => {}, settings: fx.settings, on: () => () => {}, request: async () => [], kv: { get: async () => undefined, set: async () => {} },
    ui: { setTitle: () => {}, openView: fx.openView, toastError: vi.fn() },
  },
  liveSession: () => ({
    snapshot: () => ({
      state: fx.ended ? { title: "Sync", kind: "meeting", host: { id: "u2", name: "Ben" }, startedAt: 1, endedAt: 2, timer: null, spotlight: null } : null, phase: fx.ended ? "ended" : "idle",
      people: [], hands: [], bursts: [], me: { id: "me", name: "Asha", hand: false, host: false }, hostHere: false, canStart: true, canControl: false, canTakeOver: false,
    }),
    subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
  }),
}));
import { actionId, type ActionItem } from "../src/actionItems";
import { cardTaskId } from "../src/cardTaskItems";
import { RULES_ID, voteId, type Item } from "../src/model";
import { Session } from "../src/Session";

const LIST = "teamboard.tasks.list.v1", CREATE = "teamboard.task.create.v1", UPDATE = "teamboard.task.update.v1", WHO = "teamboard.project.people.v1";
const asha = { id: "me", name: "Asha" }, ben = { id: "u2", name: "Ben Ode" }, PEOPLE = [ben, asha];
// Thursday, December 24, 2026.
const NOW = new Date(2026, 11, 24, 10).getTime();
const card = (text: string, lane = "actions", by = asha): Item => ({ t: "card", text, lane, by, at: NOW - 60_000 });
const todo = (id: string, over: Partial<ActionItem> = {}): Item => ({ t: "todo", card: id, owner: null, due: null, by: ben, at: 5, ...over });

let root: HTMLDivElement, shared: ReturnType<typeof sharedRoom>, installed: boolean, tasks: Record<string, unknown>[], people: Promise<unknown> | null;
const start = (cards: Record<string, Item>) => { shared = sharedRoom(Object.entries(cards).map(([id, value]) => ({ id, value }))); };
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  localStorage.clear(); sessionStorage.clear(); delete fx.settings.labsActionItems;
  installed = true; tasks = []; people = null; fx.ended = false;
  vi.spyOn(Date, "now").mockImplementation(() => NOW);
  fx.openView.mockReset();
  fx.cap.mockReset().mockImplementation(async () => ({ actions: installed ? [{ id: LIST }, { id: CREATE }, { id: WHO }] : [] }));
  const nameOf = (to: unknown) => (to === "me" ? asha.name : PEOPLE.find((p) => to === `user:${p.id}`)?.name ?? null);
  fx.call.mockReset().mockImplementation(async (action: string, input: Record<string, unknown>) => {
    if (action === WHO) { await people; return { people: PEOPLE }; }
    if (action === LIST) return { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: tasks.map((t) => ({ ...t })) };
    if (action === UPDATE) { const t = tasks.find((x) => x.id === input.id); if (t) Object.assign(t, "due" in input ? { due: input.due } : {}, "assignee" in input ? { assignee: nameOf(input.assignee) } : {}); return { task: t }; }
    if (action !== CREATE) return { tasks: [], total: 0 };
    const task = { id: `tsk_${tasks.length + 1}`, title: input.title, columnId: "todo", assignee: nameOf(input.assignee), due: input.due ?? null };
    tasks.push(task);
    return { task };
  });
});
afterEach(async () => { await act(() => render(null, root)); document.body.innerHTML = ""; vi.restoreAllMocks(); });

const flush = async (ms = 10) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const press = async (el: Element | null | undefined) => { expect(el, "something to press").toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await flush(); };
async function open({ readOnly = false } = {}) {
  const room = shared.as(asha, readOnly);
  fx.scope = { ...room.scope, account: "acc", orgId: "org", workspaceId: "ws_1" };
  fx.room = { ...room, scope: fx.scope };
  await act(async () => { render(<Session opening={{ session: "s-sync", title: "Sync", kind: "meeting" }} onBack={() => {}} />, root); });
  await flush(); await flush();
}
const cardEl = (id: string) => root.querySelector<HTMLElement>(`[data-card="${id}"]`);
/** What a card shows of its task and its action item. */
const marks = (id: string) => [...(cardEl(id)?.querySelectorAll(".card-task, .ai-stamp, .ai-ask, .ai-take") ?? [])].map((x) => x.textContent);
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const words = (r: Element) => r.querySelector(".t")?.textContent?.trim() ?? r.textContent?.trim() ?? "";
const TASK_ROWS = ["Make a task", "Open its task", "Make it an action", "Who and when"];
const menu = async (id: string) => { await press(cardEl(id)?.querySelector(".card-more button")); return rows().map(words).filter((w) => TASK_ROWS.includes(w)); };
const row = (name: string) => rows().find((r) => words(r) === name);
const key = async (id: string, k: string) => { await act(async () => { cardEl(id)?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); }); await flush(); };
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const button = (name: string, within: ParentNode | null = dialog()) => [...(within?.querySelectorAll("button") ?? [])].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const title = () => dialog()?.querySelector<HTMLInputElement>('input:not([type="date"])'), day = () => dialog()?.querySelector<HTMLInputElement>('input[type="date"]'), who = () => dialog()?.querySelector("select");
const fill = async (el: Element | null | undefined, value: string) => {
  const f = el as HTMLInputElement;
  await act(async () => { f.value = value; f.dispatchEvent(new Event(f.tagName === "SELECT" ? "change" : "input", { bubbles: true })); });
};
const made = () => fx.call.mock.calls.filter(([a]) => a === CREATE).map(([, x]) => { const { title: t, assignee, due, labels } = x as Record<string, unknown>; return [t, assignee, due, labels]; });
const sheet = () => document.querySelector<HTMLElement>(".creative-offer");
const line = (text: string) => [...(sheet()?.querySelectorAll<HTMLElement>(".offer-list li") ?? [])].find((l) => l.textContent?.includes(text));
const openRecap = async () => { if (!root.querySelector(".recap.open")) await press(root.querySelector(".recap-toggle")); };
const makeTasks = async () => { await openRecap(); await press([...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "What next")); await press(row("Make tasks…")); await flush(); };
const came = () => root.querySelector(".recap-came")?.textContent ?? null;

describe("who and when the card says", () => {
  it("fills them in, says who will be told, and keeps the card's words as the title", async () => {
    start({ c1: card("Ben to send the deck by Friday") });
    await open();
    await key("c1", "t");
    expect([title()?.value, who()?.value, day()?.value]).toEqual(["Ben to send the deck by Friday", "u2", "2026-12-25"]);
    expect(dialog()?.textContent).toContain("Ben Ode will be told it is theirs.");
    await press(button("Create task"));
    await flush();
    expect(made()).toEqual([["Ben to send the deck by Friday", "user:u2", "2026-12-25", undefined]]);
    expect(marks("c1")).toEqual(["Ben Ode · To do · Tomorrow"]);
  });

  it("can be changed and cleared", async () => {
    start({ c1: card("Ben to send the deck by Friday") });
    await open();
    await key("c1", "t");
    await fill(who(), ""); await fill(day(), "");
    expect(dialog()?.textContent).not.toContain("will be told");
    await press(button("Create task"));
    expect(made()).toEqual([["Ben to send the deck by Friday", undefined, undefined, undefined]]);
  });

  it("changes nothing by itself once the person has changed something", async () => {
    start({ c1: card("Ben to send the deck by Friday") });
    let go = () => {};
    people = new Promise<void>((r) => { go = r; });
    await open();
    await key("c1", "t");
    expect([who()?.disabled, who()?.value, day()?.value]).toEqual([true, "", "2026-12-25"]);
    await fill(title(), "Send the new deck");
    await act(async () => go()); await flush();
    expect([title()?.value, who()?.disabled, who()?.value]).toEqual(["Send the new deck", false, ""]);
  });

  it("gives what a card's writer said they will do to them, and not to whoever presses", async () => {
    start({ c1: card("I'll send the deck", "actions", ben) });
    await open();
    await key("c1", "t");
    expect([title()?.value, who()?.value, day()?.value]).toEqual(["I'll send the deck", "u2", ""]);
  });

  it("starts each card of Make tasks… with them, and a day can be left out", async () => {
    start({ c1: card("Ben to send the deck by Jan 1"), c2: card("Book the room tomorrow"), c3: card("Ask legal"), c4: card("Ben will write it up today", "notes") });
    await open();
    await makeTasks();
    const at = (t: string) => [line(t)?.querySelector("select")?.value ?? null, line(t)?.querySelector(".offer-task-day")?.textContent ?? null];
    // Nothing beside a card that is not ticked.
    expect([at("deck"), at("room"), at("legal"), at("write it up")]).toEqual([["u2", "Fri, Jan 1"], ["", "Fri, Dec 25"], ["", null], [null, null]]);
    expect(sheet()?.textContent).toContain("Whoever you pick will be told it is theirs.");
    await press(button("Leave out Friday, December 25", sheet()));
    expect([at("room"), document.activeElement === line("room")?.querySelector("input")]).toEqual([["", null], true]);
    await press(button("Make 3 tasks", sheet()));
    await flush(); await flush();
    expect(made()).toEqual([["Ben to send the deck by Jan 1", "user:u2", "2027-01-01", undefined], ["Book the room tomorrow", undefined, undefined, undefined], ["Ask legal", undefined, undefined, undefined]]);
  });

  it("takes nobody for a card when the person says so", async () => {
    start({ c1: card("Ben to send the deck") });
    await open();
    await makeTasks();
    await fill(line("deck")?.querySelector("select"), "");
    expect(sheet()?.textContent).not.toContain("will be told");
    await press(button("Make 1 task", sheet()));
    await flush();
    expect(made()).toEqual([["Ben to send the deck", undefined, undefined, undefined]]);
  });
});

describe("an action item and its card are one task (Labs)", () => {
  beforeEach(() => { fx.settings.labsActionItems = true; });

  it("goes to the card's own place, shows one mark, and is not offered again", async () => {
    start({ c1: card("Send the deck\nTo everyone"), [actionId("c1")]: todo("c1", { owner: ben, due: "2026-12-28" }) });
    await open();
    expect(marks("c1")).toEqual(["BOBen OdeMon"]);
    await press(button("Send to Tasks", root));
    await flush(); await flush();
    expect(made()).toEqual([["Send the deck", "user:u2", "2026-12-28", ["creative"]]]);
    expect(shared.value(cardTaskId("c1"))).toMatchObject({ state: "made", task: "tsk_1", by: asha });
    // Who, where it stands and when, once.
    expect(marks("c1")).toEqual(["Ben Ode · To do · Mon"]);
    expect(button("Send to Tasks", root)).toBeUndefined();
    expect(await menu("c1")).toEqual(["Who and when", "Open its task"]);
    await makeTasks();
    expect([...(sheet()?.querySelectorAll(".offer-there-row") ?? [])].map((x) => x.textContent)).toEqual(["Send the deck To everyoneBen Ode · To do · Mon"]);
  });

  it("starts a task with the item's owner and day, and the item says what the task then says", async () => {
    start({ c1: card("Asha to send the deck by Friday"), [actionId("c1")]: todo("c1", { owner: ben, due: "2026-12-28" }) });
    await open();
    await key("c1", "t");
    expect([who()?.value, day()?.value]).toEqual(["u2", "2026-12-28"]);
    await fill(who(), "me"); await fill(day(), "2026-12-29");
    await press(button("Create task"));
    await flush();
    expect(shared.value(actionId("c1"))).toMatchObject({ owner: asha, due: "2026-12-29" });
    // In Tasks, and not sent a second time.
    expect(root.querySelector(".ai-tray")?.textContent).toContain("All in Tasks");
    expect([button("Send to Tasks", root), made().length, marks("c1")]).toEqual([undefined, 1, ["Asha · To do · Tue"]]);
  });

  it("says who once on a card that became a task without being an item", async () => {
    start({ c1: card("Send the deck"), [cardTaskId("c1")]: { t: "task", card: "c1", title: "Send the deck", by: ben, at: 1, state: "made", task: "tsk_1" } as Item, c2: card("Ask legal") });
    tasks = [{ id: "tsk_1", title: "Send the deck", columnId: "todo", assignee: "Ben Ode" }];
    await open();
    expect([marks("c1"), marks("c2")]).toEqual([["Ben Ode · To do"], ["Who's on it?"]]);
    expect(await menu("c1")).toEqual(["Open its task"]);
    expect(await menu("c2")).toEqual(["Make it an action", "Make a task"]);
  });

  it("still changes the task when its owner or day changes, and the card says so at once", async () => {
    start({ c1: card("Send the deck"), [actionId("c1")]: todo("c1", { owner: asha }), [cardTaskId("c1")]: { t: "task", card: "c1", title: "Send the deck", by: ben, at: 1, state: "made", task: "tsk_1" } as Item, c2: card("Ben's", "notes", ben) });
    tasks = [{ id: "tsk_1", title: "Send the deck", columnId: "todo", assignee: "Asha" }];
    await open();
    await menu("c1");
    await press(row("Who and when"));
    await press([...document.querySelectorAll(".ai-chip")].find((b) => b.textContent === "Tomorrow"));
    await press([...document.querySelectorAll(".ai-chip")].find((b) => b.textContent?.endsWith("Ben Ode")));
    await flush();
    expect(fx.call.mock.calls.filter(([a]) => a === UPDATE)).toEqual([
      [UPDATE, { id: "tsk_1", due: "2026-12-25" }, expect.objectContaining({ context: expect.objectContaining({ workspace: "ws_1" }) })],
      [UPDATE, { id: "tsk_1", assignee: "user:u2" }, expect.anything()],
    ]);
    expect(shared.value(actionId("c1"))).toMatchObject({ owner: ben, due: "2026-12-25" });
    expect(marks("c1")).toEqual(["Ben Ode · To do · Tomorrow"]);
  });

  it("keeps the stamp, and sends nothing, without the Board", async () => {
    start({ c1: card("Send the deck"), [actionId("c1")]: todo("c1", { owner: ben }) });
    installed = false;
    await open();
    expect([marks("c1"), button("Send to Tasks", root)]).toEqual([["BOBen Ode"], undefined]);
  });
});

describe("an item that was sent before the two were one", () => {
  beforeEach(() => {
    start({ c1: card("Send the deck"), [actionId("c1")]: todo("c1", { owner: ben, task: { id: "tsk_old", by: ben, at: 6 } }), c2: card("Ask legal") });
    tasks = [{ id: "tsk_old", title: "Send the deck", columnId: "todo", assignee: "Ben Ode" }];
  });
  for (const lab of [true, false]) it(`is its card's task, with the lab ${lab ? "on" : "off"}`, async () => {
    if (lab) fx.settings.labsActionItems = true;
    await open();
    expect([marks("c1"), marks("c2")]).toEqual([["Ben Ode · To do"], lab ? ["Who's on it?"] : []]);
    expect(await menu("c1")).toEqual(lab ? ["Who and when", "Open its task"] : ["Open its task"]);
    await press(row("Open its task"));
    await key("c1", "t");
    expect(fx.openView.mock.calls.map(([o]) => (o as { params: object }).params)).toEqual([{ task: "tsk_old" }, { task: "tsk_old" }]);
    // The bar over selected cards opens the same sheet with only this one.
    await key("c1", "x");
    await press([...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Make tasks"));
    expect([sheet()?.textContent?.includes("This card is already on the Board."), sheet()?.querySelector("select")]).toEqual([true, null]);
    expect([root.querySelector(".ai-tray") !== null, made().length]).toEqual([lab, 0]);
  });

  it("can be a task again once that one was deleted on the Board", async () => {
    tasks = [];
    fx.settings.labsActionItems = true;
    await open();
    expect(marks("c1")).toEqual(["BOBen Ode"]);
    await press(button("Send to Tasks", root));
    await flush(); await flush();
    expect([made().length, marks("c1"), button("Send to Tasks", root)]).toEqual([1, ["Ben Ode · To do"], undefined]);
  });
});

describe("the cards that could be tasks", () => {
  const link = (id: string): Item => ({ t: "task", card: id, title: id, by: ben, at: 1, state: "made", task: `t_${id}` }) as Item;
  const task = (id: string) => ({ id: `t_${id}`, title: id, columnId: "todo" });
  const four = () => start({ a: card("A"), b: card("B"), c: card("C"), d: card("D", "notes") });

  it("are in the recap's line once some have a task, and open Make tasks…", async () => {
    four();
    await open();
    await openRecap();
    // Not before the session has ended while none has a task.
    expect(came()).toBeNull();
    tasks = [task("a")];
    await act(async () => { await shared.write([{ op: "set", id: cardTaskId("a"), value: link("a") }]); });
    await flush();
    expect(came()).toBe("On the Board: 1 task, not done yet · 2 more could be tasks");
    await press(button("2 more could be tasks", root));
    expect([...(sheet()?.querySelectorAll('.offer-task input:checked') ?? [])]).toHaveLength(2);
    await press(button("Cancel", sheet()));
    tasks.push(task("b"), task("c"));
    await act(async () => { await shared.write(["b", "c"].map((id) => ({ op: "set" as const, id: cardTaskId(id), value: link(id) }))); });
    await flush();
    expect(came()).toBe("On the Board: 0 of 3 tasks done");
  });

  it("are said when the session has ended, also while votes are hidden, for people who can make them", async () => {
    four();
    await shared.write([{ op: "set", id: RULES_ID, value: { t: "rules", votes: 3, hidden: true, by: ben, at: 1 } }, { op: "set", id: voteId("d", "u2"), value: { t: "vote", card: "d", by: ben, at: 1 } }]);
    fx.ended = true;
    await open();
    await openRecap();
    expect(came()).toBe("3 cards could be tasks on the Board");
    await act(() => render(null, root));
    await open({ readOnly: true });
    await openRecap();
    expect(came()).toBeNull();
    await act(() => render(null, root));
    installed = false;
    await open();
    await openRecap();
    expect(came()).toBeNull();
  });
});
