// @vitest-environment happy-dom
// "After a meeting" (Labs, labsAfterwards) in the event's dialog: a follow-up, and sending what came of it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, ben, button, click, field, lab, me, press, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { bringKey } from "../src/bring";
import { doneId, stepId, taskId } from "../src/cameOfIt";
import type { ScheduleEvent } from "../src/model";
import { pointId } from "../src/talk";

// Wednesday 7 February 2024, three o'clock. The review was at ten.
const on = (d: number, h: number) => new Date(2024, 1, d, h).getTime();
const key = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const place = { event: "a", start: on(7, 10), of: on(7, 10) };
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); };
const openEvent = async (title: string) => { await click([...root.querySelectorAll<HTMLElement>(".ev-body")].find((e) => e.textContent?.includes(title)), title); await settle(); };
/** The buttons under the fields. */
const after = () => [...document.querySelectorAll(".known-row button")].map((b) => b.textContent?.trim());
const lists = () => [...lab.kv.entries()].filter(([k]) => k.startsWith("schedule.bring.v1/")).map(([, v]) => (v as { items: { title: string; day?: string }[] }).items);

beforeEach(() => {
  setUp(on(7, 15));
  lab.settings = { labsAfterwards: true, labsBring: true };
  lab.shared.rows = [row("a", { title: "Review", host: me, attendees: [asha, ben], start: on(7, 10), end: on(7, 11) }), row("b", { title: "Later", host: me, attendees: [asha], start: on(7, 16), end: on(7, 17) })];
  lab.talk.rows = [
    { id: pointId(key(1), asha.id), seq: 1, by: asha.id, value: { text: "Support hours", ...place, at: 1, name: "Asha" } },
    { id: stepId(key(2), asha.id), seq: 2, by: asha.id, value: { text: "Send the numbers", ...place, at: 2, name: "Asha", who: ben } },
  ];
});
afterEach(tearDown);

it("is there only once a meeting is over, and with the switch on", async () => {
  await start();
  await openEvent("Later");
  expect(after()).toEqual([]);
  await press("Cancel");
  await openEvent("Review");
  expect(after()).toEqual(["Plan a follow-up", "Send what came of it…"]);
  await act(async () => { lab.settings = {}; lab.onSettings?.({}); });
  expect(after()).toEqual(["Plan a follow-up"]);
});

it("opens the form for next week with what was left, makes nothing before Create event, and takes what was ready along", async () => {
  lab.kv.set(bringKey("team", "a"), { v: 1, items: [{ id: "x", title: "Launch plan", what: { kind: "view", app: "dev.mini.notes", view: "main", params: { noteId: "n1" } }, at: 1 }] });
  await start();
  await openEvent("Review");
  await press("Plan a follow-up");
  expect(field("Title").value).toBe("Follow-up: Review");
  expect(field("Date").value).toBe("2024-02-14");
  expect(field("Notes").value).toContain("- Send the numbers (Ben)");
  expect(field("Notes").value).toContain("Not reached:\n- Support hours");
  expect(lab.shared.update).not.toHaveBeenCalled();
  await press("Create event");
  await settle();
  expect(lab.shared.update).toHaveBeenCalledOnce();
  expect(lab.shared.update.mock.calls[0]?.[1] as ScheduleEvent).toMatchObject({ title: "Follow-up: Review", start: on(14, 10), attendees: [asha, ben] });
  expect(lists().map((l) => l.map((b) => b.title))).toEqual([["Launch plan"], ["Launch plan"]]);
});

it("sends what came of it, with the way back to that meeting, to the app the person picks", async () => {
  await start();
  await openEvent("Review");
  await press("Send what came of it…");
  expect(lab.sendIntent).toHaveBeenCalledExactlyOnceWith({ intent: "share.text", choose: true, data: { title: "Review", text: expect.stringContaining("Next steps\n- Send the numbers (Ben)"), back: { view: "main", params: { eventId: "a", day: "2024-02-07" } } } });
});

it("makes tasks of all its next steps with one press, and stops with the reason when the Board does not take one", async () => {
  const more = (n: number, text: string) => ({ id: stepId(key(n), asha.id), seq: n, by: asha.id, value: { text, ...place, at: n, name: "Asha", who: ben } });
  lab.talk.rows = [...lab.talk.rows, more(3, "Book the room"), more(4, "Ask legal"), { id: doneId(stepId(key(4), asha.id)), seq: 9, by: ben.id, value: { done: true, at: 9, name: "Ben" } }];
  lab.actions = [{ id: "teamboard.task.create.v1" }];
  const said: string[] = [];
  lab.toast = (text) => { said.push(text); };
  let left = 1;
  lab.call.mockImplementation(async (action, input) => { if (action !== "teamboard.task.create.v1") return {}; if (left-- <= 0) throw new Error("This board is closed."); return { task: { id: `t-${(input as { title: string }).title}` } }; });
  await start();
  await openEvent("Review");
  await vi.waitFor(() => expect(button("Make 2 tasks")).toBeTruthy());
  await press("Make 2 tasks");
  await vi.waitFor(() => expect(said).toHaveLength(1));
  expect(said[0]).toContain("1 next step is on the Board.");
  expect(said[0]).toContain("This board is closed.");
  expect(button("Make 2 tasks")).toBeFalsy();
  expect(lab.talk.get(taskId(stepId(key(2), asha.id)))?.value).toMatchObject({ state: "made", task: "t-Send the numbers" });
  expect(lab.talk.get(taskId(stepId(key(3), asha.id)))).toBeUndefined();
});

it("offers a follow-up of an Only me event, which stays with the person, and nothing to send", async () => {
  lab.mine.rows = [row("p", { title: "Dentist", host: me, attendees: [], start: on(7, 8), end: on(7, 9) })];
  await start();
  await openEvent("Dentist");
  expect(after()).toEqual(["Plan a follow-up"]);
  await press("Plan a follow-up");
  await press("Create event");
  await settle();
  expect(lab.shared.update).not.toHaveBeenCalled();
  expect(lab.mine.update).toHaveBeenCalledOnce();
});
