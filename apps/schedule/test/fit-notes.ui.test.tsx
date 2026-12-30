// @vitest-environment happy-dom
// Dated to-dos from Notes in "Fit my tasks" (Labs), in the whole app: listed beside the Board's tasks, quick ones in one block, and
// each ticked in its note from the block's dialog.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { button, buttons, click, lab, need, press, root, row, setLabs, setUp, tearDown } from "./labsHarness";
import type { ScheduleEvent } from "../src/model";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { PATIENCE_MS } from "../src/useNoteTodos";

// Wednesday 7 February 2024, a little after nine.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const TASKS = "teamboard.tasks.list.v1", FOCUS = "focus.session.start.v1", DATED = "notes.todos.dated.v1", TICKED = "notes.todos.ticked.v1", SET = "notes.todo.set.v1";
const NOTES = "dev.mini.notes";
interface Line { noteId: string; line: number; text: string; due: string; done?: boolean; locked?: true; refused?: string }
/** The notes as they are now, by line. */
let lines: Line[] = [], tasks: { id: string; title: string; due?: string; columnId: string }[] = [], more = false;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); };
const panel = () => root.querySelector<HTMLElement>(".fit-panel");
const open = async () => { const line = root.querySelector<HTMLElement>(".fit-line"); if (line) { await press("Fit my tasks", line); await settle(); return; } await press("More"); await click([...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((x) => x.textContent === "Fit my tasks"), "the row in More"); await settle(); };
const rows = () => [...need(panel(), "the panel").querySelectorAll<HTMLElement>("[data-task]")];
const titles = () => rows().map((r) => r.querySelector(".fit-title")?.textContent);
const rowOf = (title: string) => need(rows().find((r) => r.querySelector(".fit-title")?.textContent === title), title);
const boxOf = (title: string) => need(rowOf(title).querySelector<HTMLInputElement>('input[type="checkbox"]'), "its box");
const times = () => [...need(panel(), "the panel").querySelectorAll(".fit-time")].map((x) => x.querySelector(".fit-when")?.textContent);
const written = () => lab.mine.rows.map((r) => r.value as ScheduleEvent).filter((v) => v.about);
const asked = (action: string) => lab.call.mock.calls.filter(([a]) => a === action);
const back = async () => { await act(async () => { window.dispatchEvent(new Event("focus")); }); await settle(); };
const undo = async () => { await act(async () => { need(lab.onCommand, "the command listener")({ name: "toast.action", args: { action: "Undo" } }); await new Promise((r) => setTimeout(r, 0)); }); };
const toast = vi.fn<(text: string, action?: string) => void>();
const dialog = () => need(document.querySelector<HTMLElement>(".todo-block"), "the to-dos of the block");
const openBlock = async (id: string) => { await click(root.querySelector<HTMLElement>(`[data-event="${id}"]`), "the block"); await settle(); };
const block = (id: string, words: string[], start: number, o: Partial<ScheduleEvent> = {}) => {
  const [first = "", ...rest] = words;
  return row(id, { title: rest.length ? `${words.length} quick things` : first, kind: "build", start, end: start + words.length * 900_000, about: { app: NOTES, task: "n1", title: first, ...(rest.length ? { also: rest.map((title) => ({ task: "n1", title })) } : {}) }, ...o });
};

beforeEach(() => {
  setUp(on(7, 9, 5));
  lab.settings = { labsFitTasks: true };
  lab.actions = [TASKS, FOCUS, DATED, TICKED, SET].map((id) => ({ id }));
  toast.mockReset();
  lab.toast = toast;
  more = false;
  tasks = [{ id: "t1", title: "Write the launch note", due: "2024-02-08", columnId: "todo" }];
  lines = [
    { noteId: "n1", line: 3, text: "Call the florist", due: "2024-02-08" },
    { noteId: "n1", line: 4, text: "Pay the deposit", due: "2024-02-02" },
    { noteId: "n2", line: 1, text: "Buy packing tape", due: "2024-02-09" },
    { noteId: "n2", line: 2, text: "Renew the passport", due: "2024-01-10" },
    { noteId: "n2", line: 5, text: "Book the summer house", due: "2024-02-20" },
  ];
  const answer = (l: Line) => ({ id: `${l.noteId}:${l.line}`, noteId: l.noteId, note: l.noteId === "n1" ? "Wedding" : "Errands", text: l.text, due: l.due, open: `${l.line}:${l.text} by ${l.due}`, ...(l.locked ? { locked: true } : {}) });
  lab.call.mockImplementation(async (action, input) => {
    if (action === TASKS) return { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks };
    if (action === DATED) return { todos: lines.filter((l) => !l.done).map(answer).sort((a, b) => a.due.localeCompare(b.due)), more };
    if (action === TICKED) return { todos: lines.filter((l) => l.done).map(answer), more: false };
    if (action === SET) {
      const i = input as { id: string; text: string; done: boolean };
      const l = lines.find((x) => x.noteId === i.id && `${x.text} by ${x.due}` === i.text && !!x.done !== i.done);
      if (!l) throw new Error("That to-do changed in its note since, so the note was left as it is. Open the note to tick it there.");
      if (l.refused) throw new Error(l.refused);
      l.done = i.done;
      return { note: {} };
    }
    return {};
  });
  lab.shared.rows = [row("a", { title: "Planning", start: on(7, 10), end: on(7, 12) })];
});
afterEach(async () => { await tearDown(); vi.useRealTimers(); });

it("counts on its line what the panel ticks, once the calendar shows the to-dos of Notes", async () => {
  lab.settings = { labsFitTasks: true, labsNoteTodos: true };
  lab.apps = [{ id: "dev.mini.notes" }, { id: "dev.mini.teamboard" }];
  await start();
  await vi.waitFor(() => expect(root.querySelector(".fit-line")?.textContent).toContain("4 tasks due this week or earlier have no time set aside."));
  await open();
  expect(rows().filter((r) => r.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked)).toHaveLength(4);
});

it("asks Notes nothing until the panel is open, and nothing at all with the switch off", async () => {
  lab.settings = {};
  lab.mine.rows = [block("b1", ["Call the florist"], on(8, 9))];
  await start();
  await openBlock("b1");
  expect(document.querySelector(".about-line, .todo-block")).toBeNull();
  expect(asked(DATED)).toEqual([]);
  await press("Cancel");
  lab.mine.rows = [];
  await act(async () => { lab.mine.tell(); });
  await setLabs({ labsFitTasks: true });
  await settle();
  // The line above the days speaks for the Board, which is read all along.
  expect(root.querySelector(".fit-line")?.textContent).toContain("1 Board task due this week has no time set aside.");
  expect(asked(DATED)).toEqual([]);
  await open();
  expect(asked(DATED)).toHaveLength(1);
  // Whether one was ticked only matters once there is a block for it.
  expect(asked(TICKED)).toEqual([]);
});

it("lists to-dos of the week and of the two weeks before, says they are from Notes, and puts the quick ones in one block with one undo", async () => {
  await start();
  await open();
  expect(titles()).toEqual(["Write the launch note", "Pay the deposit", "Call the florist", "Buy packing tape"]);
  expect(rowOf("Call the florist").textContent).toContain("Due tomorrow · Wedding");
  // Said once, over them, and in the name of their list.
  expect(rowOf("Call the florist").closest("ul")?.getAttribute("aria-labelledby")).toBe([...(panel()?.querySelectorAll("h4") ?? [])].find((h) => h.textContent === "From Notes")?.id);
  expect(rowOf("Pay the deposit").textContent).toContain("Was due Feb 2");
  expect(rowOf("Write the launch note").closest("ul")?.hasAttribute("aria-labelledby")).toBe(false);
  expect(rowOf("Call the florist").querySelector("select")?.value).toBe("15");
  await press("Find times");
  expect(times()).toEqual(["Wed 12 – 1 PM", "Wed 9:15 – 10 AM · 3 quick things"]);
  expect(panel()?.textContent).toContain("Found time for 4 tasks.");
  expect(rowOf("Pay the deposit").textContent).toContain("One of 3 quick things");
  // The one time stands under the last of them.
  expect(rowOf("Buy packing tape").querySelectorAll(".fit-time")).toHaveLength(1);
  await press("Add 2 blocks");
  expect(written().find((v) => v.about?.app === NOTES)).toEqual({
    title: "3 quick things", kind: "build", start: on(7, 9, 15), end: on(7, 10), host: expect.anything(), attendees: [], notes: "Set aside for to-dos in Notes with Fit my tasks.",
    about: { app: NOTES, task: "n1", title: "Pay the deposit", also: [{ task: "n1", title: "Call the florist" }, { task: "n2", title: "Buy packing tape" }] },
  });
  expect(toast.mock.lastCall).toEqual(["Added 2 blocks, only on this device", "Undo"]);
  await settle();
  expect(rowOf("Call the florist").textContent).toContain("Set aside Wed 9:15 – 10 AM");
  expect(boxOf("Call the florist").checked).toBe(false);
  expect(lab.shared.batch).not.toHaveBeenCalled();
  await undo();
  expect(written()).toEqual([]);
  expect(boxOf("Call the florist").checked).toBe(true);
});

it("one that is left out makes the shared block shorter, and one that gets more time has a block of its own", async () => {
  await start();
  await open();
  await press("Find times");
  await act(async () => { boxOf("Pay the deposit").click(); });
  expect(times()[1]).toBe("Wed 9:15 – 9:45 AM · 2 quick things");
  const s = need(rowOf("Buy packing tape").querySelector("select"), "its length");
  await act(async () => { s.value = "60"; s.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(times().slice(1).sort()).toEqual(["Wed 1:15 – 2:15 PM", "Wed 9:15 – 9:30 AM"]);
  // Leaving the dashed block out in the grid leaves out all it is for.
  await act(async () => { boxOf("Pay the deposit").click(); });
  const ghosts = [...root.querySelectorAll<HTMLElement>(".ev.proposed .ev-body")].filter((g) => g.textContent?.includes("florist"));
  await act(async () => { ghosts[0]?.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true })); });
  expect(boxOf("Call the florist").checked).toBe(false);
});

it("what is ticked, or put in Trash, while the panel is open goes from the list and from the proposed block", async () => {
  await start();
  await open();
  await press("Find times");
  need(lines[0], "the florist").done = true;
  lines = lines.filter((l) => l.text !== "Buy packing tape");
  await back();
  expect(titles()).toEqual(["Write the launch note", "Pay the deposit"]);
  expect(times()).toEqual(["Wed 12 – 1 PM", "Wed 9:15 – 9:30 AM"]);
  await press("Add 2 blocks");
  expect(written().find((v) => v.about?.app === NOTES)?.about).toEqual({ app: NOTES, task: "n1", title: "Pay the deposit" });
});

it("an answer cut short takes no proposal away", async () => {
  await start();
  await open();
  await press("Find times");
  more = true;
  lines = lines.slice(0, 1);
  await back();
  expect(times()).toHaveLength(2);
  expect(times()[1]).toContain("3 quick things");
});

it("a to-do that got its time in another window meanwhile is not put there twice", async () => {
  await start();
  await open();
  await press("Find times");
  await act(async () => { lab.mine.rows = [block("other", ["Call the florist", "Pay the deposit"], on(8, 9))]; lab.mine.tell(); });
  expect(times()[1]).toBe("Wed 9:15 – 9:30 AM");
  // Nor is it still ticked for the next search.
  expect(boxOf("Call the florist").checked).toBe(false);
  expect(panel()?.textContent).not.toContain("Found time for");
  await press("Add 2 blocks");
  expect(written().flatMap((v) => (v.about?.app === NOTES ? [v.about.title, ...(v.about.also ?? []).map((x) => x.title)] : [])).sort()).toEqual(["Buy packing tape", "Call the florist", "Pay the deposit"]);
});

it("knows a to-do again after its line moved and its note was renamed, and offers it no second block", async () => {
  lab.mine.rows = [block("b1", ["Call the florist"], on(8, 9))];
  lines = lines.map((l) => ({ ...l, line: l.line + 40 }));
  await start();
  await open();
  expect(boxOf("Call the florist").checked).toBe(false);
  expect(rowOf("Call the florist").textContent).toContain("Set aside Thu 9 – 9:15 AM");
  expect(boxOf("Buy packing tape").checked).toBe(true);
});

it("the block's dialog lists each to-do, opens its note at its line, ticks it there with a way back, and starts Focus by its title", async () => {
  lab.mine.rows = [block("b1", ["Call the florist", "Pay the deposit"], on(8, 9))];
  await start();
  await openBlock("b1");
  expect(document.querySelector(".about-line")?.textContent).toBe("For 2 to-dos in Notes:");
  expect([...dialog().querySelectorAll(".todo-row")].map((r) => r.querySelector(".todo-sub [role=status]")?.textContent)).toEqual(["Due tomorrow", "Was due Feb 2"]);
  await press("Open the note of Call the florist");
  expect(lab.openView).toHaveBeenLastCalledWith({ app: NOTES, view: "main", params: { noteId: "n1", todo: "3:Call the florist by 2024-02-08" } });
  // The line moved a moment ago; Notes finds it by its words.
  need(lines[0], "the florist").line = 12;
  const tick = need(buttons(dialog()).find((b) => b.getAttribute("aria-label") === "Tick off Call the florist"), "its tick");
  tick.focus();
  await click(tick, "Tick it off");
  await settle();
  expect(asked(SET).map(([, i]) => i)).toEqual([{ id: "n1", line: 3, text: "Call the florist by 2024-02-08", done: true, expectedWorkspace: expect.any(String) }]);
  expect(dialog().querySelector(".todo-row")?.textContent).toContain("Done");
  // The same button takes it back, and the keyboard is still on it.
  expect(document.activeElement?.textContent).toBe("Undo");
  await press("Undo: open Call the florist again");
  await settle();
  expect(lines[0]?.done).toBe(false);
  expect(dialog().querySelector(".todo-row")?.textContent).toContain("Due tomorrow");
  await press("Start focus");
  expect(lab.sendIntent).toHaveBeenCalledExactlyOnceWith({ intent: "focus.start", data: { title: "2 quick things", minutes: 30, expectedWorkspace: "team:first" } });
});

it("says what Notes said when a to-do cannot be ticked, and claims nothing of one it does not know", async () => {
  lab.mine.rows = [block("b1", ["Call the florist", "Something reworded since"], on(8, 9))];
  await start();
  await openBlock("b1");
  const [, second] = dialog().querySelectorAll<HTMLElement>(".todo-row");
  expect(second?.textContent).toBe("Something reworded sinceOpen note");
  need(lines[0], "the florist").text = "Call the other florist";
  await press("Tick off Call the florist");
  await settle();
  expect(dialog().querySelector("[role=alert]")?.textContent).toBe("It was not ticked. That to-do changed in its note since, so the note was left as it is. Open the note to tick it there.");
  await press("Open the note of Something reworded since");
  expect(lab.openView).toHaveBeenLastCalledWith({ app: NOTES, view: "main", params: { noteId: "n1" } });
});

it("offers no tick for a to-do of a locked note; a Notes that does not say so yet is not quoted in its words for agents", async () => {
  const LOCKED = "This note is locked for other apps. Tick it in Notes.";
  lab.mine.rows = [block("b1", ["Call the florist", "Pay the deposit"], on(8, 9))];
  need(lines[0], "the florist").locked = true;
  await start(); await openBlock("b1");
  expect([...dialog().querySelectorAll(".todo-row")].map((r) => r.querySelector(":scope > button")?.textContent)).toEqual([undefined, "Tick it off"]);
  expect(buttons(dialog()).find((b) => b.getAttribute("aria-label") === "Open the note of Call the florist")?.title).toBe(LOCKED);
  await press("Open the note of Call the florist");
  expect(lab.openView).toHaveBeenLastCalledWith({ app: NOTES, view: "main", params: { noteId: "n1", todo: "3:Call the florist by 2024-02-08" } });
  need(lines[1], "the deposit").refused = "The person marked this note so that agents can only read it. Leave it as it is; to write something down, make a new note.";
  await press("Tick off Pay the deposit"); await settle();
  expect(dialog().querySelector("[role=alert]")?.textContent).toBe(`It was not ticked. ${LOCKED}`);
});

it("a block that passed is moved on with only what is still to do, and an undo leaves alone what changed since", async () => {
  need(lines[1], "the deposit").done = true;
  lab.mine.rows = [block("b1", ["Call the florist", "Pay the deposit"], on(6, 9))];
  await start();
  expect(root.querySelector('[data-event="b1"]')?.getAttribute("aria-label")).toContain("some to-dos not done");
  await open();
  const slip = () => root.querySelector<HTMLElement>(".fit-slip");
  expect([...(slip()?.querySelectorAll(".fit-open li") ?? [])].map((x) => x.textContent)).toEqual(["Call the florist"]);
  expect(titles()).not.toContain("Call the florist");
  await press("Move 2 quick things to the next open time");
  expect(lab.mine.get("b1")?.value).toMatchObject({ title: "Call the florist", start: on(7, 9, 15), end: on(7, 9, 30), about: { app: NOTES, task: "n1", title: "Call the florist" } });
  expect(slip()).toBeNull();
  await act(async () => { lab.mine.rows = lab.mine.rows.map((r) => ({ ...r, seq: 900 })); lab.mine.tell(); });
  await undo();
  expect(lab.mine.get("b1")?.value).toMatchObject({ start: on(7, 9, 15) });
});

it("offers to free the time once every to-do of a block is ticked", async () => {
  lab.mine.rows = [block("b1", ["Call the florist", "Pay the deposit"], on(8, 9))];
  need(lines[1], "the deposit").done = true;
  await start();
  await open();
  expect(button("Free up 1 block")).toBeUndefined();
  need(lines[0], "the florist").done = true;
  await back();
  expect(root.querySelector('[data-event="b1"]')?.getAttribute("aria-label")).toContain("to-dos done");
  await press("Free up 1 block");
  expect(lab.mine.rows).toEqual([]);
  await undo();
  expect(lab.mine.get("b1")).toBeTruthy();
});

it("lists the Board's tasks without Notes, with one quiet line", async () => {
  lab.actions = [{ id: TASKS }];
  await start();
  await open();
  expect(titles()).toEqual(["Write the launch note"]);
  expect(panel()?.textContent).toContain("Notes is not installed or is turned off, so only Board tasks are listed.");
});

it("offers no note to open from a block while Notes is not here", async () => {
  lab.actions = [{ id: TASKS }];
  lab.mine.rows = [block("b1", ["Call the florist", "Pay the deposit"], on(8, 9))];
  await start();
  await openBlock("b1");
  expect([...dialog().querySelectorAll(".todo-title")].map((t) => t.textContent)).toEqual(["Call the florist", "Pay the deposit"]);
  expect(dialog().textContent).not.toContain("Open note");
  expect(dialog().textContent).toContain("Notes is not installed or is turned off");
});

it("lists the to-dos without the Board", async () => {
  lab.actions = [{ id: DATED }];
  lines = lines.slice(0, 1);
  await start();
  await open();
  expect(titles()).toEqual(["Call the florist"]);
  expect(panel()?.textContent).toContain("Board is not installed or is turned off");
  await press("Find times");
  expect(times()).toEqual(["Wed 9:15 – 9:30 AM"]);
});

it("does not wait for a Notes that is slow or fails, says so, and takes an answer that comes late", async () => {
  let late: (v: unknown) => void = () => {};
  const usual = need(lab.call.getMockImplementation(), "the answers");
  lab.call.mockImplementation((action, input) => (action === DATED ? new Promise((r) => { late = r; }) : usual(action, input)));
  await start();
  const real = globalThis.setTimeout;
  const waits: (() => void)[] = [];
  const spy = vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number) => (ms === PATIENCE_MS ? waits.push(fn) : real(fn, ms))) as never);
  await open();
  expect(titles()).toEqual(["Write the launch note"]);
  expect(panel()?.textContent).not.toContain("did not answer");
  await act(async () => { for (const w of waits) w(); });
  spy.mockRestore();
  expect(panel()?.textContent).toContain("Notes did not answer, so its to-dos are not listed. Try again");
  expect(button("Find times")?.disabled).toBe(false);
  await act(async () => { late(await usual(DATED, {})); });
  await settle();
  expect(titles()).toContain("Call the florist");
  expect(panel()?.textContent).not.toContain("did not answer");
});

it("a block for a to-do made shared leaves its note and its words here", async () => {
  lab.mine.rows = [block("b1", ["Call the florist", "Pay the deposit"], on(8, 9))];
  await start();
  await openBlock("b1");
  await press("Everyone here");
  await press("Save");
  await settle();
  expect(JSON.stringify(lab.shared.get("b1")?.value)).not.toMatch(/florist|deposit|n1/);
});
