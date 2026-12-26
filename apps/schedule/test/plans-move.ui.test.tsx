// @vitest-environment happy-dom
// "Plans that move with the day" (Labs) in the whole app, over a team's schedule and this person's Only me events.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, buttons, click, lab, me, need, press, root, row, setLabs, setUp, tearDown } from "./labsHarness";
import type { ScheduleEvent } from "../src/model";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

// Wednesday 7 February 2024.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const TASKS = "teamboard.tasks.list.v1", STATUS = "focus.session.status.v1", DIGESTS = "focus.digest.list.v1", LEFT = "schedule:plansLeft";
interface T { id: string; title: string; due?: string; columnId: string }
let tasks: T[] = [];
let session: unknown;
const toast = vi.fn<(text: string, action?: string) => void>();
const block = (id: string, start: number, minutes = 60, o: Partial<ScheduleEvent> = {}) => row(id, { title: `Work on ${id}`, kind: "build", start, end: start + minutes * 60_000, about: { app: "dev.mini.teamboard", task: id, title: `Work on ${id}` }, ...o });
const review = (start: number, end: number, title = "Design review") => row(title, { title, host: asha, attendees: [me], start, end });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const start = async (view?: string) => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
  await settle();
  if (view) { await press(view); await settle(); }
};
const line = () => root.querySelector<HTMLElement>(".shift");
const said = () => line()?.querySelector(".hold-said")?.textContent;
const inLine = () => buttons(need(line(), "the line")).map((b) => b.textContent?.trim());
const blockAt = (id: string) => need(lab.mine.get(id), id).value as ScheduleEvent;
const time = (id: string) => { const v = blockAt(id), d = new Date(v.start); return `${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`; };
const undo = async () => { await act(async () => { need(lab.onCommand, "the command listener")({ name: "toast.action", args: { action: "Undo" } }); await new Promise((r) => setTimeout(r, 0)); }); };
beforeEach(() => {
  setUp(on(7, 9, 5));
  lab.settings = { labsPlansMove: true };
  lab.actions = [{ id: TASKS }, { id: "focus.session.start.v1" }];
  lab.apps = [{ id: "dev.mini.teamboard" }, { id: "dev.mini.focus" }];
  toast.mockReset();
  lab.toast = toast;
  session = { status: "idle" };
  tasks = ["report", "budget", "slides"].map((id) => ({ id, title: `Work on ${id}`, columnId: "todo" }));
  lab.call.mockImplementation(async (action) => (action === TASKS ? { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks } : action === STATUS ? session : action === DIGESTS ? { digests: [] } : {}));
  lab.mine.rows = [block("report", on(7, 13))];
  lab.shared.rows = [review(on(7, 13), on(7, 14, 30))];
});
afterEach(tearDown);

it("is not there with the switch off, and goes at once when it is switched off", async () => {
  vi.setSystemTime(on(7, 17, 5));
  lab.mine.rows = [block("report", on(7, 9))];
  lab.shared.rows = [];
  lab.settings = {};
  await start();
  expect(line()).toBeNull();
  await setLabs({ labsPlansMove: true });
  await settle();
  await vi.waitFor(() => expect(said()).toBe("“Work on report” did not happen today."));
  await setLabs({});
  expect(line()).toBeNull();
});

it("says nothing before the last working hour, and has no row of its own in More: Running late is one row, of Move the rest of the day", async () => {
  vi.setSystemTime(on(7, 12, 5));
  lab.mine.rows = [block("report", on(7, 9)), block("budget", on(7, 15))];
  lab.shared.rows = [];
  await start("Day");
  expect(line()).toBeNull();
  const rows = async () => { await press("More"); const all = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].filter((x) => x.textContent?.includes("Running late")); await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); return all.length; };
  expect(await rows()).toBe(0);
  await setLabs({ labsPlansMove: true, labsRestOfDay: true });
  await settle();
  expect(await rows()).toBe(1);
});

it("in the last working hour, what did not happen today goes to the next working day", async () => {
  vi.setSystemTime(on(9, 17, 5));
  lab.mine.rows = [block("report", on(9, 9)), block("budget", on(9, 11)), block("done", on(9, 13))];
  tasks = [...tasks, { id: "done", title: "Work on done", columnId: "done" }];
  lab.shared.rows = [];
  await start();
  expect(said()).toBe("2 things did not happen today.");
  expect(inLine()).toEqual(["Move to Monday", "Leave them"]);
  await press("Move to Monday");
  expect([time("report"), time("budget"), time("done")]).toEqual(["12 8:00", "12 9:15", "9 13:00"]);
  expect(line()).toBeNull();
  await undo();
  expect(time("report")).toBe("9 9:00");
});

it("what was left alone in the evening is not brought up again by Fit my tasks", async () => {
  vi.setSystemTime(on(7, 17, 5));
  lab.settings = { labsPlansMove: true, labsFitTasks: true };
  lab.mine.rows = [block("report", on(7, 9))];
  lab.shared.rows = [];
  await start();
  expect(said()).toBe("“Work on report” did not happen today.");
  expect(inLine()).toEqual(["Move to tomorrow", "Other times", "Leave it"]);
  await press("Leave it");
  expect(root.querySelector(".hold-line")).toBeNull();
});
