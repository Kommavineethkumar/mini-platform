// @vitest-environment happy-dom
// A repeating event that meets people's days away: whoever made or leads it hears it on that date, and can move or leave out that one.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, ben, button, click, field, lab, me, need, press, root, row, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { mostAway, mostAwaySaid, readAway } from "../src/away";
import type { Person, ScheduleEvent } from "../src/model";
import { turnsId } from "../src/turns";

// Wednesday 7 February 2024, nine in the morning.
const on = (d: number, h = 0) => new Date(2024, 1, d, h).getTime();
const day = (d: number) => `2024-02-${String(d).padStart(2, "0")}`;
const [kim, lee, noor]: [Person, Person, Person] = [{ id: "u4", name: "Kim" }, { id: "u5", name: "Lee" }, { id: "u6", name: "Noor" }];
const all = [asha, ben, kim, lee, noor];
const gone = (p: Person, from: number, to: number) => ({ id: `k~${p.id}`, by: p.id, seq: 5, value: { from: day(from), to: day(to), name: p.name } });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); };
const card = (d: number) => need(root.querySelector<HTMLElement>(`[data-day="${day(d)}"] button[data-event="sync"]`), `the event on ${d}`);
const marked = (d: number) => card(d).getAttribute("aria-label") ?? "";
const dialog = () => document.querySelector<HTMLElement>('.mini-dialog[role="dialog"]');
const line = () => dialog()?.querySelector(".away-most") ?? null;
const series = () => lab.shared.get("sync")?.value as ScheduleEvent;
const SAID = "3 of 5 invited are away on Thu, Feb 8.";

beforeEach(() => {
  setUp(on(7, 9));
  lab.shared.rows = [row("sync", { title: "Sync", host: me, attendees: all, start: on(6, 12), end: on(6, 13), repeat: "daily" })];
  lab.away.rows = [gone(asha, 8, 8), gone(ben, 8, 9), gone(kim, 7, 8)];
});
afterEach(tearDown);

it("counts only those invited, each once, and only when several and at least half are away", () => {
  const away = readAway([...lab.away.rows, gone(me, 8, 8)] as never, { me, names: new Map() });
  const at = (attendees: Person[], d = 8, now = on(7)) => mostAway(away, { host: me, attendees, start: on(d, 12), end: on(d, 13) }, now);
  expect(at(all)).toEqual({ away: 3, of: 5 });
  expect(at([...all, asha, me])).toEqual({ away: 3, of: 5 });
  expect(at([asha, ben, lee, noor])).toEqual({ away: 2, of: 4 });
  expect(at([asha, ben, lee, noor, { id: "u7", name: "Ola" }])).toBeNull();
  expect(at([asha])).toBeNull();
  expect(at(all, 9)).toBeNull();
  expect(at(all, 8, on(8, 13))).toBeNull();
  expect(mostAwaySaid({ away: 2, of: 2 })).toBe("Everyone invited is away");
});

it("says it on that date and on no other, and leaves that day out, with a way back", async () => {
  lab.toast = vi.fn();
  await start();
  expect(marked(8)).toContain("3 of 5 invited are away");
  expect(marked(9)).not.toContain("invited");
  await click(card(9), "Friday's");
  expect(line()).toBeNull();
  await press("Cancel");
  await click(card(8), "Thursday's");
  expect(line()?.textContent).toContain(SAID);
  const was = series();
  await press("Leave out this day");
  expect(dialog()).toBeNull();
  expect(series()).toEqual({ ...was, skipped: [day(8)] });
  expect(root.querySelector(`[data-day="${day(8)}"] button[data-event="sync"]`)).toBeNull();
  await act(async () => { need(lab.onCommand, "command listener")({ name: "toast.action", args: { action: "Undo" } }); await new Promise((r) => setTimeout(r, 0)); });
  expect(series()).toEqual(was);
});

it("moves only that one: the form is that date's, with the keyboard on it, and the rest of the series stays", async () => {
  await start();
  await click(card(8), "Thursday's");
  await press("Move only this one");
  expect(field("Date").value).toBe(day(8));
  expect(document.activeElement).toBe(field("Date"));
  expect(button("Move only this one")).toBeUndefined();
  expect(line()?.textContent).toContain(SAID);
  await type("Date", day(10));
  expect(line()).toBeNull();
  await press("Save");
  expect(series().skipped).toEqual([day(8)]);
  expect(lab.shared.rows.filter((r) => r.id !== "sync").map((r) => (r.value as ScheduleEvent).start)).toEqual([on(10, 12)]);
});

it("asks before it leaves a day out when something typed would go with it, and says why when that is refused", async () => {
  await start();
  await click(card(8), "Thursday's");
  await type("Title", "Sync, short");
  await press("Leave out this day");
  expect(dialog()?.textContent).toContain("Delete only Thu, Feb 8");
  expect(lab.shared.update).not.toHaveBeenCalled();
  await press("Keep them");
  expect(field("Title").value).toBe("Sync, short");
  await type("Title", "Sync");
  lab.shared.update.mockRejectedValueOnce(new Error("The Portal said no."));
  await press("Leave out this day");
  expect(dialog()?.textContent).toContain("The Portal said no.");
  expect(button("Leave out this day")).toBeTruthy();
});

it("is for whoever made it or leads that time, and never for a viewer or a single event", async () => {
  lab.shared.rows = [row("sync", { title: "Sync", host: asha, attendees: [me, ben, kim], start: on(6, 12), end: on(6, 13), repeat: "daily" })];
  await start();
  expect(marked(8)).not.toContain("invited");
  await click(card(8), "Thursday's");
  expect(line()).toBeNull();
  await press("Cancel");
  // Asha leads on Tuesday, Ben on Wednesday and Rico on Thursday.
  await act(async () => { lab.talk.write([{ op: "set", id: turnsId("sync"), value: { name: "Asha", at: 0, orders: [{ key: "k1234567", start: on(6, 12), of: on(6, 12), first: 0, people: [asha, ben, me] }] } }], asha.id); });
  await settle();
  expect(marked(8)).toContain("you lead this one");
  expect(marked(8)).toContain("2 of 3 invited are away");
  await click(card(8), "Thursday's");
  expect(line()?.textContent).toContain("2 of 3 invited are away on Thu, Feb 8.");
  await press("Cancel");
  await act(async () => { lab.shared.rows = [row("sync", { title: "Sync", host: me, attendees: all, start: on(6, 12), end: on(6, 13), repeat: "daily" })]; lab.shared.readOnly = true; lab.shared.tell(); });
  expect(marked(8)).not.toContain("invited");
  await click(card(8), "Thursday's");
  expect(line()).toBeNull();
  await press("Close");
  await act(async () => { lab.shared.readOnly = false; lab.shared.rows = [row("sync", { title: "Sync", host: me, attendees: all, start: on(8, 12), end: on(8, 13) })]; lab.shared.tell(); });
  expect(marked(8)).not.toContain("invited");
});
