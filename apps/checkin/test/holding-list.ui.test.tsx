// @vitest-environment happy-dom
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { button, cap, click, fake, LOCAL, mount, must, request, reset, root, send, SHARED, state } from "./labsHarness";
import { key } from "../src/service";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";

const ON = { labsWhatHolds: true }, BOARD = { columns: [{ id: "todo" }, { id: "done" }] };
const TASKS = [
  { id: "t1", title: "Fix sign-in", columnId: "todo", milestoneId: "m1", blocked: true, blockedBy: [{ id: "x", title: "Get keys" }], assignee: "user:u1", assigneeLabel: "Ana" },
  { id: "t2", title: "Write notes", columnId: "todo", milestoneId: "m1", due: "2026-12-21" },
  { id: "t3", title: "Tidy up", columnId: "todo", milestoneId: "m1" },
  { id: "t4", title: "Other milestone", columnId: "todo", milestoneId: "m2", blocked: true },
];
let portal: { tasks: unknown; milestones: unknown };
const openView = vi.fn(), clipboard = vi.fn<(text: string) => Promise<void>>();
const usual = must(request.getMockImplementation(), "portal"), usualCap = must(cap.getMockImplementation(), "storage"), usualOpen = fake.ui.openView;
const card = () => root.querySelector('[aria-labelledby="holding-title"]');
const titles = () => [...must(card(), "card").querySelectorAll("li > * > span:first-child")].map(e => e.textContent);
const row = (text: string) => must([...root.querySelectorAll<HTMLButtonElement>("button.standing-row")].find(b => b.textContent?.includes(text)), text);
const gates = async (settings: Record<string, unknown> = ON) => {
  await mount(App, settings);
  const tab = must([...root.querySelectorAll<HTMLElement>(".viewbar button, .viewbar [role=radio]")].find(b => b.textContent?.trim() === "Release gates"), "Release gates");
  await act(async () => { tab.click(); });
  await send("nothing", null);
};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 24, 12) });
  state.context = SHARED;
  portal = { tasks: TASKS, milestones: [{ id: "m1", title: "Launch" }, { id: "m2", title: "Later" }] };
  state.store.set(key(SHARED, "signoffs:m1"), [{ id: "s1", title: "QA pass", reviewedAt: null }, { id: "s2", title: "Legal", reviewedAt: 5, reviewer: "Ben" }]);
  request.mockImplementation(async (account, method, path, body) => {
    const answer = path.endsWith("/board") ? portal.tasks : path.endsWith("/milestones") ? portal.milestones : undefined;
    if (answer instanceof Error) throw answer;
    return path.endsWith("/board") ? { board: BOARD, tasks: answer } : path.endsWith("/milestones") ? { milestones: answer } : usual(account, method, path, body);
  });
  fake.ui.openView = openView.mockReset();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: clipboard.mockReset().mockResolvedValue(undefined) } });
});
afterEach(async () => { await reset(); request.mockImplementation(usual); cap.mockImplementation(usualCap); fake.ui.openView = usualOpen; vi.useRealTimers(); });

it("off: no trace of it, and on it asks for nothing more", async () => {
  await gates({});
  expect(root.textContent).toContain("Not ready");
  expect(card()).toBeNull();
  expect(root.querySelector(".lab-card, .holding-sign")).toBeNull();
  const asked = [request.mock.calls.length, cap.mock.calls.length];
  await send("settings", ON);
  expect(card()).not.toBeNull();
  expect([request.mock.calls.length, cap.mock.calls.length]).toEqual(asked);
});

it("lists what stands in the way of the chosen milestone, under the counts, with the rest folded", async () => {
  await gates();
  const c = must(card(), "card");
  expect(c.textContent).toContain("Four things stand in the way: 1 blocked task, 1 overdue task, 1 unfinished task and 1 open sign-off.");
  expect(titles()).toEqual(["Fix sign-in", "Write notes", "QA pass"]);
  expect(row("Fix sign-in").textContent).toBe("Fix sign-inBlocked, waiting on “Get keys” · Ana");
  expect(row("Write notes").textContent).toContain("3 days late");
  expect(c.textContent).not.toContain("more than one reason");
  expect(must(root.querySelector(".checks"), "counts").compareDocumentPosition(c)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(button("Show 1 unfinished task")?.getAttribute("aria-expanded")).toBe("false");
  await click("Show 1 unfinished task");
  expect(titles()).toEqual(["Fix sign-in", "Write notes", "QA pass", "Tidy up"]);
  await click("Hide 1 unfinished task");
  expect(titles()).toHaveLength(3);
});

it("opens a task on the Board from a real button, and a sign-off is not one", async () => {
  await gates();
  await act(() => row("Fix sign-in").click());
  expect(openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.teamboard", view: "main", params: { task: "t1" } });
  expect(root.querySelector(".holding-sign")?.closest("button")).toBeNull();
  openView.mockImplementationOnce(() => { throw new Error("Not here"); });
  await act(() => row("Write notes").click());
  expect(root.textContent).toContain("Could not open the Board: Not here");
  expect(manifest.capabilities.find(c => c.id === "shell.views")?.reason).toContain("Board");
});

it("copies the whole list, folded parts too, and says so when it cannot", async () => {
  await gates();
  await click("Copy list");
  expect(clipboard.mock.calls[0]?.[0]).toContain("What is holding Launch\nFour things stand in the way");
  expect(clipboard.mock.calls[0]?.[0]).toContain("- Tidy up (Not finished)");
  expect(root.textContent).toContain("List copied.");
  clipboard.mockRejectedValueOnce(new Error("denied"));
  await click("Copy list");
  expect(root.textContent).toContain("Could not copy the list.");
});

it("shows five and the rest on asking", async () => {
  portal.tasks = Array.from({ length: 7 }, (_, i) => ({ id: `b${i}`, title: `Stuck ${i}`, columnId: "todo", milestoneId: "m1", blocked: true, due: i ? null : "2026-12-01" }));
  await gates();
  expect(titles()).toHaveLength(5);
  expect(card()?.textContent).toContain("A task with more than one reason is listed once");
  await click("Show 3 more");
  expect(titles()).toHaveLength(8);
  await click("Show fewer");
  expect(titles()).toHaveLength(5);
});

it("follows a sign-off that is reviewed, down to a calm line when nothing is left", async () => {
  portal.tasks = [{ id: "d", title: "Shipped", columnId: "done", milestoneId: "m1" }];
  await gates();
  expect(card()?.textContent).toContain("One thing stands in the way: 1 open sign-off.");
  const box = must(root.querySelector<HTMLElement>('.signoff input, .signoff [role="checkbox"]'), "sign-off box");
  await act(async () => { box.click(); });
  await send("nothing", null);
  expect(root.textContent).toContain("Ready for release");
  expect(card()?.textContent).toBe("What is holding the releaseNothing stands in the way of this release.");
  expect(button("Copy list")).toBeUndefined();
});

it("shows no list while the board or the sign-offs are unread, and none when either fails", async () => {
  let answer = (_: unknown) => {};
  cap.mockImplementation(async (name, op, a) => (op === "get" && a.key.includes("signoffs:") ? new Promise(done => { answer = done; }) : usualCap(name, op, a)));
  await gates();
  expect(card()?.textContent).toBe("What is holding the releaseChecking the tasks and sign-offs…");
  answer({ value: [] });
  await send("nothing", null);
  expect(titles()).toEqual(["Fix sign-in", "Write notes"]);
  // The board is read again and fails: the last tasks are no longer sure, so the list goes.
  portal.tasks = new Error("Board is away");
  await send("portal.invalidate", null);
  expect(root.textContent).toContain("Board is away");
  expect(card()).toBeNull();
  portal.tasks = TASKS;
  await click("Retry release gates");
  expect(titles()).toHaveLength(2);
  await reset();
  state.context = SHARED;
  cap.mockImplementation(async (name, op, a) => { if (op === "get" && a.key.includes("signoffs:")) throw new Error("Storage is away"); return usualCap(name, op, a); });
  await gates();
  expect(root.textContent).toContain("Storage is away");
  expect(card()).toBeNull();
});

it("goes when turned off mid-use and comes back folded", async () => {
  await gates();
  await click("Show 1 unfinished task");
  await send("settings", {});
  expect(card()).toBeNull();
  expect(root.querySelector(".standing-row, .holding-sign")).toBeNull();
  await send("settings", ON);
  expect(titles()).toHaveLength(3);
});

it("leaves nothing of one workspace in the next, and works on a personal board", async () => {
  state.store.set(key(LOCAL, "milestones"), [{ id: "l1", title: "Mine" }]);
  state.tasks = [{ id: "p1", title: "Pack", column: "To do", columnId: "todo", assignee: "You", due: null, labels: ["blocked"] }];
  await gates();
  state.context = LOCAL;
  await send("context", LOCAL);
  await send("nothing", null);
  expect(card()?.textContent).toContain("One thing stands in the way: 1 blocked task.");
  expect(row("Pack").textContent).toBe("PackBlocked · You");
  expect(root.textContent).not.toContain("Fix sign-in");
  state.tasks = [];
  await send("portal.invalidate", null);
  expect(card()?.textContent).toContain("This milestone has no tasks yet, so there is nothing to go by.");
});
