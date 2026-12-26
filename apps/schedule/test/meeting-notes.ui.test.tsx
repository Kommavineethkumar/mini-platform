// @vitest-environment happy-dom
// "Take notes" on an event, in the whole app: the notes of this occurrence, made once in Notes and opened there.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, ben, button, click, field, lab, me, press, root, row, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

// Monday 5 February 2024.
const on = (d: number, h: number) => new Date(2024, 1, d, h).getTime();
let answer: Record<string, unknown> = {};
let made: () => Promise<unknown>;
const asked = (id: string) => lab.call.mock.calls.filter(([a]) => a === id).map(([, i]) => i);
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
};
const openEvent = async (title: string, nth = 0) => {
  const cards = [...root.querySelectorAll<HTMLElement>("button[data-event]")].filter((b) => b.textContent?.includes(title));
  await click(cards[nth], title);
  await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
};
/** The row of buttons under the fields, with what is said about it. */
const box = () => document.querySelector(".known-acts");
const last = () => document.querySelector(".known-last");
const dialog = () => document.querySelector('[role="dialog"]');

beforeEach(() => {
  setUp(on(5, 7));
  answer = {};
  made = async () => ({ noteId: "n_new", created: true, moved: 0 });
  lab.actions = [{ id: "notes.meeting.find.v1" }, { id: "notes.meeting.start.v1" }];
  lab.call.mockImplementation(async (action) => (action === "notes.meeting.find.v1" ? answer : action === "notes.meeting.start.v1" ? made() : {}));
  lab.shared.rows = [row("a", { title: "Workshop", start: on(6, 9), end: on(6, 11), attendees: [asha, ben], notes: "Bring the plan" }), row("w", { title: "Standup", start: on(5, 10), end: on(5, 11), repeat: "daily", host: asha, attendees: [me] })];
  lab.mine.rows = [row("a", { title: "Dentist", start: on(7, 9), end: on(7, 10) })];
});
afterEach(tearDown);

it("says what is to be brought up beside the button, before and after the notes are taken", async () => {
  answer = { bring: 2 };
  await start();
  await openEvent("Workshop");
  expect(box()?.textContent).toBe("Take notes2 things to bring upOnly you see these notes.");
  const said = document.getElementById(button("Take notes")?.getAttribute("aria-describedby")?.split(" ")[0] ?? "");
  expect(said?.textContent).toBe("2 things to bring up");
  await press("Take notes");
  expect(box()?.textContent).toBe("Open notes2 things to bring upOnly you see these notes.");
});

it("makes the notes of this event once, opens them, and says Open notes from then on", async () => {
  await start();
  expect(asked("notes.meeting.find.v1")).toEqual([]);
  await openEvent("Workshop");
  expect(asked("notes.meeting.find.v1")).toEqual([{ key: "a", before: on(6, 9) }]);
  expect(box()?.textContent).toBe("Take notesOnly you see these notes.");
  const b = button("Take notes");
  await act(async () => { b?.click(); b?.click(); await new Promise((r) => setTimeout(r, 5)); });
  expect(asked("notes.meeting.start.v1")).toEqual([{
    key: "a", title: "Workshop", start: on(6, 9), end: on(6, 11), people: ["Asha", "Ben"], agenda: "Bring the plan",
    dayText: new Date(2024, 1, 6).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }), timeText: "9 – 11 AM", carry: false, expectedWorkspace: "team:first",
  }]);
  expect(lab.openView.mock.calls).toEqual([[{ app: "dev.mini.notes", view: "main", params: { noteId: "n_new", write: true } }]]);
  expect(dialog()).toBeTruthy();
  expect(button("Take notes")).toBeUndefined();
  await press("Open notes");
  expect(asked("notes.meeting.start.v1")[1]).toMatchObject({ carry: false });
  expect(lab.shared.update).not.toHaveBeenCalled();
});

it("says for a repeating event what last time left open, brings it only because it said so, and opens last time's notes", async () => {
  answer = { last: { noteId: "n_old", day: "2024-02-06", openTodos: 2 } };
  made = async () => ({ noteId: "n_new", created: true, moved: 2 });
  await start();
  await openEvent("Standup", 2);
  const day = new Date(2024, 1, 6).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  expect(asked("notes.meeting.find.v1")).toEqual([{ key: "w@2024-02-07", series: "w", before: on(7, 10) }]);
  expect(last()?.textContent).toContain(`Last time, ${day}: 2 to-dos still open. They move to the new notes.`);
  const about = button("Take notes")?.getAttribute("aria-describedby")?.split(" ").map((id) => document.getElementById(id)?.textContent).join(" ");
  expect(about).toMatch(/Only you see these notes\. Last time, .*They move to the new notes\.$/);
  await press("Open last time's notes");
  expect(lab.openView).toHaveBeenLastCalledWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n_old" } });
  await press("Take notes");
  expect(asked("notes.meeting.start.v1")[0]).toMatchObject({ key: "w@2024-02-07", series: "w", start: on(7, 10), people: ["Asha"], carry: true });
  expect(last()?.textContent).not.toContain("still open");
  expect(button("Open notes")).toBeTruthy();
});

it("keeps what was typed and not saved, and uses the event as it is saved", async () => {
  await start();
  await openEvent("Workshop");
  await type("Title", "Another name");
  expect(box()?.textContent).toContain("Uses the event as it was last saved.");
  await press("Take notes");
  expect(asked("notes.meeting.start.v1")[0]).toMatchObject({ title: "Workshop" });
  expect(field("Title").value).toBe("Another name");
  expect(lab.openView).toHaveBeenCalledTimes(1);
});

it("tells an Only me event from a shared one with the same id, and has nothing to say about who sees its notes", async () => {
  await start();
  await openEvent("Dentist");
  expect(asked("notes.meeting.find.v1")).toEqual([{ key: "me:a", before: on(7, 9) }]);
  expect(box()?.textContent).toBe("Take notes");
});

it("is there for someone who can only look at the schedule", async () => {
  lab.shared.readOnly = true;
  await start();
  await openEvent("Workshop");
  await press("Take notes");
  expect(lab.openView).toHaveBeenCalledTimes(1);
});

it("draws nothing for a new event, without Notes, or when Notes does not answer", async () => {
  await start();
  await press("New event");
  expect(box()).toBeNull();
  await press("Cancel");
  lab.actions = [];
  await openEvent("Workshop");
  expect(box()).toBeNull();
  expect(asked("notes.meeting.find.v1")).toEqual([]);
  await press("Cancel");
  lab.actions = [{ id: "notes.meeting.find.v1" }, { id: "notes.meeting.start.v1" }];
  lab.call.mockImplementation(async (action) => { if (action === "notes.meeting.find.v1") throw new Error("locked"); return {}; });
  await openEvent("Workshop");
  expect(box()).toBeNull();
});

it("says so when Notes refuses, and the button works again", async () => {
  made = async () => { throw new Error("busy"); };
  await start();
  await openEvent("Workshop");
  await press("Take notes");
  expect(box()?.querySelector('[role="alert"]')?.textContent).toBe("Notes could not open these notes just now. Try again. It won't make a second note.");
  expect(lab.openView).not.toHaveBeenCalled();
  made = async () => ({ noteId: "n_new", created: false, moved: 0 });
  await press("Take notes");
  expect(lab.openView).toHaveBeenCalledTimes(1);
  expect(box()?.querySelector('[role="alert"]')).toBeNull();
});

it("opens nothing when the dialog was closed before Notes answered", async () => {
  let done: (v: unknown) => void = () => {};
  made = () => new Promise((r) => { done = r; });
  await start();
  await openEvent("Workshop");
  await press("Take notes");
  await press("Cancel");
  await act(async () => { done({ noteId: "n_new", created: true, moved: 0 }); });
  expect(lab.openView).not.toHaveBeenCalled();
});

it("looks again when Schedule is back in view", async () => {
  await start();
  await openEvent("Workshop");
  answer = { note: { noteId: "n_x", openTodos: 1 } };
  await act(async () => { lab.onVisibility?.(true); await new Promise((r) => setTimeout(r, 5)); });
  expect(button("Open notes")).toBeTruthy();
});
