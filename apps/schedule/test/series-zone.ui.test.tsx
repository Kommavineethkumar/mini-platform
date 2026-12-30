// @vitest-environment happy-dom
// A repeating event everyone sees, for people whose clocks differ: whose clock it keeps, and what the form does with it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, click, field, lab, me, press, root, row, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import type { ScheduleEvent } from "../src/model";

const prior = process.env.TZ;
beforeEach(() => { process.env.TZ = "America/New_York"; setUp(new Date(2027, 3, 5, 8).getTime()); });
afterEach(tearDown);
afterAll(() => { if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior; });

/** Mondays at 19:30 in Kolkata since January: 9 AM in New York then, and 10 AM since clocks changed there. */
const sync = (o: Partial<ScheduleEvent> = {}) => row("sync", { title: "Sync", start: Date.UTC(2027, 0, 4, 14), end: Date.UTC(2027, 0, 4, 15), repeat: "weekly", host: asha, zone: "Asia/Kolkata", ...o });
const show = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('button[data-event="sync"]')).toBeTruthy());
};
const kept = (id = "sync") => lab.shared.get(id)?.value as ScheduleEvent;
const open = () => click(root.querySelector<HTMLElement>('button[data-event="sync"]'), "sync");

it("changes one date at the time it is shown at, not at the clock of its first date", async () => {
  lab.shared.rows = [sync()];
  await show();
  await open();
  expect([field("Starts").value, field("Ends").value]).toEqual(["09:00", "10:00"]);
  await click(button("Only Mon, Apr 5"), "only this date");
  expect([field("Date").value, field("Starts").value, field("Ends").value]).toEqual(["2027-04-05", "10:00", "11:00"]);
  await type("Title", "Sync, longer");
  await press("Save");
  const alone = lab.shared.rows.find((r) => r.id !== "sync")?.value as ScheduleEvent;
  expect([alone.start, alone.end]).toEqual([Date.UTC(2027, 3, 5, 14), Date.UTC(2027, 3, 5, 15)]);
  expect(alone).not.toHaveProperty("zone");
  expect(kept()).toMatchObject({ zone: "Asia/Kolkata", skipped: ["2027-04-05"] });
});

it("keeps the clock of its host: a series gets it when its host saves it, and never from somebody else", async () => {
  const { zone: _zone, ...older } = sync().value as ScheduleEvent;
  lab.shared.rows = [row("sync", older)];
  await show();
  await open();
  await type("Title", "Sync, renamed");
  await press("Save");
  expect(kept()).toMatchObject({ title: "Sync, renamed" });
  expect(kept()).not.toHaveProperty("zone");
  await act(async () => { lab.shared.rows = [row("sync", { ...older, host: me })]; lab.shared.tell(); });
  await open();
  await type("Title", "Mine");
  await press("Save");
  expect(kept()).toMatchObject({ title: "Mine", zone: "America/New_York", start: older.start });
});

it("shows whole days made in another zone on their own dates, and keeps them there when a teammate renames them", async () => {
  // 7 April in Kolkata, which is 2:30 PM on the 6th to 2:30 PM on the 7th in New York.
  const off = { title: "Sync", start: Date.UTC(2027, 3, 6, 18, 30), end: Date.UTC(2027, 3, 7, 18, 30), host: asha, zone: "Asia/Kolkata" };
  lab.shared.rows = [row("sync", off)];
  await show();
  expect(root.querySelector('.grid-allday [data-event="sync"]')).toBeTruthy();
  expect(root.querySelector('.grid-body [data-event="sync"]')).toBeNull();
  await open();
  expect([field("First day").value, field("Last day").value]).toEqual(["2027-04-07", "2027-04-07"]);
  await type("Title", "Holiday");
  await press("Save");
  expect(kept()).toMatchObject({ ...off, title: "Holiday" });
});
