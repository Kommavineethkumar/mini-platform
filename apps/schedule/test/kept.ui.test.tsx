// @vitest-environment happy-dom
// Time kept free of meetings, in the whole app: it is agreed on, changed and deleted, and everyone sees it and is told where it matters.
import { CollabConflictError, CollabPermissionError } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, ben, button, buttons, click, field, lab, me, need, press, root, row, setLabs, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import type { KeptTime, KeptValue } from "../src/kept";
import type { ScheduleEvent } from "../src/model";

// Wednesday 7 February 2024, nine in the morning.
const on = (d: number, h = 0) => new Date(2024, 1, d, h).getTime();
const day = (d: number) => `2024-02-${String(d).padStart(2, "0")}`;
const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); };
const thu = (o: Partial<KeptTime> = {}): KeptTime => ({ id: "t1", days: [4], from: 540, to: 720, zone, ...o });
const agreed = (times: KeptTime[], by = asha, seq = 5) => { lab.kept.rows = [{ id: "team", by: by.id, seq, value: { times, name: by.name } }]; };
const times = () => (lab.kept.get("team")?.value as KeptValue | undefined)?.times ?? [];
const theirs = (list: KeptTime[], by = asha) => act(async () => { lab.kept.write([{ op: "set", id: "team", value: { times: list, name: by.name } }], by.id); });
const dialog = () => document.querySelector<HTMLElement>('.mini-dialog[role="dialog"]');
const said = () => dialog()?.textContent ?? "";
const more = async (text: string) => { await press("More"); return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.includes(text)); };
const open = async (words = "Time without meetings") => click(await more(words), words);
const bands = () => [...root.querySelectorAll<HTMLElement>(".kept-band")].map((b) => [b.closest("[data-day]")?.getAttribute("data-day"), b.style.top, b.style.height, b.textContent]);
const banner = () => [...root.querySelectorAll(".notice")].map((n) => n.textContent).join(" ");
const save = () => press("Save for everyone in Team");
const pressed = () => buttons(need(document.querySelector(".kept-days"), "the days")).filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.getAttribute("aria-label"));

beforeEach(() => {
  setUp(on(7, 9));
  lab.shared.rows = [row("a", { title: "Planning", host: me, attendees: [asha, ben], start: on(7, 10), end: on(7, 11) })];
  // As the Portal does: a version that was not the one seen is refused.
  lab.kept.update.mockImplementation(async (id, value, o) => {
    if (o?.ifSeq !== undefined && o.ifSeq !== (lab.kept.get(id)?.seq ?? 0)) throw new CollabConflictError(lab.kept.get(id) as never);
    lab.kept.write([{ op: "set", id, value }]);
    return lab.kept.get(id) as never;
  });
});
afterEach(tearDown);

it("is agreed on with days, hours and a few words, and is in the week for everyone", async () => {
  await start();
  expect(bands()).toEqual([]);
  await open("Keep a time free of meetings");
  expect(said()).toContain("Everyone in Team sees this in the schedule, on their own clock");
  expect(said()).toContain("It is an agreement: meetings can still be planned then, and whoever does is told. Nobody is notified now.");
  // An empty form is no mistake until it is saved; then the keyboard goes to what is missing.
  expect(said()).not.toContain("Choose at least one day.");
  await save();
  expect(said()).toContain("Choose at least one day.");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Sunday");
  expect(lab.kept.update).not.toHaveBeenCalled();
  await press("Thursday");
  await press("Tuesday");
  await press("Tuesday");
  expect(pressed()).toEqual(["Thursday"]);
  await type("A few words (optional)", "Time to think");
  expect(said()).toContain("Every Thursday, 9 AM – 12 PM.");
  await save();
  expect(times()).toEqual([{ id: expect.any(String), days: [4], from: 540, to: 720, zone, words: "Time to think" }]);
  expect(lab.kept.update.mock.calls[0]?.[2]).toEqual({ ifSeq: 0 });
  expect(dialog()).toBeNull();
  expect(banner()).toContain("Everyone in Team can see that this time is kept free of meetings: every Thursday, 9 AM – 12 PM.");
  expect(bands()).toEqual([[day(8), "504px", "168px", "No meetingsTime to think"]]);
  expect(root.querySelector(`.col[data-day="${day(8)}"]`)?.getAttribute("aria-label")).toContain("no meetings 9 AM – 12 PM");
  // The band is behind the events and no Tab stop, so a press still starts an event there.
  expect(root.querySelector(".kept-band button, .kept-band [tabindex]")).toBeNull();
  expect(need(await more("Time without meetings"), "the row").textContent).toContain("Every Thursday, 9 AM – 12 PM");
});

it("is changed and deleted by anyone who can change the schedule, and one press brings it back", async () => {
  agreed([thu(), thu({ id: "t2", days: [5], words: "Quiet" })]);
  await start();
  await open();
  expect(said()).toContain("Last changed by Asha.");
  await press("Change Every Thursday, 9 AM – 12 PM");
  expect(pressed()).toEqual(["Thursday"]);
  await type("To", "11:00");
  await save();
  expect(times().map((t) => [t.id, t.to])).toEqual([["t1", 660], ["t2", 720]]);
  await open();
  await press("Delete Every Thursday, 9 – 11 AM");
  expect(times().map((t) => t.id)).toEqual(["t2"]);
  expect(said()).toContain("Deleted for everyone here.");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Change Every Friday, 9 AM – 12 PM");
  await press("Undo");
  expect(times().map((t) => t.id).sort()).toEqual(["t1", "t2"]);
  expect(said()).toContain("It is back.");
  await press("Delete Every Friday, 9 AM – 12 PM");
  await press("Delete Every Thursday, 9 – 11 AM");
  expect(said()).toContain("No time is kept free of meetings here.");
  expect(document.activeElement?.textContent).toContain("Add a time");
  await press("Done");
  expect(bands()).toEqual([]);
  expect(await more("Keep a time free of meetings")).toBeTruthy();
});

it("there are three at most", async () => {
  agreed([thu(), thu({ id: "t2", days: [5] }), thu({ id: "t3", days: [1] })]);
  await start();
  await open();
  expect(button("Add a time")?.disabled).toBe(true);
  expect(said()).toContain("3 times are the most there can be.");
});

it("of two people who change it at once the second is told who was first, keeps what was typed, and overwrites nothing", async () => {
  agreed([thu()]);
  await start();
  await open();
  await press("Add a time");
  await press("Friday");
  await type("A few words (optional)", "Mine");
  await theirs([thu({ to: 660 }), thu({ id: "t9", days: [1] })]);
  expect(said()).toContain("Asha changed the times a moment ago.");
  await save();
  expect(times().map((t) => t.id)).toEqual(["t1", "t9"]);
  expect(said()).toContain("This was not saved. Asha changed the times kept free a moment ago. Look at them as they are now, then try again.");
  expect(field("A few words (optional)").value).toBe("Mine");
  await save();
  expect(times().map((t) => [t.id.length > 2 ? "new" : t.id, t.to])).toEqual([["t9", 720], ["t1", 660], ["new", 720]]);
  expect(dialog()).toBeNull();
});

it("one that the Portal refuses in the same moment is told of the same way, and what is over it cannot be saved", async () => {
  await start();
  await open("Keep a time free of meetings");
  await press("Thursday");
  lab.kept.update.mockImplementationOnce(async () => { lab.kept.write([{ op: "set", id: "team", value: { times: [thu()], name: "Asha" } }], asha.id); throw new CollabConflictError(lab.kept.get("team") as never); });
  await save();
  expect(said()).toContain("Asha changed the times kept free a moment ago.");
  await save();
  expect(said()).toContain("Part of this is kept free already: Every Thursday, 9 AM – 12 PM. Change that one instead.");
  expect(times()).toHaveLength(1);
});

it("a viewer sees it and has nothing to change, and has no row while there is none", async () => {
  lab.kept.readOnly = true;
  await start();
  expect(await more("meetings")).toBeUndefined();
  await press("More");
  await theirs([thu({ words: "Deep work" })]);
  expect(bands()).toHaveLength(1);
  await open();
  expect(said()).toContain("Your role can see this, but not change it.");
  expect(said()).toContain("Deep work");
  expect(buttons(need(dialog(), "the dialog")).map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["Close", "Done"]);
});

it("a role that was taken away, being offline, and a room that does not open are said in plain words", async () => {
  await start();
  await open("Keep a time free of meetings");
  await press("Thursday");
  lab.kept.update.mockRejectedValueOnce(new CollabPermissionError("write", "viewer", "workspace", "no"));
  await save();
  expect(said()).toContain("This was not saved. Your role can no longer change what is shared here.");
  await act(async () => { lab.kept.status = "offline"; lab.kept.tell(); });
  expect(said()).toContain("You are offline. You can change this when you are back online.");
  expect(button("Save for everyone in Team")?.disabled).toBe(true);
  await act(async () => { need(dialog()?.querySelector("form"), "the form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(times()).toEqual([]);
});

it("a room that could not be opened is tried again from More", async () => {
  lab.keptError = new Error("no");
  agreed([thu()]);
  await start();
  lab.keptError = undefined;
  await click(await more("Retry time without meetings"), "retry");
  await settle();
  expect(bands()).toHaveLength(1);
});

it("on another clock it says whose, and the band is where it is here", async () => {
  const tokyo = zone !== "Asia/Tokyo" ? "Asia/Tokyo" : "Europe/Berlin";
  agreed([thu({ zone: tokyo })]);
  await start();
  await open();
  expect(said()).toContain(`On the clock in ${tokyo.split("/")[1]}. The next one for you:`);
  await press("Change Every Thursday, 9 AM – 12 PM");
  expect(said()).toContain(`the hours above are on the one in ${tokyo.split("/")[1]}`);
  await type("To", "11:00");
  await save();
  expect(times()[0]).toMatchObject({ zone: tokyo, from: 540, to: 660 });
});

it("the event form says it for a shared meeting, for the time it has, and stops nobody", async () => {
  agreed([thu({ words: "Deep work" })]);
  await start();
  await press("New event");
  const warned = () => dialog()?.querySelector(".suit-then")?.textContent ?? "";
  await type("Title", "Review");
  await type("Date", day(8));
  await type("Starts", "11:00");
  expect(warned()).toBe("Thu, Feb 8, 9 AM – 12 PM is kept free of meetings here: Deep work. You can still plan it.");
  await type("Starts", "13:00");
  expect(warned()).toBe("");
  await type("Starts", "10:00");
  expect(warned()).toContain("kept free of meetings");
  await press("Only me");
  expect(warned()).toBe("");
  await press("Everyone here");
  await press("Create event");
  expect(lab.shared.rows).toHaveLength(2);
});

const card = (id = "a") => need(root.querySelector<HTMLElement>(`button[data-event="${id}"]`), "the event");
const shift = async (key: string, id = "a") => { await act(async () => { card(id).dispatchEvent(new KeyboardEvent("keydown", { key, altKey: true, bubbles: true, cancelable: true })); }); await settle(); };
const dayNow = () => new Date((need(lab.shared.get("a"), "the event").value as ScheduleEvent).start).getDate();
/** Until the moving has rested: nothing jumps under a nudge with the keys. */
const rest = () => act(async () => { await new Promise((r) => setTimeout(r, 520)); });

it("an event moved onto it stays moved and says so, with Undo, and an Only me event says nothing", async () => {
  lab.toast = vi.fn();
  agreed([thu()]);
  lab.mine.rows = [row("own", { title: "Think", host: me, start: on(7, 15), end: on(7, 16) })];
  await start();
  await shift("ArrowRight");
  await rest();
  expect(banner()).toContain("Thu, Feb 8, 9 AM – 12 PM is kept free of meetings here.");
  expect(dayNow()).toBe(8);
  await act(async () => { need(lab.onCommand, "command listener")({ name: "toast.action", args: { action: "Undo" } }); await new Promise((r) => setTimeout(r, 0)); });
  expect(dayNow()).toBe(7);
  expect(banner()).not.toContain("kept free");
  lab.mine.rows = [row("own", { title: "Think", host: me, start: on(7, 10), end: on(7, 11) })];
  await act(async () => { lab.mine.tell(); });
  await shift("ArrowRight", "own"); await rest();
  expect(banner()).not.toContain("kept free");
});

it("Find a time leaves it out and says so, and asking which time suits marks it", async () => {
  agreed([thu({ days: [3, 4] })]);
  await start();
  await setLabs({ labsFindTime: true });
  await press("New event");
  await click(buttons().find((b) => b.textContent?.startsWith("More options")), "More options");
  await type("Title", "Review");
  await type("People", "Asha");
  await type("Date", day(8));
  const slots = () => [...document.querySelectorAll(".suit-slots button")].map((b) => b.textContent);
  expect(slots().slice(0, 2)).toEqual(["Tomorrow, 8 – 9 AM", "Tomorrow, 12 – 1 PM"]);
  expect(document.querySelector(".suit-by")?.textContent).toContain("the time kept free of meetings");
  await type("Starts", "10:00");
  await press("Ask which time suits");
  expect(dialog()?.querySelector(".which-clash")?.textContent).toContain("This is kept free of meetings here");
});

it("offering times to meet says that none are offered then", async () => {
  agreed([thu()]);
  await start();
  await open("Offer times to meet");
  await type("From", "11:00");
  await type("To", "13:00");
  expect(dialog()?.querySelector(".which-clash")?.textContent).toBe("Thu, Feb 8, 9 AM – 12 PM is kept free of meetings here. Times then are not offered.");
});

it("the Month says it in one line, the Agenda under its day, and a press opens it", async () => {
  agreed([thu({ days: [3] }), thu({ id: "t2", days: [5], words: "Quiet" })]);
  await start();
  const tab = (name: string) => click([...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((b) => b.textContent === name), name);
  await tab("Month");
  expect(root.querySelector(".kept-month")?.textContent).toBe("No meetings: every Wednesday, 9 AM – 12 PM; every Friday, 9 AM – 12 PM");
  await click(root.querySelector<HTMLElement>(".kept-month button"), "the line");
  expect(said()).toContain("Quiet");
  await press("Done");
  await tab("Agenda");
  // The day with an event has it. A day with nothing on it is not brought in by what is the same every week.
  expect([...root.querySelectorAll(".agenda-day")].map((g) => [g.getAttribute("data-day"), ...[...g.querySelectorAll(".day-says")].map((b) => b.textContent)])).toEqual([[day(7), "No meetings, 9 AM – 12 PM"]]);
});

it("everyone's day marks no open time in it", async () => {
  agreed([thu({ days: [3], from: 720, to: 1080 })]);
  await start();
  await setLabs({ labsEveryonesDay: true });
  await press("Day");
  await click(await more("Everyone’s day"), "Everyone's day");
  expect(root.querySelector(".together-line")?.textContent).toContain("No meetings, 12 – 6 PM.");
});

it("malformed times and a zone nobody knows draw nothing, and long words stay in their place", async () => {
  lab.kept.rows = [{ id: "team", by: asha.id, seq: 5, value: { times: [{ ...thu(), days: ["x"] }], name: "Asha" } }];
  await start();
  expect(bands()).toEqual([]);
  await theirs([thu({ zone: "Mars/Base" })]);
  expect(bands()).toEqual([]);
  await theirs([thu({ words: "W".repeat(40), to: 570 })]);
  expect(bands().map((b) => b[3])).toEqual(["No meetings"]);
});

it("a personal workspace has none of it, and opens no room", async () => {
  lab.shared.scope.kind = "personal";
  agreed([thu()]);
  await start();
  expect(lab.opened).not.toContain("schedule-kept");
  expect(bands()).toEqual([]);
  expect(await more("meetings")).toBeUndefined();
});

it("asks before a form that was filled in is lost to Escape, and not for one that was only opened", async () => {
  const pressEscape = () => act(async () => { need(document.activeElement, "focus").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await start();
  await open("Keep a time free of meetings");
  await pressEscape();
  expect(dialog()).toBeNull();
  await open("Keep a time free of meetings");
  field("A few words (optional)").focus();
  await type("A few words (optional)", "Back soon");
  await pressEscape();
  expect(document.body.textContent).toContain("Leave without saving?");
  await press("Keep editing");
  expect(field("A few words (optional)").value).toBe("Back soon");
  // As it was opened again: nothing to lose.
  await type("A few words (optional)", "");
  await pressEscape();
  expect(dialog()).toBeNull();
  expect(lab.kept.update).not.toHaveBeenCalled();
});
