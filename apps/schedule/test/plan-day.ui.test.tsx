// @vitest-environment happy-dom
// "Plan today in one pass" (Labs) in the whole app: the line, the plan it opens, what it writes and how that is taken back.
import { render } from "preact";
import { act } from "preact/test-utils";
import { MiniApiError } from "@mini/sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, buttons, click, event, lab, me, need, press, root, row, setLabs, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { PLAN_KEY, type PlanBook } from "../src/planRecord";
import type { ScheduleEvent } from "../src/model";
import { BUSY_DEVICE_KEY } from "../src/busy";
import { replyId } from "../src/replies";
import { PLANNED_NOTE } from "../src/river";

// Wednesday 7 February 2024, 9 in the morning.
const on = (h: number, m = 0, d = 7) => new Date(2024, 1, d, h, m).getTime();
const KEY = "2024-02-07";
const ON = { labsPlanDay: true };
const BOARD = "teamboard.tasks.list.v1", NOTES = "notes.todos.dated.v1", FOCUS = "focus.session.start.v1";
const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
let tasks: object[], todos: object[];
const task = (id: string, title: string, o: object = {}) => ({ id, title, columnId: "todo", due: null, ...o });
const todo = (line: number, text: string, due = KEY) => ({ id: `n1:${line}`, noteId: "n1", note: "Errands", text, due, open: `${line}:${text}` });

const line = () => root.querySelector<HTMLElement>(".plan-line");
const dialog = () => document.querySelector<HTMLElement>(".plan-dialog");
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const rows = (list = "ol") => [...need(dialog(), "the plan").querySelectorAll<HTMLElement>(`${list} .plan-row`)].map((r) => r.querySelector(".plan-t")?.textContent);
const rowOf = (title: string) => need([...need(dialog(), "the plan").querySelectorAll<HTMLElement>(".plan-row")].find((r) => r.querySelector(".plan-t")?.textContent === title), title);
const when = (title: string) => rowOf(title).querySelector(".plan-when")?.textContent;
const tick = (title: string) => click(rowOf(title).querySelector("input"), title);
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); };
const plan = async () => { await press("Plan today"); await settle(); await vi.waitFor(() => expect(dialog()?.querySelector(".plan-row, .mini-empty")).toBeTruthy()); };
const add = () => click(buttons(need(dialog(), "the plan")).find((b) => b.classList.contains("primary")), "the one button");
const mine = () => lab.mine.rows.map((r) => r.value as ScheduleEvent).sort((a, b) => a.start - b.start);
const book = () => lab.kv.get(PLAN_KEY) as PlanBook | undefined;
const asked = (action: string) => lab.call.mock.calls.filter((c) => c[0] === action);

beforeEach(() => {
  setUp(on(9));
  lab.settings = ON;
  lab.apps = ["dev.mini.teamboard", "dev.mini.notes", "dev.mini.focus"].map((id) => ({ id }));
  tasks = [task("t1", "Send the quote", { due: "2024-02-05" }), task("t2", "Choose photos", { due: KEY }), task("t3", "Write the page", { columnId: "doing" }), task("t4", "Some day")];
  todos = [todo(2, "Book the van"), todo(3, "Call the florist")];
  lab.call.mockImplementation(async (action: string) => (action === BOARD ? { board: { columns }, tasks } : action === NOTES ? { todos } : {}));
  lab.shared.rows = [
    row("review", { title: "Design review", host: asha, attendees: [me], start: on(10), end: on(11) }),
    row("theirs", { title: "Not mine", host: asha, start: on(11), end: on(17) }),
  ];
});
afterEach(tearDown);

it("shows, reads and stores nothing with the lab off, and goes at once when it is switched off", async () => {
  lab.settings = {};
  await start();
  expect(line()).toBeNull();
  expect(asked(NOTES)).toHaveLength(0);
  expect(asked(BOARD).every((c) => (c[1] as { assignee?: string }).assignee === undefined)).toBe(true);
  expect(lab.cap.mock.calls.some((c) => c[2]?.key === PLAN_KEY)).toBe(false);
  await setLabs(ON);
  await settle();
  expect(line()?.textContent).toContain("5 things for today, 8 hr free");
  await setLabs({});
  expect(line()).toBeNull();
});

it("asks a team board only for the person's own tasks", async () => {
  await start();
  expect(asked(BOARD).some((c) => (c[1] as { assignee?: string }).assignee === "me")).toBe(true);
});

it("opens with the plan made around the meetings, adds it once as Only me events, and takes exactly that back", async () => {
  await start();
  await plan();
  expect(rows()).toEqual(["Send the quote", "Choose photos", "Book the van", "Call the florist", "Write the page"]);
  expect(when("Send the quote")).toBe("9 – 9:45 AM");
  expect(when("Choose photos")).toBe("11:15 AM – 12 PM");
  expect(dialog()?.textContent).toContain("open for what comes up");
  expect(lab.mine.batch).not.toHaveBeenCalled();
  const primary = need(buttons(need(dialog(), "the plan")).find((b) => b.classList.contains("primary")), "the one button");
  expect(primary.textContent).toBe("Add 4 blocks to today");
  await act(async () => { primary.click(); primary.click(); await new Promise((r) => setTimeout(r, 0)); });
  await settle();
  expect(lab.mine.batch).toHaveBeenCalledTimes(1);
  expect(lab.shared.batch).not.toHaveBeenCalled();
  expect(lab.shared.update).not.toHaveBeenCalled();
  expect(mine().map((e) => e.title)).toEqual(["Send the quote", "Choose photos", "2 quick things", "Write the page"]);
  expect(mine().every((e) => e.attendees.length === 0 && e.host.id === me.id && !e.live)).toBe(true);
  expect(dialog()).toBeNull();
  expect(line()?.textContent).toContain("Added 4 blocks to today. Only you see them.");
  expect(document.activeElement).toBe(button("Undo"));
  expect(book()?.plans[0]?.items.map((i) => [i.source, i.id, i.title])).toEqual([
    ["board", "t1", "Send the quote"], ["board", "t2", "Choose photos"], ["notes", "n1:2", "Book the van"], ["notes", "n1:3", "Call the florist"], ["board", "t3", "Write the page"]]);
  await press("Undo");
  await settle();
  expect(lab.mine.rows).toHaveLength(0);
  expect(lab.shared.rows).toHaveLength(2);
  expect(line()?.textContent).toContain("Took 4 blocks back.");
  expect(book()?.plans).toEqual([]);
  expect(button("Plan today")).toBeTruthy();
});

it("leaves a block that was changed since, and says so", async () => {
  await start();
  await plan();
  await add();
  const moved = need(lab.mine.rows.find((r) => (r.value as ScheduleEvent).title === "Choose photos"), "the block");
  await act(async () => { lab.mine.rows = lab.mine.rows.map((r) => (r === moved ? { ...r, seq: 900 } : r)); lab.mine.tell(); });
  await press("Undo");
  await settle();
  expect(mine().map((e) => e.title)).toEqual(["Choose photos"]);
  expect(line()?.textContent).toContain("Took 3 blocks back. 1 block changed since and was left as it is.");
  expect(book()?.plans[0]?.items.map((i) => i.id)).toEqual(["t2"]);
});

it("lays the day out again for a tick, a length and a step, and keeps focus with the thing", async () => {
  await start();
  await plan();
  await tick("Send the quote");
  expect(rows("ul.rest")).toEqual(["Send the quote"]);
  expect(document.activeElement).toBe(rowOf("Send the quote").querySelector("input"));
  await tick("Send the quote");
  expect(when("Send the quote")).toBe("9 – 9:45 AM");
  await tick("Send the quote");
  await tick("Book the van");
  expect(when("Call the florist")).toBe("12:15 – 12:30 PM");
  await tick("Send the quote");
  expect(when("Send the quote")).toBe("2 – 2:45 PM");
  const select = need(rowOf("Choose photos").querySelector("select"), "the length");
  await act(async () => { select.value = "120"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(when("Choose photos")).toBe("11:15 AM – 1:15 PM");
  expect(document.activeElement, "the arrow keys go on changing the length").toBe(select);
  await click(button("Later: Choose photos"), "Later");
  expect(rows().indexOf("Choose photos")).toBeGreaterThan(rows().indexOf("Write the page"));
  expect(document.activeElement).toBe(button("Later: Choose photos"));
});

it("says which app did not answer and plans from the rest", async () => {
  lab.call.mockImplementation(async (action: string) => { if (action === NOTES) throw new Error("down"); return action === BOARD ? { board: { columns }, tasks } : {}; });
  await start();
  expect(line()?.textContent).toContain("3 things for today");
  await plan();
  expect(dialog()?.textContent).toContain("Notes did not answer, so its things are not here.");
  expect(rows()).toHaveLength(3);
});

it("does not ask for an app that is not here, and does not blame it", async () => {
  lab.apps = [{ id: "dev.mini.teamboard" }];
  await start();
  expect(asked(NOTES)).toHaveLength(0);
  await plan();
  expect(dialog()?.textContent).not.toContain("did not answer");
});

it("has no line when nothing waits, and says so when asked from the menu or with P", async () => {
  tasks = []; todos = [];
  await start();
  expect(line()).toBeNull();
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", bubbles: true })); });
  await settle();
  expect(dialog()?.textContent).toContain("Nothing is waiting for today.");
  await press("Close");
  await press("More");
  await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent?.includes("Plan today")), "the menu row");
  await settle();
  expect(dialog()).toBeTruthy();
});

it("says a full day is full, names what waits, and plans the next working day instead", async () => {
  lab.shared.rows = [row("all", { title: "Workshop", start: on(8), end: on(18) })];
  await start();
  expect(line()?.textContent).toContain("5 things for tomorrow, 10 hr free");
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "P", bubbles: true })); });
  await settle();
  expect(dialog()?.textContent).toContain("Your day is full. These can go into tomorrow.");
  expect(rows("ul.rest")).toHaveLength(5);
  await click(buttons(need(dialog(), "the plan")).find((b) => b.textContent === "Plan tomorrow"), "Plan tomorrow");
  await settle();
  await vi.waitFor(() => expect(rows().length).toBeGreaterThan(0));
  await add();
  expect(mine().every((e) => e.start >= on(8, 0, 8) && e.end <= on(18, 0, 8))).toBe(true);
  expect(line()?.textContent).toContain("to tomorrow");
  expect(book()?.plans[0]?.day).toBe("2024-02-08");
});

it("becomes the plan of the new day when midnight passes while it is open", async () => {
  const { PlanDay } = await import("../src/PlanDayLine");
  const plan = { book: { plans: [] }, fresh: async () => ({ plans: [] }), change: async () => true };
  const client = { invoke: (action: string, input: unknown) => lab.call(action, input) as Promise<never>, installed: async () => new Set(lab.apps.map((a) => a.id)) };
  const draw = (now: number, asked: number) => act(async () => render(<PlanDay stored={[]} me={me} allMine turnout={() => undefined} now={now} hour12 ready roomNow={() => lab.mine as never} roomKind="own" lineHere
    personal project={undefined} client={client} plan={plan} asked={asked} onLine={() => {}} />, root));
  await draw(on(17), 0);
  await draw(on(17), 1);
  await settle();
  expect(dialog()?.textContent).toContain("February 7");
  await draw(on(0, 1, 8), 1);
  await settle();
  expect(dialog()?.textContent).toContain("February 8");
  expect(dialog()?.textContent).toContain("It is a new day, so this is the plan for today.");
});

it("offers tomorrow once the working day is over, and Monday on a Friday", async () => {
  vi.setSystemTime(on(18, 30));
  await start();
  expect(line()?.textContent).toContain("5 things for tomorrow");
  await act(() => render(null, root));
  vi.setSystemTime(on(18, 30, 9));
  await start();
  expect(line()?.textContent).toContain("for Monday");
});

it("knows what is on the day already when it is asked again, and is quiet once planned", async () => {
  await start();
  await plan();
  await add();
  await press("Done");
  expect(line()).toBeNull();
  tasks = [...tasks, task("t9", "Something new", { due: KEY })];
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", bubbles: true })); });
  await settle();
  await vi.waitFor(() => expect(rows()).toEqual(["Something new"]));
  expect(rows("ul")).toEqual([]);
  await add();
  expect(book()?.plans[0]?.items).toHaveLength(6);
});

it("does not add what another window has just planned", async () => {
  await start();
  await plan();
  // The other window wrote the same thing between this plan being drawn and the press, and this one has not heard yet.
  const { blockId } = await import("../src/planDay");
  lab.mine.rows = [{ id: blockId(KEY, "board:t1", () => false), seq: 5, value: event({ title: "Send the quote", start: on(15), end: on(16) }) }];
  await add();
  await settle();
  expect(lab.mine.batch).not.toHaveBeenCalled();
  expect(dialog()?.textContent).toContain("planned somewhere else a moment ago");
});

it("says on the block which Board task it is for, so Board shows the time too, and not on one for quick things or a note", async () => {
  await start();
  await plan();
  await add();
  expect(mine().map((e) => [e.title, e.about, e.notes])).toEqual([
    ["Send the quote", { app: "dev.mini.teamboard", task: "t1", title: "Send the quote" }, undefined],
    ["Choose photos", { app: "dev.mini.teamboard", task: "t2", title: "Choose photos" }, undefined],
    ["2 quick things", undefined, "- Book the van\n- Call the florist"],
    ["Write the page", { app: "dev.mini.teamboard", task: "t3", title: "Write the page" }, undefined],
  ]);
});

const dialogOf = async (title: string) => {
  await click(root.querySelector<HTMLElement>(`.ev-body[aria-label^="${title}"]`), title);
  return need(document.querySelector<HTMLElement>(".event-form"), "the event's dialog");
};
it("has one way to the task in a block's dialog, to its own project's board, and the rows of quick things", async () => {
  await start();
  await plan();
  await add();
  const form = await dialogOf("Choose photos");
  expect(form.querySelector(".about-line")?.textContent).toBe("For a task on Board: Choose photos");
  expect(buttons(form).filter((b) => /Open task/.test(b.textContent ?? ""))).toEqual([]);
  await click(form.querySelector<HTMLElement>(".about-line button"), "the task");
  expect(lab.openView).toHaveBeenLastCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "t2" } });
  await press("Close");
  const quick = await dialogOf("2 quick things");
  expect(quick.querySelector(".about-line")).toBeNull();
  expect([...quick.querySelectorAll(".planned-title")].map((x) => x.textContent)).toEqual(["Book the van", "Call the florist"]);
  await press("Open note: Book the van");
  expect(lab.openView).toHaveBeenLastCalledWith(expect.objectContaining({ app: "dev.mini.notes" }));
});

it("does not offer a task that has time on the calendar from Board, also when that comes while the plan is open", async () => {
  const set = (id: string, t: string, start: number) => ({ id, seq: 7, value: event({ title: "Named otherwise", kind: "build", start, end: start + 3_600_000, about: { app: "dev.mini.teamboard", task: t, title: "x" } }) });
  lab.mine.rows = [set("b1", "t1", on(14, 0, 9)), set("past", "t3", on(8, 0, 6))];
  await start();
  expect(line()?.textContent).toContain("4 things for today");
  await plan();
  expect(rows()).toEqual(["Choose photos", "Book the van", "Call the florist", "Write the page"]);
  await act(async () => { lab.mine.rows = [...lab.mine.rows, set("b2", "t2", on(16))]; lab.mine.tell(); });
  expect(rows()).toEqual(["Write the page", "Book the van", "Call the florist"]);
  // What the River planned before events said what they are for goes by its name.
  await act(async () => { lab.mine.rows = [...lab.mine.rows, { id: "r", seq: 8, value: event({ title: "Write the page", kind: "build", start: on(17), end: on(18), notes: PLANNED_NOTE }) }]; lab.mine.tell(); });
  expect(rows()).toEqual(["Book the van", "Call the florist"]);
});

it("plans over a meeting the person said they are not coming to, until its time changes", async () => {
  lab.shared.rows = [row("review", { title: "Design review", host: asha, attendees: [me], start: on(9), end: on(17) })];
  const says = (of: number) => [{ id: replyId("review", KEY, me.id), seq: 3, by: me.id, value: { answer: "no", start: of, of, name: "Rico" } }];
  await start();
  expect(line()?.textContent).toContain("1 hr free");
  await act(async () => { lab.replies.rows = says(on(9)); lab.replies.tell(); });
  expect(line()?.textContent).toContain("9 hr free");
  await act(async () => { lab.replies.rows = says(on(8)); lab.replies.tell(); });
  expect(line()?.textContent).toContain("1 hr free");
});

it("does not say that nobody knows when the person shares when they are busy", async () => {
  lab.kv.set(BUSY_DEVICE_KEY, "this-computer");
  lab.busy.rows = [{ id: `this-computer~${me.id}`, by: me.id, seq: 5, value: { to: on(0, 0, 8), spans: [] } }];
  await start();
  await plan();
  expect(buttons(need(dialog(), "the plan")).find((b) => b.classList.contains("primary"))?.title).toBe("Adds them as Only me events. Others here see only that you are busy then.");
  await add();
  expect(line()?.textContent).toContain("Added 4 blocks to today. Others here see only that you are busy then.");
  expect(JSON.stringify(lab.busy.rows)).not.toMatch(/quote|photos|quick/);
});

it("does nothing where a block could not stay with the person, and says why when asked", async () => {
  lab.mine.readOnly = true;
  await start();
  expect(line()).toBeNull();
  await press("More");
  await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent?.includes("Plan today")), "the menu row");
  expect(dialog()).toBeNull();
  expect(root.textContent).toContain("Your Only me events cannot be changed right now");
  expect(lab.shared.batch).not.toHaveBeenCalled();
});

it("says what happened when a plan could not be saved, and keeps it open", async () => {
  await start();
  await plan();
  lab.mine.batch.mockRejectedValueOnce(new Error("The disk is full."));
  await add();
  expect(dialog()?.textContent).toContain("Nothing was added: The disk is full.");
  expect(book()).toBeUndefined();
  await add();
  expect(lab.mine.rows).toHaveLength(4);
});

it("still plans when the plan itself cannot be kept", async () => {
  lab.kvFails = true;
  await start();
  await plan();
  await add();
  expect(lab.mine.rows).toHaveLength(4);
  expect(line()?.textContent).toContain("Added 4 blocks");
});

it("speaks alone: Hold focus time waits for it, and has its line once the day is planned", async () => {
  lab.settings = { ...ON, labsHoldFocus: true, labsDayLoad: true };
  await start();
  expect(root.querySelectorAll(".hold-line")).toHaveLength(1);
  expect(line()).toBeTruthy();
  expect(root.querySelector(".load-said")).toBeNull();
  await plan();
  await add();
  await press("Done");
  expect(line()).toBeNull();
  expect(root.querySelector(".hold-line")?.textContent).toContain("open stretch");
});

it("goes away for the day when it is hidden", async () => {
  await start();
  await press("Hide this for today");
  await settle();
  expect(line()).toBeNull();
  expect(book()?.hidden).toBe(KEY);
});

it("does not bring up work on a weekend unless something is due on it", async () => {
  vi.setSystemTime(on(9, 0, 10));
  await start();
  expect(line()).toBeNull();
  await act(() => render(null, root));
  tasks = [task("s", "Water the plants", { due: "2024-02-10" })]; todos = [];
  await start();
  expect(line()?.textContent).toContain("1 thing for today, ");
});

const planned = async () => {
  await start();
  await plan();
  await add();
  await press("Done");
  vi.setSystemTime(on(11, 30));
  await act(() => render(null, root));
  await start();
  await vi.waitFor(() => expect(button("Start focus")).toBeTruthy());
};

it("starts Focus for the block that is on, with what is left of it and its task, only on a press", async () => {
  await planned();
  expect(asked(FOCUS)).toHaveLength(0);
  await press("Start focus");
  expect(asked(FOCUS)[0]?.[1]).toEqual({ title: "Choose photos", minutes: 30, linkedTaskId: "t2" });
  expect(root.textContent).toContain("Focus started, 30 min.");
  expect(button("Start focus")).toBeUndefined();
  await press("Open task");
  expect(lab.openView).toHaveBeenLastCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "t2" } });
});

it("says so when a Focus block is running, or when it was not allowed", async () => {
  await planned();
  const answers = need(lab.call.getMockImplementation(), "the answers");
  let code: "conflict" | "request_denied" = "request_denied";
  lab.call.mockImplementation(async (action, input) => { if (action === FOCUS) throw new MiniApiError(code, "no", 409); return answers(action, input); });
  await press("Start focus");
  expect(root.textContent).toContain("Focus was not started.");
  code = "conflict";
  await press("Start focus");
  expect(root.textContent).toContain("A Focus block is already running.");
  await press("Open Focus");
  expect(lab.openView).toHaveBeenLastCalledWith({ app: "dev.mini.focus", view: "main" });
});

it("has no Focus button when Focus is not here, and still opens the task", async () => {
  await start();
  await plan();
  await add();
  vi.setSystemTime(on(11, 30));
  lab.apps = lab.apps.filter((a) => a.id !== "dev.mini.focus");
  await act(() => render(null, root));
  await start();
  await vi.waitFor(() => expect(button("Open task")).toBeTruthy());
  expect(button("Start focus")).toBeUndefined();
});
