// @vitest-environment happy-dom
// "Open its board" on an event, in the whole app: what Canvas is opened with, and where the button is not.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, click, lab, me, press, root, row, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { boardParams } from "../src/meetingBoard";

// Monday 5 February 2024.
const on = (d: number, h: number) => new Date(2024, 1, d, h).getTime(), READY = "canvas.meeting.ready.v1";
let ready: () => Promise<unknown>;
const asked = () => lab.call.mock.calls.filter(([a]) => a === READY).length;
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const openEvent = async (title: string, nth = 0) => {
  if (!button("Week")) { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); }
  await click([...root.querySelectorAll<HTMLElement>("button[data-event]")].filter((b) => b.textContent?.includes(title))[nth], title);
  await settle();
};
const its = () => button("Open its board");

beforeEach(() => {
  setUp(on(5, 7));
  ready = async () => ({ on: true });
  lab.actions = [{ id: "notes.meeting.find.v1" }, { id: "notes.meeting.start.v1" }, { id: READY }];
  lab.call.mockImplementation(async (action) => (action === READY ? ready() : {}));
  lab.shared.rows = [
    row("a", { title: "Workshop", start: on(6, 9), end: on(6, 11), attendees: [asha], notes: "Bring the plan", link: "https://meet.example/x" }),
    row("w", { title: "Standup", start: on(5, 10), end: on(5, 11), repeat: "daily", host: asha, attendees: [me] }),
  ];
  lab.mine.rows = [row("p", { title: "Dentist", start: on(7, 9), end: on(7, 10) })];
});
afterEach(tearDown);

it("opens Canvas with the meeting as it is saved, and nothing of who is on it or how to join", async () => {
  await openEvent("Workshop");
  await vi.waitFor(() => expect(its()).toBeTruthy());
  expect(its()?.title).toBe("Open the frame of this event on the board in Canvas");
  await type("Title", "Another name");
  expect(its()?.title).toMatch(/Uses the event as it was last saved$/);
  await press("Open its board");
  expect(lab.openView.mock.calls).toEqual([[{ app: "dev.mini.canvas", view: "main", params: {
    meeting: { v: 1, key: "a", title: "Workshop", start: on(6, 9), end: on(6, 11), agenda: "Bring the plan" }, at: expect.any(Number) } }]]);
  expect(JSON.stringify(lab.openView.mock.calls)).not.toMatch(/Asha|meet\.example/);
  // Nothing about the event is in the question before the press.
  expect(lab.call.mock.calls.filter(([a]) => a === READY).every(([, input]) => JSON.stringify(input) === "{}")).toBe(true);
});

it("names one time of a repeating event, and says which", async () => {
  await openEvent("Standup", 2);
  await vi.waitFor(() => expect(its()).toBeTruthy());
  expect(its()?.title).toMatch(/of this event for .*\b7\b.* on the board/);
  await press("Open its board");
  expect(lab.openView.mock.calls[0]?.[0]).toMatchObject({ params: { meeting: { key: "w@2024-02-07", series: "w", start: on(7, 10), end: on(7, 11) } } });
});

it("is not there for an Only me event beside a team's schedule, and Canvas is not even asked", async () => {
  await openEvent("Dentist");
  expect(button("Take notes")).toBeTruthy();
  expect(its()).toBeUndefined();
  expect(asked()).toBe(0);
});

it("is there without Notes, and not without Canvas, with its switch off, or when it does not answer", async () => {
  lab.actions = [{ id: READY }];
  await openEvent("Workshop");
  expect(its()).toBeTruthy();
  expect(button("Take notes")).toBeUndefined();
  for (const answer of [async () => ({ on: false }), async () => "yes", async () => { throw new Error("locked"); }]) {
    await press("Cancel");
    ready = answer;
    await openEvent("Workshop");
    expect(its()).toBeUndefined();
  }
  await press("Cancel");
  ready = async () => ({ on: true });
  lab.actions = [{ id: "notes.meeting.find.v1" }, { id: "notes.meeting.start.v1" }];
  const was = asked();
  await openEvent("Workshop");
  expect(its()).toBeUndefined();
  expect(asked()).toBe(was);
});

it("sends the points under What to talk about before the event's notes, cut to a length", () => {
  const facts = { key: "a", title: "T", start: 1, end: 2, people: ["Asha"], agenda: "Notes", dayText: "", timeText: "" };
  expect(boardParams(facts, ["One", "Two"], 5)).toEqual({ meeting: { v: 1, key: "a", title: "T", start: 1, end: 2, agenda: "One\nTwo" }, at: 5 });
  expect(boardParams({ ...facts, agenda: "x".repeat(9000) }, [], 5).meeting.agenda).toHaveLength(4000);
});
