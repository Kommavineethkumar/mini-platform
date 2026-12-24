// @vitest-environment happy-dom
// Time planned for a task on Board, in the whole app: the form Board opens, the line in the event's dialog and the press that
// opens the task, and a shared schedule that never holds or shows any of it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, click, lab, me, need, press, root, row, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

// Wednesday 7 February 2024.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const NOW = on(7, 9, 5);
const about = { app: "dev.mini.teamboard", task: "t1", title: "Write the launch post" };
const line = () => document.querySelector<HTMLElement>(".about-line");
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
};
const openWith = (params: unknown) => act(async () => { need(lab.onParams, "params listener")(params); await new Promise((r) => setTimeout(r, 0)); });
const body = (title: string) => root.querySelector<HTMLButtonElement>(`.ev-body[aria-label^="${title}"]`);

beforeEach(() => setUp(NOW));
afterEach(tearDown);

it("opens the form for the task and saves it as an Only me event that says what it is for", async () => {
  await start();
  await openWith({ planFor: { ...about, minutes: 60, start: "2024-02-08T14:00" }, at: NOW });
  expect(line()?.textContent).toBe("For a task on Board: Write the launch post");
  expect(lab.mine.update).not.toHaveBeenCalled();
  await press("Create event");
  expect(lab.shared.update).not.toHaveBeenCalled();
  expect(lab.mine.update).toHaveBeenCalledExactlyOnceWith(expect.any(String), {
    title: "Write the launch post", kind: "build", start: on(8, 14), end: on(8, 15), host: me, attendees: [], about,
  }, { ifSeq: 0 });
});

it("never puts it on the shared schedule, even when the person shares the event itself", async () => {
  await start();
  await openWith({ planFor: { ...about, minutes: 60 }, at: NOW });
  await press("Everyone here");
  await press("Create event");
  expect(lab.mine.update).not.toHaveBeenCalled();
  expect(lab.shared.update).toHaveBeenCalledTimes(1);
  expect(lab.shared.update.mock.calls[0]?.[1]).toMatchObject({ title: "Write the launch post" });
  expect(lab.shared.update.mock.calls[0]?.[1]).not.toHaveProperty("about");
});

it("keeps it through an edit, and a press opens the task on Board", async () => {
  lab.mine.rows = [row("p1", { title: "Write the launch post", kind: "build", start: on(8, 14), end: on(8, 15), about })];
  await start();
  await click(body("Write the launch post"), "the event");
  await click(line()?.querySelector("button"), "the task");
  expect(lab.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.teamboard", view: "main", params: { task: "t1" } });
  await type("Title", "Launch post, draft");
  await press("Save");
  expect(lab.mine.update).toHaveBeenCalledExactlyOnceWith("p1", expect.objectContaining({ title: "Launch post, draft", about }), { ifSeq: 1 });
});

it("opens the task on the board of its own project when another one is open, and an older block as before", async () => {
  const own = (id: string, title: string, more: object) => row(id, { title, kind: "build", start: on(8, 14), end: on(8, 15), about: { ...about, title, ...more } });
  lab.mine.rows = [own("p1", "In the other project", { project: "prj_2" }), own("p2", "On the workspace board", { project: "" }), own("p3", "Odd one", { project: "a b/c" })];
  await start();
  const opened = async (title: string) => { lab.openView.mockClear(); await click(body(title), "the event"); await click(line()?.querySelector("button"), "the task"); await press("Cancel"); return lab.openView.mock.calls[0]?.[0]; };
  const plain = { app: "dev.mini.teamboard", view: "main", params: { task: "t1" } };
  expect(await opened("In the other project")).toEqual({ ...plain, context: { account: "fixture", workspace: "team:first", project: "prj_2" } });
  expect(await opened("On the workspace board")).toEqual(plain); // the workspace's own board is the one open here
  expect(await opened("Odd one")).toEqual(plain);
});

it("says an event is for words in Reader, and a press opens Reader at them", async () => {
  const words = { app: "dev.mini.reader", task: "pass:p0123456789", title: "Send the report" };
  lab.mine.rows = [row("p1", { title: "Send the report", kind: "build", start: on(8, 14), end: on(8, 15), about: words })];
  await start();
  await click(body("Send the report"), "the event");
  expect(line()?.textContent).toBe("For words in Reader: Send the report");
  await click(line()?.querySelector("button"), "the words");
  expect(lab.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.reader", view: "main", params: { task: "pass:p0123456789" } });
});

it("leads back to a shape on a Canvas board, with what Canvas handed over and nothing else", async () => {
  const shape = { app: "dev.mini.canvas", task: "go=ab12:3&ws=acc/ws1", title: "Launch ideas" };
  lab.mine.rows = [row("p2", { title: "Launch ideas", kind: "build", start: on(8, 14), end: on(8, 15), about: shape })];
  await start();
  await click(body("Launch ideas"), "the event");
  expect(line()?.textContent).toBe("For a note on Canvas: Launch ideas");
  await click(line()?.querySelector("button"), "the note");
  expect(lab.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.canvas", view: "main", params: { task: "go=ab12:3&ws=acc/ws1" } });
});

it("shows nothing for an event of the shared schedule that claims to be for a task", async () => {
  lab.shared.rows = [row("s1", { title: "Planning", host: asha, start: on(8, 10), end: on(8, 11), about })];
  await start();
  await click(body("Planning"), "the event");
  expect(document.querySelector(".mini-dialog")).not.toBeNull();
  expect(line()).toBeNull();
});

it("goes to the day it is opened on", async () => {
  await start();
  await openWith({ day: "2024-02-21", at: NOW });
  expect(root.querySelector("h1.range")?.textContent).toMatch(/Feb 1[89]\s–\s2[45]/);
});

it("notes who the person is on the shared schedule once, for the times it offers to other apps", async () => {
  await start();
  await vi.waitFor(() => expect(lab.kv.get("schedule.person.v1/team")).toEqual({ id: "u1", name: "Rico" }));
  expect(lab.cap.mock.calls.filter(([, op, a]) => op === "set" && a.key.startsWith("schedule.person"))).toHaveLength(1);
});

it("offers Start focus on the card while the time is on, and hands Focus the task with the minutes left; the dialog has its own way", async () => {
  lab.actions = [{ id: "focus.task.time.v1" }];
  lab.mine.rows = [row("p1", { title: "Launch post, second half", kind: "build", start: on(7, 9), end: on(7, 10), about }), row("p2", { title: "Later", start: on(7, 14), end: on(7, 15), about: { ...about, task: "t2" } })];
  await start();
  const card = () => need(root.querySelector<HTMLElement>(".next"), "Up next");
  await vi.waitFor(() => expect(button("Start focus", card())).toBeTruthy());
  const sent = { app: "dev.mini.focus", view: "main", params: { task: { id: "t1", title: "Write the launch post", place: { account: "fixture", workspace: "team:first" } }, minutes: 55, at: expect.any(Number) } };
  await press("Start focus", card());
  expect(lab.openView).toHaveBeenCalledExactlyOnceWith(sent);
  await click(body("Launch post, second half"), "the event");
  expect(lab.mine.update).not.toHaveBeenCalled();
  await press("Cancel");
  await click(body("Later"), "the later event");
  expect(line()?.textContent).toBe("For a task on Board: Write the launch post");
  expect(root.querySelector(".event-form .task-row")).toBeNull();
});

it("offers it for no shared event, and not without Focus", async () => {
  lab.mine.rows = [row("p1", { title: "Launch post", start: on(7, 9), end: on(7, 10), about })];
  await start();
  expect(root.querySelector(".next")).toBeTruthy();
  expect(button("Start focus")).toBeUndefined();
  await act(async () => render(null, root));
  lab.actions = [{ id: "focus.task.time.v1" }];
  lab.mine.rows = [];
  lab.shared.rows = [row("s1", { title: "Planning", host: asha, start: on(7, 9), end: on(7, 10), about })];
  await start();
  expect(root.querySelector(".next")).toBeTruthy();
  expect(button("Start focus")).toBeUndefined();
});

it("is no meeting on a personal schedule either: no notes are offered there, and notes it has already are opened", async () => {
  lab.actions = [{ id: "focus.task.time.v1" }, { id: "notes.meeting.find.v1" }, { id: "notes.meeting.start.v1" }];
  const acts = () => [...root.querySelectorAll(".next .card-acts button")].map((b) => b.textContent?.trim());
  let found: object = { last: { noteId: "n_old", day: "2024-02-06", openTodos: 2 } };
  lab.call.mockImplementation(async (action) => (action === "notes.meeting.find.v1" ? found : {}));
  Object.assign(lab.shared.scope, { kind: "personal" });
  lab.shared.rows = [row("p1", { title: "Launch post", start: on(7, 9), end: on(7, 10), about })];
  await start();
  await vi.waitFor(() => expect(lab.call.mock.calls.some(([a]) => a === "notes.meeting.find.v1")).toBe(true));
  await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  expect(acts()).toEqual(["Start focus"]);
  expect(root.querySelector(".next .card-said")).toBeNull();
  found = { note: { noteId: "n_1", openTodos: 0 } };
  await act(async () => { lab.onVisibility?.(true); await new Promise((r) => setTimeout(r, 10)); });
  expect(acts()).toEqual(["Start focus", "Open notes"]);
});
