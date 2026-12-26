// @vitest-environment happy-dom
// One event on several weekdays, from the form to the schedule and back: added, changed on every day or from one date on, deleted, undone.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { button, click, field, lab, need, press, root, row, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { expandEvents, type ScheduleEvent } from "../src/model";

const ID = "0b8f7a52-1111-4222-8333-123456789abc", THU = `${ID}-th`;
const at = (d: number, h: number, m = 2) => new Date(2024, m - 1, d, h).getTime();
const toast = vi.fn();
const kept = () => lab.shared.rows.map((r) => ({ id: r.id, ...(r.value as ScheduleEvent) })).sort((a, b) => a.start - b.start);
const dates = (until = at(1, 0, 3)) => expandEvents(lab.shared.rows.map((r) => ({ id: r.id, value: r.value as ScheduleEvent, private: false, readOnly: false })), { start: at(1, 0, 1), end: until }).map((o) => o.day).sort();
const dialog = () => document.querySelector('[role="dialog"]');
const open = (id: string) => click(root.querySelector<HTMLElement>(`button[data-event="${id}"]`), id);
const day = (name: string) => need(document.querySelector<HTMLButtonElement>(`.on-days button[aria-label="${name}"]`), name);
const on = () => [...document.querySelectorAll('.on-days button[aria-pressed="true"]')].map((b) => b.textContent);
const undo = () => act(async () => { need(lab.onCommand, "command listener")({ name: "toast.action", args: { action: "Undo" } }); await new Promise((r) => setTimeout(r, 0)); });
const answer = (text: string) => click([...document.querySelectorAll<HTMLElement>("button")].filter((b) => b.textContent === text).pop(), text);
/** Tue and Thu, 6 to 7 PM, since Tue, Jan 23: today is Tue, Feb 6. */
const start = async (o: Partial<ScheduleEvent> = {}, thu: Partial<ScheduleEvent> = {}) => {
  const e = (from: number, more: Partial<ScheduleEvent>) => ({ title: "Class", start: at(from, 18, 1), end: at(from, 19, 1), repeat: "weekly" as const, ...o, ...more });
  lab.shared.rows = [row(ID, e(23, {})), row(THU, e(25, thu))];
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector(`button[data-event="${THU}"]`)).toBeTruthy());
};

const repeat = (value: string) => act(async () => { const s = field("Repeat") as unknown as HTMLSelectElement; s.value = value; s.dispatchEvent(new Event("change", { bubbles: true })); });
const empty = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("New event")).toBeTruthy()); };

beforeEach(() => { setUp(at(6, 8)); toast.mockReset(); lab.toast = toast; });
afterEach(tearDown);

it("adds one from the form as a weekly event for each day, and one Undo takes them all away", async () => {
  await empty();
  await press("New event");
  await type("Title", "Study every Tue and Thu 5pm until 29 February");
  await press("Set to Tue, Feb 6, 5 – 6 PM, every Tue and Thu, until Thu, Feb 29");
  expect(field("Title").value).toBe("Study");
  await press("Create event");
  expect(dialog()).toBeNull();
  const [tue, thu] = kept();
  expect([tue?.start, thu?.start, tue?.repeat, thu?.repeat, thu?.until]).toEqual([at(6, 17), at(8, 17), "weekly", "weekly", "2024-02-29"]);
  expect(thu?.id).toBe(`${tue?.id}-th`);
  expect(dates()).toHaveLength(8);
  expect(toast).toHaveBeenLastCalledWith("Added every Tue and Thu", "Undo");
  await undo();
  expect(kept()).toEqual([]);
  expect(toast).toHaveBeenLastCalledWith("Undone");
});

it("sends every one of its days on, not only the one that was opened", async () => {
  await start();
  await open(THU);
  await click(need(document.querySelector<HTMLElement>('[role="dialog"] [aria-haspopup="menu"][aria-label*="ore"]'), "more"), "more");
  await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.includes("Send to…")), "send");
  const req = lab.sendIntent.mock.calls.at(-1)?.[0] as { data: { text: string } };
  expect(req.data.text).toMatch(/^Thursday, February 8, 2024, .*\nRepeats every Tue and Thu$/);
});

it("chooses the days under Repeat, where the last one stays and the first moves the date", async () => {
  await empty();
  await press("New event");
  await type("Title", "Gym");
  await click([...document.querySelectorAll<HTMLElement>(".event-form .mini-disc-head")].at(-1) ?? null, "more options");
  expect(document.querySelector(".on-days")).toBeNull();
  await repeat("weekly");
  expect(on()).toEqual(["Tue"]);
  await click(day("Tuesday"), "the last one");
  expect(on()).toEqual(["Tue"]);
  await click(day("Friday"), "friday"); await click(day("Monday"), "monday");
  expect(on()).toEqual(["Mon", "Tue", "Fri"]);
  await click(day("Tuesday"), "tuesday");
  expect([on(), field("Date").value]).toEqual([["Mon", "Fri"], "2024-02-09"]);
  await type("Or stop after", "3");
  await press("Create event");
  expect(dates(at(1, 0, 4))).toEqual(["2024-02-09", "2024-02-12", "2024-02-16"]);
});

it("opens as one event from either day, and saves every time on both, with one Undo", async () => {
  await start({ count: 10 });
  const was = kept();
  await open(THU);
  expect(on()).toEqual(["Tue", "Thu"]);
  // The first date and the times are those of the whole event.
  expect([field("Date").value, field("Or stop after").value]).toEqual(["2024-01-23", "20"]);
  await type("Title", "Evening class"); await type("Starts", "19:00");
  await press("Save");
  expect(dialog()).toBeNull();
  expect(kept().map((e) => [e.id, e.title, e.start, e.end, e.count])).toEqual([[ID, "Evening class", at(23, 19, 1), at(23, 20, 1), 10], [THU, "Evening class", at(25, 19, 1), at(25, 20, 1), 10]]);
  await undo();
  expect(kept()).toEqual(was);
});

it("adds a day to it and takes one out", async () => {
  await start();
  const was = kept();
  await open(ID);
  await click(day("Friday"), "friday"); await click(day("Thursday"), "thursday");
  await press("Save");
  expect(kept().map((e) => [e.id, e.start])).toEqual([[ID, at(23, 18, 1)], [THU, at(26, 18, 1)]]);
  await undo();
  expect(kept()).toEqual(was);
});

it("changes only one date, and only that one", async () => {
  await start();
  await open(THU);
  await click(button("Only Thu, Feb 8"), "only");
  expect(document.querySelector(".on-days")).toBeNull();
  expect(field("Date").value).toBe("2024-02-08");
  await type("Date", "2024-02-09");
  await press("Save");
  expect(kept().find((e) => e.id === THU)?.skipped).toEqual(["2024-02-08"]);
  expect(dates(at(15, 0))).toEqual(["2024-01-23", "2024-01-25", "2024-01-30", "2024-02-01", "2024-02-06", "2024-02-09", "2024-02-13"]);
  // It is still one event on both days.
  await open(ID);
  expect(on()).toEqual(["Tue", "Thu"]);
});

it("changes this and later on both days, and one Undo brings it back", async () => {
  await start({ until: "2024-03-31" });
  const was = kept(), all = dates(at(10, 0, 4));
  await open(THU);
  await click(button("This and later"), "later");
  expect([field("Date").value, on()]).toEqual(["2024-02-08", ["Tue", "Thu"]]);
  await type("Starts", "20:00");
  await press("Save");
  expect(dialog()).toBeNull();
  expect(dates(at(10, 0, 4))).toEqual(all);
  expect(kept().map((e) => [e.start, e.until])).toEqual([[at(23, 18, 1), "2024-02-12"], [at(25, 18, 1), "2024-02-07"], [at(8, 20), "2024-03-31"], [at(13, 20), "2024-03-31"]]);
  await undo();
  expect(kept()).toEqual(was);
});

it("writes nothing for this and later when nothing was changed", async () => {
  await start();
  const was = kept();
  await open(THU);
  await click(button("This and later"), "later");
  await press("Save");
  expect(dialog()).toBeNull();
  expect(kept()).toEqual(was);
});

it.each([["This one", ["2024-01-23", "2024-01-25", "2024-01-30", "2024-02-01", "2024-02-06", "2024-02-13"]], ["This and later", ["2024-01-23", "2024-01-25", "2024-01-30", "2024-02-01", "2024-02-06"]], ["All of them", []]])("deletes %s, and brings it back", async (which, left) => {
  await start();
  const was = kept();
  await open(THU);
  await press("Delete");
  await answer(which);
  expect(dates(at(15, 0))).toEqual(left);
  await undo();
  expect(kept()).toEqual(was);
});

it("leaves a day alone that somebody changed by itself, and says so when that happens while the form is open", async () => {
  await start({}, { title: "Lab" });
  await open(ID);
  expect(on()).toEqual(["Tue"]);
  await press("Cancel");
  await act(async () => { lab.shared.rows = lab.shared.rows.map((r) => ({ ...r, value: { ...(r.value as object), title: "Class" } })); lab.shared.tell(); });
  await open(ID);
  expect(on()).toEqual(["Tue", "Thu"]);
  await act(async () => { await lab.shared.update(THU, { ...(lab.shared.get(THU)?.value as object), title: "Lab" }); });
  await type("Title", "Seminar");
  await press("Save");
  expect(dialog()?.textContent).toContain("Someone else changed this event a moment ago.");
  expect(kept().map((e) => e.title)).toEqual(["Class", "Lab"]);
});

it("takes back what was written when the other day is refused", async () => {
  await start();
  const was = kept();
  const write = need(lab.shared.batch.getMockImplementation(), "batch");
  await open(ID);
  await type("Title", "Seminar");
  lab.shared.batch.mockImplementation(async (ops, o) => { await write(ops.slice(0, 1), o); throw new Error("The portal did not answer."); });
  await press("Save");
  expect(dialog()?.textContent).toContain("The portal did not answer.");
  expect(kept()).toEqual(was);
});

it("moves it to the Only me events and back as one", async () => {
  await start();
  await open(ID);
  await press("Only me");
  await press("Save");
  expect(lab.shared.rows).toEqual([]);
  expect(lab.mine.rows.map((r) => r.id).sort()).toEqual([ID, THU]);
});


it("says that a drag moved one of its days, and can still make it that date alone", async () => {
  await start();
  const was = kept();
  const block = need(root.querySelector<HTMLElement>(`button[data-event="${THU}"]`), "thursday");
  await act(async () => { block.focus(); block.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true })); await new Promise((r) => setTimeout(r, 0)); });
  // Said once the keys rest, the words a moment after the button beside them.
  await vi.waitFor(() => { expect(button("Change only Thu, Feb 8")).toBeTruthy(); expect(root.textContent).toContain("Every Thursday was changed. The other days stay as they were."); }, { timeout: 2000 });
  expect(kept().find((e) => e.id === THU)?.start).toBeGreaterThan(at(25, 18, 1));
  expect(kept().find((e) => e.id === ID)?.start).toBe(at(23, 18, 1));
  expect(root.textContent).not.toContain("changed every time it repeats");
  await press("Change only Thu, Feb 8");
  expect(kept().filter((e) => e.repeat)).toEqual(was.map((e) => (e.id === THU ? { ...e, skipped: ["2024-02-08"] } : e)));
});

it("does not cut an event in two while offline, where only half of it might arrive", async () => {
  await start();
  const was = kept();
  await act(async () => { Object.assign(lab.shared, { scope: { kind: "workspace", workspaceId: "w1", key: "w1", label: { workspace: "Team" } }, status: "offline" }); lab.shared.tell(); });
  for (const which of ["This and later", "Only Thu, Feb 8"]) {
    await open(THU);
    await click(button(which), which);
    await type("Starts", "20:00");
    await press("Save");
    expect(dialog()?.textContent).toMatch(/You are offline\. You can change (this and later dates|one date) when you are back online\. Nothing was changed\.$|Nothing was changed\./);
    expect(kept()).toEqual(was);
    await press("Cancel");
  }
  await open(THU);
  await click(day("Friday"), "friday");
  await press("Save");
  expect(dialog()?.textContent).toContain("You are offline. You can change the days it is on when you are back online. Nothing was changed.");
  expect(kept()).toEqual(was);
  await press("Cancel"); if (dialog()) await press("Discard draft");
  // Every time is one change of each day, which none can lose.
  await open(THU);
  await type("Starts", "20:00");
  await press("Save");
  expect(kept().map((e) => new Date(e.start).getHours())).toEqual([20, 20]);
  await undo();
  expect(root.textContent).toContain("You are offline. Undo this change when you are back online.");
  expect(kept().map((e) => new Date(e.start).getHours())).toEqual([20, 20]);
  await act(async () => { lab.shared.status = "live"; lab.shared.tell(); });
  await undo();
  expect(kept()).toEqual(was);
});

it("leaves this and later as it is when somebody changed one of its days since, so no date is there twice or gone", async () => {
  await start({ until: "2024-03-31" });
  const all = dates(at(10, 0, 4));
  await open(THU);
  await click(button("This and later"), "later");
  await type("Starts", "20:00");
  await press("Save");
  const [, , made] = kept();
  await act(async () => { await lab.shared.update(need(made, "the later Thursdays").id, { ...(lab.shared.get(made?.id ?? "")?.value as object), title: "Seminar" }); });
  const now = kept();
  await undo();
  expect(kept()).toEqual(now);
  expect(dates(at(10, 0, 4))).toEqual(all);
  expect(root.textContent).toContain("That event has changed since, so it was left as it is.");
});
