// @vitest-environment happy-dom
// The panel "What came of this board" (OutcomesPanel.tsx) and sharing it (ShareOutcomes.tsx).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({ openView: vi.fn(), cap: vi.fn(), call: vi.fn() }));
vi.mock("@mini/sdk", async (actual) => ({
  ...await actual<typeof import("@mini/sdk")>(),
  mini: { get context() { return { workspace: "ws_1", account: "acc_1", org: "org_1" }; }, visible: true, onActive: () => () => {}, ui: { openView: mocks.openView }, cap: mocks.cap, call: mocks.call },
}));
import { WATCH_MS } from "../src/boardTasks";
import type { ShapeId } from "../src/model";
import { OutcomesPanel, type OutcomesProps } from "../src/OutcomesPanel";
import type { MadeTask, Question } from "../src/outcomes";

const made: MadeTask[] = [
  { task: "t1", title: "Write", from: { is: "shape", shape: "s:1" as ShapeId } }, { task: "t2", title: "Check", from: { is: "shape", shape: null } },
  { task: "t3", title: "Tell sales", from: { is: "workshop", name: "Pick one", was: "Ben" } }, { task: "t4", title: "Old", from: { is: "shape", shape: "s:4" as ShapeId } },
];
const questions: Question[] = [{ thread: "t:aaaaaaaaaaaaaaa1", text: "Is 12 right?", to: { id: "u_b", name: "Ben" }, by: { id: "u_a", name: "Asha" }, at: Date.now(), state: "waiting", orphan: false }];
let el: HTMLElement, answer: () => unknown, props: OutcomesProps, column: string;
const send = vi.fn<(text: string, id: string) => Promise<"confirmed" | "read_only" | undefined>>();
beforeEach(() => {
  column = "doing";
  answer = () => ({ board: { columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }] }, tasks: [
    { id: "t1", title: "Write the post", columnId: column, assignee: "Ben" }, { id: "t2", title: "Check", columnId: "done", assignee: "Asha" }, { id: "t3", title: "Tell sales", columnId: "todo", assignee: "Ben" }] });
  mocks.openView.mockReset();
  mocks.cap.mockReset().mockResolvedValue({ actions: [{ id: "teamboard.tasks.list.v1" }] });
  mocks.call.mockReset().mockImplementation(async () => answer());
  send.mockReset().mockResolvedValue("confirmed");
  props = { board: "Launch", made, questions, place: { account: "acc_1", org: "org_1", workspace: "ws_1" }, reading: false, problem: null, me: "u_a", readOnly: false,
    share: { kind: "project", name: "Launch", online: true, send }, draft: { text: null, sent: null }, where: "Launch", leads: [], makeOne: null, deciding: null, frames: [], give: null, ask: null, say: vi.fn(), goTo: vi.fn(), openThread: vi.fn(), openWorkshop: vi.fn(), openChat: vi.fn(), onClose: vi.fn() };
  el = document.createElement("div");
  document.body.append(el);
});
afterEach(() => { vi.useRealTimers(); render(null, el); el.remove(); document.querySelectorAll("[role=dialog]").forEach((d) => { d.remove(); }); });
const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const open = async (o: Partial<OutcomesProps> = {}) => { Object.assign(props, o); await act(async () => { render(<OutcomesPanel {...props} />, el); }); await tick(); };
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === name || b.textContent === name || b.querySelector(".oc-title")?.textContent === name);
const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`no ${name}`); await act(async () => { b.click(); }); await tick(); };
const field = () => document.querySelector<HTMLTextAreaElement>(".oc-share textarea") as HTMLTextAreaElement;
const type = async (text: string) => { await act(async () => { field().value = text; field().dispatchEvent(new Event("input", { bubbles: true })); }); };

it("counts, and each row goes to its place: the sticky, the workshop, the comment; Open goes to the task", async () => {
  await open();
  expect(el.querySelector(".oc-count")?.textContent).toBe("1 of 3 tasks done. 1 question waits for Ben.");
  await press("Write the post"); expect(props.goTo).toHaveBeenCalledWith("s:1");
  await press("Tell sales"); expect(props.openWorkshop).toHaveBeenCalled();
  await press("Is 12 right?"); expect(props.openThread).toHaveBeenCalledWith("t:aaaaaaaaaaaaaaa1");
  await press("Open “Write the post” on the Board");
  expect(mocks.openView).toHaveBeenCalledWith(expect.objectContaining({ params: { task: "t1" } }));
});

it("still lists a task whose sticky is gone, with nothing to go to, and one that was deleted, with nothing to open", async () => {
  await open();
  expect(button("Check")).toBeUndefined();
  expect(el.textContent).toContain("What it was made from is no longer on the board");
  expect(button("Open “Check” on the Board")).toBeDefined();
  expect(el.textContent).toContain("No longer on this Board");
  expect(button("Open “Old” on the Board")).toBeUndefined();
});

it("lets a viewer read, go and copy, and offers no sharing", async () => {
  const write = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: write } });
  await open({ share: null, readOnly: true });
  expect([...el.querySelectorAll("button")].some((b) => b.textContent?.startsWith("Share"))).toBe(false);
  await press("Copy as text");
  expect(write.mock.calls[0]?.[0]).toContain("- Write the post. Ben, Doing.");
  expect(button("Copied")).toBeDefined();
  vi.unstubAllGlobals();
});

it("says when the Board could not be read, never that nothing is done, and tries again when asked", async () => {
  const ok = answer;
  answer = () => { throw new Error("no"); };
  await open();
  expect(el.querySelector(".oc-count")?.textContent).toBe("4 tasks made here. 1 question waits for Ben.");
  answer = ok;
  await press("Try again");
  expect(el.querySelector(".oc-count")?.textContent).toBe("1 of 3 tasks done. 1 question waits for Ben.");
});

it("waits for the Board before it counts, and says when there is nothing yet", async () => {
  let go = (_: unknown) => {};
  mocks.call.mockImplementation(() => new Promise((r) => { go = r; }));
  await open();
  expect(el.querySelector(".oc-count")).toBeNull();
  expect(el.textContent).toContain("Reading the tasks and questions");
  await act(async () => { go(answer()); }); await tick();
  expect(el.querySelector(".oc-count")).not.toBeNull();
  await open({ made: [], questions: [] });
  expect(el.textContent).toContain("Nothing yet");
  expect(button("Copy as text")).toBeUndefined();
});

it("looks again while it is open, so a task a teammate finishes shows as done", async () => {
  vi.useFakeTimers();
  Object.assign(props, {});
  await act(async () => { render(<OutcomesPanel {...props} />, el); await vi.advanceTimersByTimeAsync(50); });
  column = "done";
  await act(async () => { await vi.advanceTimersByTimeAsync(WATCH_MS + 50); });
  expect(el.querySelector(".oc-count")?.textContent).toContain("2 of 3 tasks done.");
});

it("shares the words as the person left them, once for two presses, and says where they are", async () => {
  await open();
  await press("Share with the project…");
  expect(field().value).toContain("What came of the canvas Launch\n1 of 3 tasks done.");
  await type("Our news @{user:u_b}");
  let done = (_: "confirmed") => {};
  send.mockImplementation(() => new Promise((r) => { done = r; }));
  await act(async () => { button("Share")?.click(); button("Share")?.click(); });
  await tick();
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0]?.[0]).toBe("Our news {user:u_b}");
  expect(el.textContent).not.toContain("Shared in");
  await act(async () => { done("confirmed"); }); await tick();
  expect(el.textContent).toContain("Shared in this canvas’s chat.");
  await press("Open the chat"); expect(props.openChat).toHaveBeenCalled();
});

it("keeps the words when a send is not confirmed, never says it was shared, and sends the same words under the same id", async () => {
  send.mockResolvedValueOnce(undefined);
  await open();
  await press("Share with the project…");
  await type("Our news");
  await press("Share");
  expect(field().value).toBe("Our news");
  expect(document.body.textContent).toContain("could not confirm that this was shared");
  expect(el.textContent).not.toContain("Shared in");
  // Closed and opened again, the words are still there.
  await press("Cancel"); await press("Share with the project…");
  expect(field().value).toBe("Our news");
  send.mockResolvedValueOnce("read_only");
  await press("Share");
  expect(document.body.textContent).toContain("nothing was shared");
  await press("Share");
  expect(send).toHaveBeenCalledTimes(3);
  expect(new Set(send.mock.calls.map((c) => c[1])).size).toBe(1);
});

it("says so on the list when a send that is still on its way is not confirmed after the dialog was closed", async () => {
  let done = (_: undefined) => {};
  send.mockImplementation(() => new Promise((r) => { done = r; }));
  await open();
  await press("Share with the project…");
  await press("Share");
  await press("Close");
  await act(async () => { done(undefined); }); await tick();
  expect(el.textContent).toContain("could not confirm that the list was shared");
  expect(el.textContent).not.toContain("Shared in");
});

it("shows the first of a long list, and the rest in place with the keyboard on them", async () => {
  await open({ made: [], questions: Array.from({ length: 12 }, (_, i): Question => ({ ...questions[0] as Question, thread: `t:aaaaaaaaaaaaaa${10 + i}`, text: `Question ${i + 1}` })) });
  expect(el.querySelectorAll(".oc-row")).toHaveLength(8);
  await press("Show all 12");
  expect(el.querySelectorAll(".oc-row")).toHaveLength(12);
  expect(document.activeElement?.querySelector(".oc-title")?.textContent).toBe("Question 9");
});

it("does not share offline, or more than a message holds", async () => {
  await open({ share: { kind: "project", name: "Launch", online: false, send } });
  await press("Share with the project…");
  expect(button("Share")?.disabled).toBe(true);
  expect(document.body.textContent).toContain("You are offline.");
  await open({ share: { kind: "project", name: "Launch", online: true, send } });
  expect(button("Share")?.disabled).toBe(false);
  await type("x".repeat(20_000));
  expect(button("Share")?.disabled).toBe(true);
});

// ------------------------------------------------------------------ tying up the loose ends

const nobody = () => ({ board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [{ id: "t1", title: "Write", columnId: "todo", ...(holder ? { assignee: holder } : {}) }] });
let holder: string | null = null;
const one = made.slice(0, 1), old = Date.now() - 9 * 86_400_000;
const people = async () => [{ id: "u_a", name: "Asha" }, { id: "u_b", name: "Ben" }];
const choose = async (id: string) => { const s = document.querySelector<HTMLSelectElement>("[role=dialog] select"); await act(async () => { if (s) { s.value = id; s.dispatchEvent(new Event("change", { bubbles: true })); } }); await tick(); };
const asks = (o: Partial<NonNullable<OutcomesProps["ask"]>> = {}): NonNullable<OutcomesProps["ask"]> => ({ answer: vi.fn(), can: true, again: vi.fn(async () => "told" as const), untold: () => false, tell: vi.fn(async () => {}), ...o });

it("gives a task nobody has to the person who was picked, once for two presses, and names who is told before the press", async () => {
  holder = null; answer = nobody;
  let go = (_: { is: "given" }) => {};
  const give = vi.fn(() => new Promise<{ is: "given" }>((r) => { go = r; }));
  await open({ made: one, questions: [], give: { where: "Launch", people, give } });
  // One action in the row; opening it on the Board waits in the row's menu.
  expect([...el.querySelectorAll(".oc-row > button:not(.oc-go)")].map((b) => b.getAttribute("aria-label"))).toEqual(["Give “Write” to someone", "More for “Write”"]);
  await press("Give “Write” to someone");
  expect(button("Give it")?.disabled).toBe(true);
  await choose("u_b");
  expect(document.body.textContent).toContain("Ben will be told it is theirs.");
  expect(give).not.toHaveBeenCalled();
  await act(async () => { button("Give it to Ben")?.click(); button("Give it to Ben")?.click(); });
  expect(give).toHaveBeenCalledTimes(1);
  holder = "Ben";
  await act(async () => { go({ is: "given" }); }); await tick();
  expect(document.querySelector("[role=dialog]")).toBeNull();
  expect(props.say).toHaveBeenCalledWith("Ben has the task now and will be told.", true);
  expect(button("Give “Write” to someone")).toBeUndefined();
  expect(button("Open “Write” on the Board")).toBeDefined();
  expect(document.activeElement?.textContent).toContain("Write");
});

it("leaves a task with whoever took it meanwhile, and says who that is", async () => {
  holder = null; answer = nobody;
  const give = vi.fn(async () => { holder = "Cleo"; return { is: "taken" as const, by: "Cleo" }; });
  await open({ made: one, questions: [], give: { where: "Launch", people, give } });
  await press("Give “Write” to someone"); await choose("u_b"); await press("Give it to Ben");
  expect(document.querySelector("[role=dialog]")?.textContent).toContain("Cleo has this task now, so nothing was changed.");
  expect(button("Give it to Ben")).toBeUndefined();
  expect(props.say).not.toHaveBeenCalled();
});

it("asks again after a working day, says so once it went, and offers it no sooner and to no viewer", async () => {
  const q = (at: number) => [{ ...questions[0] as Question, at }], ask = asks();
  await open({ made: [], questions: q(Date.now()), ask });
  expect(button("Ask Ben again: “Is 12 right?”")).toBeUndefined();
  await open({ questions: q(old) });
  const b = button("Ask Ben again: “Is 12 right?”");
  await act(async () => { b?.click(); b?.click(); }); await tick();
  expect(ask.again).toHaveBeenCalledTimes(1);
  expect(props.say).toHaveBeenCalledWith("Ben was asked again.", true);
  await open({ ask: null, readOnly: true });
  expect(button("Ask Ben again: “Is 12 right?”")).toBeUndefined();
});

it("never says somebody was asked who was not: the notice did not go, or it was answered meanwhile", async () => {
  let untold = false;
  const ask = asks({ again: vi.fn(async () => { untold = true; return "not" as const; }), untold: () => untold });
  await open({ made: [], questions: [{ ...questions[0] as Question, at: old }], ask });
  await press("Ask Ben again: “Is 12 right?”");
  expect(props.say).not.toHaveBeenCalled();
  expect(el.textContent).toContain("The notice to Ben did not go.");
  await press("Tell Ben");
  expect(ask.tell).toHaveBeenCalledWith("t:aaaaaaaaaaaaaaa1");
  untold = false;
  await open({ ask: asks({ again: async () => "changed" }) });
  await press("Ask Ben again: “Is 12 right?”");
  expect(el.textContent).toContain("so Ben was not told now.");
  expect(props.say).not.toHaveBeenCalled();
});

it("takes the reader straight to answering what waits for them", async () => {
  const ask = asks();
  await open({ made: [], me: "u_b", questions: [{ ...questions[0] as Question, at: old }], ask });
  expect(el.textContent).toContain("Asked by Asha,");
  await press("Answer “Is 12 right?”");
  expect(ask.answer).toHaveBeenCalledWith("t:aaaaaaaaaaaaaaa1");
});

const lead = (n: number) => ({ key: `s:${n}` as ShapeId, title: `Idea ${n}`, votes: 9 - n, workshop: null, input: { title: `Idea ${n}` } });
it("makes tasks of the ticked ones with one press, and keeps the tick of one that was refused", async () => {
  const makeOne = vi.fn(async (key: string) => (key === "s:2" ? { is: "refused" as const, why: "The Board is full." } : { is: "made" as const, task: "t", found: false }));
  await open({ made: [], questions: [], leads: [lead(1), lead(2), lead(3)], makeOne });
  expect([...el.querySelectorAll("button")].some((b) => b.textContent?.startsWith("Make "))).toBe(false);
  const boxes = () => [...el.querySelectorAll<HTMLInputElement>("input[type=checkbox]")];
  await act(async () => { boxes()[0]?.click(); }); await act(async () => { boxes()[1]?.click(); }); await tick();
  await act(async () => { button("Make 2 tasks")?.click(); button("Make 2 tasks")?.click(); }); await tick();
  expect(makeOne.mock.calls.map((c) => c[0])).toEqual(["s:1", "s:2"]);
  expect(props.say).toHaveBeenCalledWith("1 task added to the Board. Nobody has it yet.", true);
  expect(el.textContent).toContain("“Idea 2”: The Board is full.");
  expect(boxes().map((b) => b.checked)).toEqual([false, true, false]);
});

it("shows a viewer what came to nothing, what is still to decide and where the frames stand, with nothing to press but the way there", async () => {
  const f = (name: string, state: "agreed" | "ready") => ({ frame: name as ShapeId, name, state, changed: false, who: "Asha", at: 1 });
  await open({ made: [], questions: [], readOnly: true, leads: [lead(1)], frames: [f("Pricing", "agreed"), f("Dates", "ready")], deciding: { id: "w", title: "Pick one", facilitator: { id: "u_b", name: "Ben" } } as OutcomesProps["deciding"] });
  expect(el.querySelector(".oc-count")?.textContent).toBe("1 of 2 frames agreed.");
  expect(el.querySelector("input")).toBeNull();
  expect(el.textContent).toContain("The vote is closed. Ben chooses what comes of it.");
  expect(el.textContent).toContain("Frames, 1 of 2 agreed");
  await press("Idea 1"); expect(props.goTo).toHaveBeenCalledWith("s:1");
  await press("Dates"); expect(props.goTo).toHaveBeenCalledWith("Dates");
  await press("Pick one"); expect(props.openWorkshop).toHaveBeenCalled();
});

it("says plainly that everything is done, but not when the comments could not be opened", async () => {
  answer = () => ({ board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [{ id: "t1", title: "Write", columnId: "done" }] });
  await open({ made: one, questions: [] });
  expect(el.querySelector(".oc-count")?.textContent).toBe("Everything that came of this board is done.");
  await open({ problem: { text: "The comments could not be opened, so questions are not listed." } });
  expect(el.querySelector(".oc-count")?.textContent).toBe("The one task is done.");
});

it("keeps the list up while a task made just now is looked up", async () => {
  await open({ questions: [] });
  let go = (_: unknown) => {};
  mocks.call.mockImplementation(() => new Promise((r) => { go = r; }));
  await open({ made: [...made, { task: "t5", title: "New one", from: { is: "shape", shape: "s:5" as ShapeId } }] });
  expect(el.textContent).toContain("Write the post");
  expect(el.textContent).not.toContain("Reading the tasks");
  await act(async () => { go({ ...answer() as object, tasks: [{ id: "t5", title: "New one", columnId: "todo" }] }); }); await tick();
  expect(el.textContent).toContain("New one");
});
