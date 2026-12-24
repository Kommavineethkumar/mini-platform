// @vitest-environment happy-dom
// "Review your week" (Labs) as a person meets it: which steps show, what is changed on the Board and taken back, what stays private.
import { act } from "preact/test-utils";
import { applyMotion } from "@mini/kit";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { body, button, cap, click, fake, local, LOCAL, mount, must, post, request, reset, root, saveLocal, send, settle, SHARED, state } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";
import { key } from "../src/service";

const THURSDAY = local(2026, 12, 24, 15), on = { labsWeekReview: true };
const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
type T = { id: string; title: string; due?: string | null; labels?: string[]; columnId: string };
const task = (id: string, title: string, columnId = "todo", rest: object = {}): T => ({ id, title, column: columnId, columnId, labels: [], updatedAt: local(2026, 12, 22), ...rest } as T);
const usual = must(cap.getMockImplementation(), "cap"), asked = must(request.getMockImplementation(), "request");
const BOARD = ["teamboard.tasks.list.v1", "teamboard.task.update.v1", "teamboard.task.create.v1", "teamboard.task.delete.v1"];
let provides: string[] = [], calls: { action: string; input: Record<string, unknown> }[] = [], refuse: (id: string) => string | null, events: unknown;
const tasks = () => state.tasks as T[];
const update = (id: string, patch: object) => { state.tasks = tasks().map(t => (t.id === id ? { ...t, ...patch } : t)); };
const heading = () => root.querySelector(".rev-title")?.textContent;
const moved = () => calls.filter(c => c.action === "teamboard.task.update.v1").map(c => [c.input.id, c.input.due]);
const next = () => click("Next");
const key_ = async (k: string, more: KeyboardEventInit = {}) => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await settle(); };
const write = async (label: string, text: string) => {
  const el = must(root.querySelector<HTMLInputElement>(`.review [aria-label="${label}"]`) ?? [...root.querySelectorAll(".review label")].find(l => l.textContent === label)?.parentElement?.querySelector<HTMLTextAreaElement>("textarea"), label);
  await act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
  await settle();
};
const fromMore = async () => {
  await click("More");
  const row = must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(m => m.textContent === "Review your week"), "menu row");
  await act(async () => { row.click(); });
  await settle();
};
const start = async () => { await click("Review your week"); await settle(); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: THURSDAY });
  provides = BOARD; calls = []; refuse = () => null; events = { events: [] };
  state.tasks = [];
  vi.spyOn(fake, "call").mockImplementation((async (action: string, input: Record<string, unknown>) => {
    calls.push({ action, input });
    if (action === "teamboard.task.update.v1") {
      const no = refuse(String(input.id));
      if (no) throw new Error(no);
      update(String(input.id), input);
      return { task: tasks().find(t => t.id === input.id) };
    }
    if (action === "schedule.events.list.v1") return events;
    if (action === "focus.digest.list.v1") return { digests: [{ id: "f", title: "Email", completedAt: new Date(local(2026, 12, 22)).toISOString(), focusedMin: 90 }] };
    if (action === "schedule.blocks.list.v1") return { blocks: [] };
    return { board: { columns }, tasks: structuredClone(state.tasks) };
  }) as never);
  cap.mockImplementation(async (name, op, a) => (name === "actions.invoke" && op === "list" ? { actions: provides.map(id => ({ id })) } : usual(name, op, a)));
});
const leaveApp = async () => { await act(async () => { window.dispatchEvent(new Event("pagehide")); }); await settle(); };
afterEach(async () => { await leaveApp(); await reset(); cap.mockImplementation(usual); request.mockImplementation(asked); applyMotion("system"); vi.restoreAllMocks(); vi.useRealTimers(); });

it("off: no button and nothing asked", async () => {
  await mount(App);
  expect(button("Review your week")).toBeUndefined();
  await click("More");
  expect(document.body.textContent).not.toContain("Review your week");
  expect(calls).toEqual([]);
});

it("stands by the tabs from Thursday noon only, and always under More", async () => {
  vi.setSystemTime(local(2026, 12, 23));
  await mount(App, on);
  expect(button("Review your week")).toBeUndefined();
  await fromMore();
  expect(root.querySelector(".review")).not.toBeNull();
});

it("without the Board, Schedule and Focus there are two steps and no error; what was typed is still there after Escape", async () => {
  provides = [];
  await mount(App, on);
  await start();
  expect(heading()).toBe("The week ahead");
  expect(root.querySelector(".rev-count")?.textContent).toContain("1 of 2");
  expect(document.activeElement).toBe(root.querySelector(".rev-title"));
  await write("Something that matters next week", "Rest");
  await act(async () => { root.querySelector('.review [aria-label="Something that matters next week"]')?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  await settle();
  await key_("Escape");
  expect(root.querySelector(".review")).toBeNull();
  expect(document.activeElement?.textContent).toBe("Continue your review");
  await click("Continue your review");
  expect(root.querySelector(".rev-picks")?.textContent).toContain("Rest");
  expect(root.querySelector('[role="alert"]')).toBeNull();
  expect(calls).toEqual([]);
});

it("dates change one after another, a refusal is said on its line, and Undo leaves alone what somebody else changed", async () => {
  state.tasks = [task("1", "One", "todo", { due: "2026-12-21" }), task("2", "Two", "todo", { due: "2026-12-22" }), task("3", "Three", "todo", { due: "2026-12-23" })];
  refuse = id => (id === "2" ? "You can only look at this board." : null);
  await mount(App, on);
  await start();
  expect(heading()).toBe("What slipped");
  await click("Next Monday for all");
  expect(moved()).toEqual([["1", "2026-12-28"], ["2", "2026-12-28"], ["3", "2026-12-28"]]);
  const line = (id: string) => must(root.querySelector(`[data-row="${id}"]`), id).textContent;
  expect(line("1")).toContain("Moved to Monday, Dec 28");
  expect(line("2")).toContain("Not changed. You can only look at this board.");
  update("3", { due: "2027-01-15" });
  await click("Undo: Three");
  expect(line("3")).toContain("It has changed since, so it stays as it is.");
  await click("Undo: One");
  expect(tasks().map(t => t.due)).toEqual(["2026-12-21", "2026-12-22", "2027-01-15"]);
  await click("Later: One");
  await click("Let it go: Two");
  expect(tasks()[0]?.due).toBe("2027-01-04");
  refuse = () => null;
  await click("Let it go: Two");
  expect(tasks()[1]?.due).toBeNull();
  expect(line("2")).toContain("No date now, and still on the board");
});

it("a Board that cannot be changed from here still shows what slipped, to open", async () => {
  provides = ["teamboard.tasks.list.v1"];
  state.tasks = [task("1", "One", "todo", { due: "2026-12-21" })];
  const openView = vi.fn();
  Object.assign(fake.ui, { openView });
  await mount(App, on);
  await start();
  expect(button("Let it go: One")).toBeUndefined();
  await click("Open One");
  expect(openView).toHaveBeenCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "1" } });
});

it("a solved blocker leaves the check-in, comes back with Undo, and is not asked about again", async () => {
  saveLocal([post("last", local(2026, 12, 22), body("", "", "- Keys\n- Printer"))]);
  await mount(App, on);
  await start();
  expect(heading()).toBe("What is in the way");
  await click("Mark solved: Keys");
  await click("Mark solved: Printer");
  await click("Undo: Printer");
  await next(); await next();
  const box = () => [...root.querySelectorAll<HTMLTextAreaElement>(".review textarea")].map(t => t.value);
  expect(box()[2]).toBe("- Printer");
  await key_("Escape");
  await click("Continue your review");
  await click("Back"); await click("Back");
  expect(root.querySelector(".review")?.textContent).not.toContain("Keys");
});

it("posts what the boxes say once, keeps the note back, and the three things stand and are ticked", async () => {
  state.tasks = [task("1", "Slides", "doing", { due: "2026-12-29" }), task("2", "Domain", "done")];
  await mount(App, on);
  await write_form("My own draft");
  await start();
  expect(heading()).toBe("What got done");
  await next();
  await click("Pick: Slides");
  await next();
  await write("Your note", "Fewer meetings");
  await key_("Enter", { ctrlKey: true });
  const kept = state.store.get(key(LOCAL, "updates")) as { body: string }[];
  expect(kept.map(u => u.body)).toEqual([body("- Domain", "- Slides", "")]);
  expect(root.querySelector(".review")).toBeNull();
  expect(root.textContent).toContain("Check-in posted.");
  expect(button("Review your week")).toBeUndefined();
  // The check-in that was being written is as it was.
  expect(root.querySelector<HTMLTextAreaElement>(".composer textarea")?.value).toBe("My own draft");
  expect(root.querySelector(".three")?.textContent).toBe("Next weekSlides");
  update("1", { columnId: "done", column: "done" });
  await send("visibility", true);
  expect(root.querySelector(".three-item")?.hasAttribute("data-done")).toBe(true);
  await fromMore();
  expect(heading()).toBe("What got done");
});
const write_form = async (text: string) => { const el = must(root.querySelector<HTMLTextAreaElement>(".composer textarea"), "box"); await act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); }); };

it("in a team project: kept under who they are, their own events only, and it says who will read the post", async () => {
  state.context = SHARED;
  provides = [...BOARD, "schedule.events.list.v1", "focus.digest.list.v1", "schedule.blocks.list.v1"];
  request.mockImplementation(async (account, method, path, data) => {
    if (method === "GET" && path.includes("/board")) return { board: { columns, project: { name: "Launch" } }, tasks: [task("1", "Late", "todo", { due: "2026-12-21" })] };
    return asked(account, method, path, data);
  });
  events = { events: [{ title: "Somebody’s meeting", start: "2026-12-22T10:00", end: "2026-12-22T11:00" }] }; // without `own` it could be anyone's
  await mount(App, on);
  await start();
  expect(root.querySelector(".rev-figures")?.textContent).toBe("1 h 30 min focused");
  expect(calls.filter(c => c.action === "schedule.events.list.v1").map(c => c.input.person)).toEqual(["me1", "me1"]);
  await next();
  expect(root.querySelector(".review")?.textContent).toContain("Dates change on the “Launch” board, where everyone can see them.");
  await next(); await next();
  expect(root.querySelector(".review")?.textContent).toContain("Everyone in this project can read it once you post it.");
  await write("Your note", "Private words");
  await click("Post check-in");
  const sent = request.mock.calls.filter(c => c[1] === "POST" && String(c[2]).endsWith("/updates"));
  expect(sent).toHaveLength(1);
  expect(JSON.stringify(request.mock.calls)).not.toContain("Private words");
  await leaveApp();
  expect(JSON.stringify(state.store.get(key(SHARED, "review:me1")))).toContain("Private words");
});

it("moves nothing between steps with Reduce Motion", async () => {
  provides = [];
  const animate = vi.fn(() => ({ cancel() {}, finished: Promise.resolve() }));
  Object.assign(HTMLElement.prototype, { animate });
  try {
    applyMotion("reduced");
    await mount(App, on);
    await start();
    animate.mockClear();
    await next();
    expect(heading()).toBe("Say it");
    expect(animate).not.toHaveBeenCalled();
  } finally { Reflect.deleteProperty(HTMLElement.prototype, "animate"); }
});
