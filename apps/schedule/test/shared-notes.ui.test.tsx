// @vitest-environment happy-dom
// "Start shared notes" on an event of a team's schedule, in the whole app: what Notes is opened with, and where the button is not.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, click, lab, me, press, root, row, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { begunId, begunProblem, isBegun, isBegunId, staleBegun } from "../src/begun";
import { isLeftId } from "../src/cameOfIt";
import { isTurnsId } from "../src/turns";
import { sharedNotesView, TEAM_NOTES } from "../src/sharedNotes";

// Monday 5 February 2024.
const on = (d: number, h: number) => new Date(2024, 1, d, h).getTime();
const own = [{ id: "notes.meeting.find.v1" }, { id: "notes.meeting.start.v1" }];
let answer: () => Promise<unknown>;
const asked = () => lab.call.mock.calls.filter(([a]) => a === TEAM_NOTES);
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const openEvent = async (title: string, nth = 0) => {
  if (!button("Week")) { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); }
  await click([...root.querySelectorAll<HTMLElement>("button[data-event]")].filter((b) => b.textContent?.includes(title))[nth], title);
  await settle();
};
const start = () => button("Start shared notes"), line = () => root.querySelector(".known-line")?.textContent;

beforeEach(() => {
  setUp(on(5, 7));
  answer = async () => ({ team: true });
  lab.actions = [...own, { id: TEAM_NOTES }];
  lab.call.mockImplementation(async (action) => (action === TEAM_NOTES ? answer() : {}));
  lab.shared.rows = [
    row("a", { title: "Workshop", start: on(6, 9), end: on(6, 11), attendees: [asha], notes: "Bring the plan", link: "https://meet.example/x" }),
    row("w", { title: "Standup", start: on(5, 10), end: on(5, 11), repeat: "daily", host: asha, attendees: [me] }),
  ];
  lab.mine.rows = [row("p", { title: "Dentist", start: on(7, 9), end: on(7, 10) })];
});
afterEach(tearDown);

it("opens Notes with the meeting as it is saved, and says who sees which notes", async () => {
  await openEvent("Workshop");
  await vi.waitFor(() => expect(start()).toBeTruthy());
  expect(button("Take notes")).toBeTruthy();
  expect(line()).toBe("Everyone here sees the shared notes. Only you see your own.");
  expect(document.getElementById(start()?.getAttribute("aria-describedby") ?? "")?.textContent).toContain("Everyone here sees");
  // Before the press Notes hears which event it is, and nothing about it.
  expect(asked().every(([, input]) => JSON.stringify(input) === '{"key":"a"}')).toBe(true);
  await type("Title", "Another name");
  expect(line()).toContain("Uses the event as it was last saved.");
  await press("Start shared notes");
  expect(lab.openView).toHaveBeenCalledTimes(1);
  expect(lab.openView.mock.calls[0]?.[0]).toMatchObject({ app: "dev.mini.notes", view: "main", params: { teamMeeting: {
    v: 1, key: "a", title: "Workshop", start: on(6, 9), end: on(6, 11), people: [me.name, asha.name], agenda: "Bring the plan", at: expect.any(Number) } } });
  expect(JSON.stringify(lab.openView.mock.calls)).not.toMatch(/meet\.example|Another name/);
});

it("names one time of a repeating event, and opens notes that are there", async () => {
  answer = async () => ({ team: true, noteId: "n_meet1" });
  await openEvent("Standup", 2);
  await vi.waitFor(() => expect(button("Open shared notes")).toBeTruthy());
  expect(start()).toBeUndefined();
  await press("Open shared notes");
  expect(lab.openView.mock.calls[0]?.[0]).toMatchObject({ params: { teamMeeting: { key: "w@2024-02-07", series: "w", start: on(7, 10) } } });
});

it("tells the team's other Schedules that they were begun, once, and goes by a teammate's word before Notes has heard", async () => {
  await openEvent("Workshop");
  await vi.waitFor(() => expect(start()).toBeTruthy());
  await press("Start shared notes");
  const marks = () => lab.talk.rows.filter((r) => r.id.startsWith("sn~"));
  expect(marks()).toEqual([expect.objectContaining({ id: "sn~a", value: { name: me.name, at: expect.any(Number) } })]);
  // Notes still says that it knows of none.
  await vi.waitFor(() => expect(button("Open shared notes")).toBeTruthy());
  await press("Open shared notes");
  expect([marks().length, lab.openView.mock.calls.length]).toEqual([1, 2]);
});

it("starts none for somebody who can only view: it says when they show, and opens the ones a teammate began", async () => {
  lab.shared.readOnly = true;
  await openEvent("Workshop");
  await vi.waitFor(() => expect(line()).toBe("Shared notes show here once a teammate starts them. Only you see your own."));
  expect(start()).toBeUndefined();
  expect(button("Take notes")).toBeTruthy();
  await act(async () => { render(null, root); });
  answer = async () => ({ team: true, noteId: "n_meet1" });
  await openEvent("Workshop");
  await vi.waitFor(() => expect(button("Open shared notes")).toBeTruthy());
  expect(line()).toBe("Everyone here sees the shared notes. Only you see your own.");
  await press("Open shared notes");
  expect(lab.openView).toHaveBeenCalledTimes(1);
});

it("takes its own marks away once the event is gone or long over", () => {
  const mark = (id: string, by: string, at: number) => ({ id, value: { name: "Rico", at }, by, seq: 1 }), now = on(5, 7), old = now - 31 * 86_400_000;
  const entries = [mark("sn~a", me.id, now), mark("sn~gone", me.id, now), mark("sn~w@2024-01-02", me.id, old), mark("sn~gone2", asha.id, old)];
  expect(staleBegun(entries, me.id, now, (e) => e === "a" || e === "w")).toEqual(["sn~gone", "sn~w@2024-01-02"]);
  // The room holds other things under ids of their own, and none of those modules takes a mark for its own, or the room would drop it.
  expect([isLeftId(begunId("a")), isTurnsId(begunId("a")), isBegunId("s~abcdefgh~u1")]).toEqual([false, false, false]);
  expect([isBegun(entries, "a"), isBegun(entries, "b"), begunProblem("sn~a", { name: 4 })]).toEqual([true, false, "This mark is not valid."]);
});

it("is not there for an Only me event, and Notes is not even asked", async () => {
  await openEvent("Dentist");
  expect(button("Take notes")).toBeTruthy();
  expect(start()).toBeUndefined();
  expect(asked()).toHaveLength(0);
});

it("is not there without a Notes that can, where Notes has no team, or when it does not answer", async () => {
  for (const no of [async () => ({ team: false }), async () => "yes", async () => { throw new Error("locked"); }]) {
    answer = no;
    await openEvent("Workshop");
    expect(start()).toBeUndefined();
    expect(line()).toBe("Only you see these notes.");
    await press("Cancel");
  }
  answer = async () => ({ team: true });
  lab.actions = own;
  const was = asked().length;
  await openEvent("Workshop");
  expect(start()).toBeUndefined();
  expect(asked()).toHaveLength(was);
});

it("sends the points under What to talk about before the event's notes, cut to a length, and the place", () => {
  const facts = { key: "a", title: "T", start: 1, end: 2, people: ["Asha"], agenda: "Notes", dayText: "", timeText: "" };
  const sent = (points: string[], f = facts) => sharedNotesView(f, me, points, { workspace: "ws", project: "p" }, 5).params.teamMeeting;
  expect(sent(["One", "Two"])).toMatchObject({ agenda: "One\nTwo", workspace: "ws", project: "p", at: 5 });
  expect(sent([])).toMatchObject({ agenda: "Notes" });
  expect(sent([], { ...facts, agenda: "x".repeat(9000) }).agenda).toHaveLength(4000);
  expect(sent([], { ...facts, people: [] })).not.toHaveProperty("people");
});
