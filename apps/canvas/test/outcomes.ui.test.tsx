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
const questions: Question[] = [{ thread: "t:aaaaaaaaaaaaaaa1", text: "Is 12 right?", to: { id: "u_b", name: "Ben" }, state: "waiting", orphan: false }];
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
    share: { kind: "project", name: "Launch", online: true, send }, draft: { text: null, sent: null }, goTo: vi.fn(), openThread: vi.fn(), openWorkshop: vi.fn(), openChat: vi.fn(), onClose: vi.fn() };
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
