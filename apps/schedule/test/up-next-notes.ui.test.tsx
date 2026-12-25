// @vitest-environment happy-dom
// "Take notes" beside Join in Up next, in the whole app, and the Notes button of the reminder card answered by the open schedule.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, lab, me, press, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { watchCardNotes } from "../src/aroundPress";

const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
let answers: Record<string, unknown> = {};
let made: () => Promise<unknown>;
const asked = (id: string) => lab.call.mock.calls.filter(([a]) => a === id).map(([, i]) => i as Record<string, unknown>);
const wait = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await wait(); };
const cards = () => [...root.querySelectorAll<HTMLElement>(".next .card")];
const words = (c: HTMLElement | undefined) => [...(c?.querySelectorAll(".card-foot button, .card-foot a") ?? [])].map((b) => b.textContent?.trim());

beforeEach(() => {
  setUp(on(7, 10, 10));
  answers = { "w@2024-02-07": { last: { noteId: "n_old", day: "2024-02-06", openTodos: 2 } } };
  made = async () => ({ noteId: "n_new", created: true, moved: 2 });
  lab.actions = [{ id: "notes.meeting.find.v1" }, { id: "notes.meeting.start.v1" }];
  lab.call.mockImplementation(async (action, input) => (action === "notes.meeting.find.v1" ? answers[(input as { key: string }).key] ?? {} : action === "notes.meeting.start.v1" ? made() : {}));
  lab.shared.rows = [
    row("w", { title: "Standup", start: on(5, 10), end: on(5, 11), repeat: "daily", host: asha, attendees: [me], link: "https://meet.example/x" }),
    row("later", { title: "Workshop", start: on(7, 15), end: on(7, 16) }),
  ];
  lab.mine.rows = [row("b", { title: "Write the post", start: on(7, 10), end: on(7, 12), about: { app: "dev.mini.teamboard", task: "t1", title: "Write the post" } })];
});
afterEach(tearDown);

it("offers notes for what is on now, after Join, says what comes along, and opens the one note it made", async () => {
  await start();
  const standup = () => cards().find((c) => c.textContent?.includes("Standup"));
  // Someone else is on it too, so the card also takes that you will be late.
  expect(words(standup())).toEqual(["I’ll be late", "Join", "Take notes"]);
  expect(standup()?.querySelector(".card-said")?.textContent).toBe("2 to-dos from last time come along");
  expect(document.getElementById(button("Take notes, Standup")?.getAttribute("aria-describedby") ?? "")?.textContent).toContain("come along");
  // Time set aside for a task, and an event later today, are not asked about.
  expect(words(cards().find((c) => c.textContent?.includes("Write the post")))).toEqual([]);
  expect(asked("notes.meeting.find.v1")).toEqual([{ key: "w@2024-02-07", series: "w", before: on(7, 10) }]);
  const b = button("Take notes, Standup");
  await act(async () => { b?.click(); b?.click(); await new Promise((r) => setTimeout(r, 5)); });
  expect(asked("notes.meeting.start.v1")).toEqual([expect.objectContaining({ key: "w@2024-02-07", title: "Standup", start: on(7, 10), carry: true, expectedWorkspace: "team:first" })]);
  expect(lab.openView.mock.calls).toEqual([[{ app: "dev.mini.notes", view: "main", params: { noteId: "n_new", write: true } }]]);
  expect(words(standup())).toEqual(["I’ll be late", "Join", "Open notes"]);
  expect(standup()?.querySelector(".card-said")).toBeNull();
});

it("opens the notes the team has begun together, and not a page of one's own beside them", async () => {
  lab.actions = [...lab.actions, { id: "notes.meeting.team.v1" }];
  const own = lab.call.getMockImplementation();
  lab.call.mockImplementation(async (action, input) => (action === "notes.meeting.team.v1" ? { team: true, noteId: "n_all" } : own?.(action, input)));
  await start();
  const standup = () => cards().find((c) => c.textContent?.includes("Standup"));
  expect(words(standup())).toEqual(["I’ll be late", "Join", "Open shared notes"]);
  expect(standup()?.querySelector(".card-said")).toBeNull();
  await press("Open shared notes, Standup");
  expect(lab.openView.mock.calls.map(([o]) => (o as { params: { teamMeeting: unknown } }).params.teamMeeting)).toEqual([expect.objectContaining({ title: "Standup", workspace: "team:first" })]);
  expect(asked("notes.meeting.start.v1")).toEqual([]);
});

it("opens them as soon as a teammate has begun them, before Notes here has heard", async () => {
  lab.actions = [...lab.actions, { id: "notes.meeting.team.v1" }];
  const own = lab.call.getMockImplementation();
  lab.call.mockImplementation(async (action, input) => (action === "notes.meeting.team.v1" ? { team: true } : own?.(action, input)));
  await start();
  const standup = () => cards().find((c) => c.textContent?.includes("Standup"));
  expect(words(standup())).toContain("Take notes");
  await act(async () => { lab.talk.write([{ op: "set", id: "sn~w@2024-02-07", value: { name: "Asha", at: Date.now() } }], asha.id); });
  expect(words(standup())).toEqual(["I’ll be late", "Join", "Open shared notes"]);
});

it("keeps Take notes while nobody has begun shared ones", async () => {
  lab.actions = [...lab.actions, { id: "notes.meeting.team.v1" }];
  const own = lab.call.getMockImplementation();
  lab.call.mockImplementation(async (action, input) => (action === "notes.meeting.team.v1" ? { team: true } : own?.(action, input)));
  await start();
  expect(words(cards().find((c) => c.textContent?.includes("Standup")))).toEqual(["I’ll be late", "Join", "Take notes"]);
});

it("shows only Join without Notes, and says so in the card when Notes refuses", async () => {
  made = async () => { throw new Error("busy"); };
  await start();
  await press("Take notes, Standup");
  expect(root.querySelector('.next [role="alert"]')?.textContent).toContain("Try again.");
  expect(lab.openView).not.toHaveBeenCalled();
  await tearDown();
  setUp(on(7, 10, 10));
  lab.shared.rows = [row("w", { title: "Standup", start: on(7, 10), end: on(7, 11), link: "https://meet.example/x" })];
  await start();
  expect(words(cards()[0])).toEqual(["Join"]);
  expect(asked("notes.meeting.find.v1")).toEqual([]);
});

it("answers Notes on the reminder card from the open schedule, for the day it was about", async () => {
  let hear: (e: { id: string; action: string }) => unknown = () => undefined;
  const say = vi.fn();
  watchCardNotes({ activities: { onAction: (fn: typeof hear) => { hear = fn; return () => {}; }, end: async () => {} }, ui: { openView: lab.openView } } as never, say, 40, 5);
  await start();
  hear({ id: "meeting-reminder", action: "notes.w.2024-02-07" });
  await wait(60);
  expect(asked("notes.meeting.start.v1")).toEqual([expect.objectContaining({ key: "w@2024-02-07", series: "w", start: on(7, 10), people: ["Asha"], carry: true })]);
  expect(lab.openView).toHaveBeenCalledWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n_new", write: true } });
  hear({ id: "meeting-reminder", action: "notes.gone.2024-02-07" });
  await wait(60);
  expect(say.mock.calls).toEqual([["This event is not on your schedule any more."]]);
  expect(asked("notes.meeting.start.v1")).toHaveLength(1);
});
