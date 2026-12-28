// @vitest-environment happy-dom
// "After a meeting" (Labs, labsAfterwards) in the event's dialog: a follow-up, and sending what came of it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, ben, button, click, field, lab, me, openFolds, press, root, row, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { bringKey } from "../src/bring";
import { doneId, stepId, taskId } from "../src/cameOfIt";
import type { ScheduleEvent } from "../src/model";
import { followId, pointId } from "../src/talk";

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

it("opens the form for next week, makes nothing before Create event, and takes what was ready along", async () => {
  lab.kv.set(bringKey("team", "a"), { v: 1, items: [{ id: "x", title: "Launch plan", what: { kind: "view", app: "dev.mini.notes", view: "main", params: { noteId: "n1" } }, at: 1 }] });
  await start();
  await openEvent("Review");
  await press("Plan a follow-up");
  expect(field("Title").value).toBe("Follow-up: Review");
  expect(field("Date").value).toBe("2024-02-14");
  expect(field("Notes").value).toBe("Follows the meeting on Wed, Feb 7.");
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

it("puts all its next steps on the Board with one press, and stops with the reason when the Board does not take one", async () => {
  const more = (n: number, text: string) => ({ id: stepId(key(n), asha.id), seq: n, by: asha.id, value: { text, ...place, at: n, name: "Asha", who: ben } });
  lab.talk.rows = [...lab.talk.rows, more(3, "Book the room"), more(4, "Ask legal"), { id: doneId(stepId(key(4), asha.id)), seq: 9, by: ben.id, value: { done: true, at: 9, name: "Ben" } }];
  lab.actions = [{ id: "teamboard.task.create.v1" }];
  lab.settings = {};
  const said: string[] = [];
  lab.toast = (text) => { said.push(text); };
  let left = 1;
  lab.call.mockImplementation(async (action, input) => { if (action !== "teamboard.task.create.v1") return {}; if (left-- <= 0) throw new Error("This board is closed."); return { task: { id: `t-${(input as { title: string }).title}` } }; });
  await start();
  await openEvent("Review");
  await vi.waitFor(() => expect(button("Put 2 next steps on the Board")).toBeTruthy());
  await press("Put 2 next steps on the Board");
  await vi.waitFor(() => expect(said).toHaveLength(1));
  expect(said[0]).toContain("1 next step is on the Board.");
  expect(said[0]).toContain("This board is closed.");
  expect(button("Put 2 next steps on the Board")).toBeFalsy();
  expect(button("Put 1 next step on the Board")).toBeTruthy();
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
  // Nothing of it is said in the room everyone reads.
  expect(lab.talk.rows.filter((r) => r.id.startsWith("f~"))).toEqual([]);
});

it("offers nothing for the Board to somebody who only reads here, nor where there is no Board", async () => {
  await start();
  await openEvent("Review");
  await settle();
  expect(after().filter((b) => b?.includes("on the Board"))).toEqual([]);
  await press("Cancel");
  lab.actions = [{ id: "teamboard.task.create.v1" }];
  lab.talk.readOnly = true;
  lab.shared.readOnly = true;
  await act(async () => { render(null, root); });
  await start();
  await openEvent("Review");
  await settle();
  expect(after().filter((b) => b?.includes("on the Board"))).toEqual([]);
});

it("makes the follow-up one family with its meeting: what that left is there, and everyone sees which goes on from which", async () => {
  lab.settings = {};
  await start();
  await openEvent("Review");
  await press("Plan a follow-up");
  await press("Create event");
  await settle();
  const id = String(lab.shared.update.mock.calls[0]?.[0]);
  expect(lab.talk.get(followId(id))?.value).toEqual(place);
  // As a teammate has it, with nothing kept on this device about where the event came from.
  lab.kv.clear();
  await act(async () => { render(null, root); });
  await start();
  await openEvent("Review");
  expect(document.body.textContent).toContain("It goes on:");
  expect(after()).toEqual([]);
  await click([...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Wed, Feb 14")), "the follow-up");
  await settle();
  await openFolds();
  await settle();
  expect(document.querySelector(".origin-open, .origin")?.textContent).toContain("Follow-up to Review, Wed, Feb 7");
  expect(document.querySelector(".talk-steps h4")?.textContent).toBe("Since last time: 1 still open");
  expect(document.querySelector(".talk-step-words")?.textContent).toBe("Send the numbers · Ben");
  expect(button("Bring 1 point from last time")).toBeTruthy();
});

const closed = () => vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
const familyRows = () => lab.talk.rows.filter((r) => r.id.startsWith("f~"));

it("is made all the same when what there is to talk about could not be loaded, before or while it is saved", async () => {
  lab.talkError = new Error("no");
  await start();
  await openEvent("Review");
  await press("Plan a follow-up");
  await press("Create event");
  await closed();
  expect(lab.shared.rows.some((r) => (r.value as ScheduleEvent).title === "Follow-up: Review")).toBe(true);
  expect(root.textContent).toContain("Its next steps stayed with the meeting before.");
  // It stops being there while the form waits for it.
  await act(async () => { render(null, root); });
  lab.talkError = undefined;
  lab.talk.status = "loading";
  await start();
  await openEvent("Later");
  await act(async () => { vi.setSystemTime(on(7, 18)); });
  await press("Cancel");
  await openEvent("Later");
  await press("Plan a follow-up");
  await press("Create event");
  await settle();
  expect(document.querySelector('[role="dialog"]')).toBeTruthy();
  await act(async () => { lab.talk.status = "access-removed"; lab.talk.tell(); });
  await closed();
});

it("made offline, is still one family with its meeting once it is sent", async () => {
  await start();
  await openEvent("Review");
  await press("Plan a follow-up");
  lab.shared.update.mockImplementationOnce(async (id, value) => { const r = { id, value, seq: 100.5, pending: true as const }; lab.shared.rows = [...lab.shared.rows, r]; lab.shared.tell(); return r; });
  await act(async () => { lab.shared.status = lab.talk.status = "offline"; lab.shared.tell(); lab.talk.tell(); });
  await press("Create event");
  await vi.waitFor(() => expect(document.body.textContent).toContain("The event is queued for syncing and has not been confirmed."));
  const id = String(lab.shared.update.mock.calls[0]?.[0]);
  expect(familyRows().map((r) => [r.id, r.value])).toEqual([[followId(id), place]]);
  // Pressed again, nothing is written twice.
  const writes = lab.talk.batch.mock.calls.length;
  await press("Create event");
  await settle();
  expect([lab.talk.batch.mock.calls.length, familyRows().length]).toEqual([writes, 1]);
});

it("turned into an Only me event, has the next steps in its notes", async () => {
  await start();
  await openEvent("Review");
  await press("Plan a follow-up");
  const plain = "Follows the meeting on Wed, Feb 7.", full = `${plain}\n\nNext steps from it:\n- Send the numbers (Ben)\n\nNot reached:\n- Support hours`;
  await press("Only me");
  expect(field("Notes").value).toBe(full);
  // Everyone finds them in the event itself, so nothing is copied for them.
  await press("Everyone here");
  expect(field("Notes").value).toBe(plain);
  await press("Only me");
  await press("Create event");
  await closed();
  expect(lab.mine.update.mock.calls[0]?.[1]).toMatchObject({ notes: full });
  expect(familyRows()).toEqual([]);
});

it("keeps what somebody wrote in its notes when it turns into an Only me event", async () => {
  await start();
  await openEvent("Review");
  await press("Plan a follow-up");
  await type("Notes", "My own words");
  await press("Only me");
  expect(field("Notes").value).toBe("My own words");
});
