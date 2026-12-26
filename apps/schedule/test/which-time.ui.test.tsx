// @vitest-environment happy-dom
// Ask which time suits, in the whole app: asking from the event form, answering, choosing, and what is left when it is over.
import { CollabConflictError, CollabPermissionError } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, ben, button, buttons, click, field, lab, me, need, press, root, row, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import type { Person, ScheduleEvent } from "../src/model";
import { answersId, questionId, type Suit, type TimeAnswers, type TimeQuestion } from "../src/whichTime";

// Wednesday 7 February 2024, nine in the morning. The person here is Rico.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const HOUR = 3_600_000, Q = "11111111-2222-3333-4444-555555555555";
const T1 = on(8, 10), T2 = on(8, 15), T3 = on(9, 11);
const question = (o: Partial<TimeQuestion> = {}): TimeQuestion => ({ title: "Review", kind: "review", people: [me, ben], length: HOUR, starts: [T1, T2, T3], name: "Asha", ...o });
const asks = (by: Person, o: Partial<TimeQuestion> = {}, id = Q) => ({ id: questionId(id, by.id), value: question(o), seq: 3, by: by.id });
const says = (who: Person, choices: Record<number, Suit>, by = who.id) => ({ id: answersId(Q, who.id), value: { choices, name: who.name }, seq: 4, by });
const mineAsked = (o: Partial<TimeQuestion> = {}) => asks(me, { people: [asha, ben], name: "Rico", ...o });

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); };
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const line = () => root.querySelector<HTMLElement>(".which-line");
const marks = () => [...root.querySelectorAll<HTMLElement>(".ev.possible .ov-body")];
const time = (i: number) => need(document.querySelectorAll<HTMLElement>(".which-time")[i], `time ${i + 1}`);
const pressed = (i: number) => buttons(time(i)).filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.textContent);
const said = (i: number) => [...time(i).querySelectorAll(".which-who")].map((p) => p.textContent?.replace(/\s+/g, " ").trim());
const mine = () => (lab.which.get(answersId(Q, me.id))?.value as TimeAnswers | undefined)?.choices;
const made = () => lab.shared.get(Q)?.value as ScheduleEvent | undefined;
const change = (write: () => void) => act(async () => { write(); lab.which.tell(); lab.shared.tell(); await new Promise((r) => setTimeout(r, 0)); });
const key = async (k: string) => {
  await act(async () => { need(document.activeElement, "focus").dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 0)); });
};
const input = async (label: string, value: string) => {
  const el = need(document.querySelector<HTMLInputElement>(`[aria-label="${label}"]`), label);
  await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
};
const use = (i: number) => click(buttons(time(i)).find((b) => b.textContent === "Use this time"), "Use this time");
const announced = () => [...document.querySelectorAll('[role="status"], [aria-live]')].map((e) => e.textContent).join(" ");

beforeEach(() => setUp(on(7, 9)));
afterEach(tearDown);

const openForm = async () => {
  await press("New event");
  await type("Title", "Review");
};

it("asks from the event form, keeping what was typed, and adds no event", async () => {
  await start();
  await openForm();
  await click(buttons().find((b) => b.textContent?.startsWith("More options")), "More options");
  await type("People", "Asha, Ben");
  await press("Ask which time suits");
  expect(field("Title").value).toBe("Review");
  expect(field("People").value).toBe("Asha, Ben");
  expect(document.querySelectorAll('.which-offer input[type="date"]')).toHaveLength(3);
  await input("Time 1, date", "2024-02-08");
  await input("Time 1, starts", "10:00");
  await input("Time 2, date", "2024-02-08");
  await input("Time 2, starts", "15:00");
  await press("Remove time 3");
  expect(button("Remove time 1")).toBeFalsy(); // two is the least there is to choose between
  await press("Ask");
  expect(dialog()).toBeNull();
  const [entry] = lab.which.rows;
  expect(entry?.id).toMatch(/^q~[0-9a-f-]{36}~u1$/);
  expect(entry?.value).toMatchObject({ title: "Review", starts: [T1, T2], name: "Rico", people: [{ name: "Asha" }, { name: "Ben" }] });
  expect(lab.shared.update).not.toHaveBeenCalled();
  expect(line()?.textContent).toContain("You asked which time suits: Review · 0 of 2 answered");
  expect(marks().map((m) => m.getAttribute("aria-label"))).toEqual([expect.stringContaining("possible time, not an event yet, you asked which time suits"), expect.stringContaining("Review, ")]);
  expect(announced()).toContain("Asked which time suits for “Review”.");
});

it("goes back to the event form with everything as it was, and asks before throwing that away", async () => {
  await start();
  await openForm();
  await press("Ask which time suits");
  await type("Title", "Design review");
  await press("Back to the event");
  expect(field("Title").value).toBe("Design review");
  expect(button("Create event")).toBeTruthy();
  // It was typed, so Escape does not drop it without a word.
  await act(async () => { field("Title").focus(); });
  await key("Escape");
  expect(dialog()?.textContent).toContain("Discard unsaved changes to this event?");
  expect(lab.which.rows).toEqual([]);
});

it("says what is wrong with an offered time, adds up to five, and keeps the question when it cannot be sent", async () => {
  await start();
  await openForm();
  await press("Ask which time suits");
  await input("Time 1, date", "2024-02-01");
  expect(dialog()?.textContent).toContain("This time has passed.");
  await press("Ask");
  expect(lab.which.rows).toEqual([]);
  // The keyboard is on the field that is wrong, and the field says why.
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Time 1, date");
  expect(document.getElementById(document.activeElement?.getAttribute("aria-describedby") ?? "")?.textContent).toBe("This time has passed.");
  await input("Time 1, date", "2024-02-20");
  await press("Add a time");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Time 4, date");
  await press("Add a time");
  expect(button("Add a time")).toBeFalsy();
  await press("Remove time 5");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Time 4, date");
  lab.which.update.mockRejectedValueOnce(new Error("The connection dropped."));
  await press("Ask");
  expect(dialog()?.textContent).toContain("The question was not sent. The connection dropped.");
  await press("Ask");
  expect(dialog()).toBeNull();
  expect((lab.which.rows[0]?.value as TimeQuestion | undefined)?.starts).toHaveLength(4);
});

it("is not offered for a repeating or an Only me event, or when an event is edited", async () => {
  lab.shared.rows = [row("a", { title: "Planning", start: on(7, 12), end: on(7, 13) })];
  await start();
  await openForm();
  expect(button("Ask which time suits")).toBeTruthy();
  await press("Only me");
  expect(button("Ask which time suits")).toBeFalsy();
  await press("Cancel");
  await click(root.querySelector<HTMLElement>(".ev-body"), "the event");
  expect(button("Ask which time suits")).toBeFalsy();
});

it("lists what waits for this person, and one press per time answers it", async () => {
  lab.which.rows = [asks(asha), says(ben, { [T1]: "no", [T2]: "yes" })];
  await start();
  expect(line()?.textContent).toContain("Asha asks which time suits: Review");
  expect(marks()).toHaveLength(3);
  expect(marks()[0]?.textContent).toContain("Possible time · does it suit you?");
  await press("Answer: Review");
  expect(dialog()?.textContent).toContain("Best so far: ");
  expect(dialog()?.textContent).toContain("It works for Ben.");
  expect(dialog()?.textContent).toContain("Times are in your own time zone.");
  // Only the person who asked can choose or withdraw.
  expect(button("Use this time")).toBeFalsy();
  expect(button("Withdraw question")).toBeFalsy();

  await press("Works", time(1));
  await press("If need be", time(2));
  expect(mine()).toEqual({ [T2]: "yes", [T3]: "maybe" });
  expect(pressed(1)).toEqual(["Works"]);
  expect(said(1)).toEqual(["Works 2 You, Ben"]);
  expect(line()).toBeTruthy(); // one time is still to answer
  await press("Can’t", time(0));
  await press("Works", time(2)); // and it can be changed
  expect(mine()).toEqual({ [T1]: "no", [T2]: "yes", [T3]: "yes" });
  await press("Done");
  expect(line()).toBeNull();
  expect(marks().map((m) => m.textContent)).toEqual([expect.stringContaining("you said Can’t"), expect.stringContaining("you said Works"), expect.stringContaining("you said Works")]);
  // Nobody else's entry was touched, and no event was made.
  expect(lab.which.update.mock.calls.every(([id]) => id === answersId(Q, me.id))).toBe(true);
  expect(lab.shared.update).not.toHaveBeenCalled();
  // The answers are still a press away.
  await click(marks()[1], "a possible time");
  expect(pressed(1)).toEqual(["Works"]);
});

it("answers from the keyboard: one Tab stop for each time, arrows between the answers", async () => {
  lab.which.rows = [asks(asha)];
  await start();
  await press("Answer: Review");
  const stops = buttons(time(0)).filter((b) => b.tabIndex === 0);
  expect(stops.map((b) => b.textContent)).toEqual(["Works"]);
  await act(async () => { stops[0]?.focus(); });
  await key("ArrowRight");
  expect(document.activeElement?.textContent).toBe("If need be");
  await key("End");
  expect(document.activeElement?.textContent).toBe("Can’t");
  await key("ArrowRight");
  expect(document.activeElement?.textContent).toBe("Works");
  expect(mine()).toBeUndefined(); // moving is not answering
  expect(time(0).querySelector('[role="toolbar"]')?.getAttribute("aria-labelledby")).toBe(time(0).querySelector("h3")?.id);
});

it("keeps the answers there were when one cannot be saved, and says so", async () => {
  lab.which.rows = [asks(asha), says(me, { [T1]: "yes" })];
  await start();
  await press("Answer: Review");
  lab.which.update.mockRejectedValueOnce(Object.assign(Object.create(CollabPermissionError.prototype), { code: "collab_permission", message: "role" }));
  await press("Can’t", time(0));
  expect(pressed(0)).toEqual(["Works"]);
  expect(dialog()?.textContent).toContain("Your role can no longer change this schedule, so nothing was saved.");
  await press("Can’t", time(0));
  expect(pressed(0)).toEqual(["Can’t"]);
  expect(dialog()?.textContent).not.toContain("nothing was saved");
});

it("shows the person who asked who said what, and the chosen time becomes the event with everybody on it", async () => {
  lab.which.rows = [mineAsked(), says(asha, { [T1]: "yes", [T2]: "yes", [T3]: "no" }), says(ben, { [T1]: "no", [T2]: "yes", [T3]: "maybe" })];
  await start();
  expect(line()?.textContent).toContain("everyone has answered");
  await act(async () => { need(button("Choose a time: Review"), "the line's button").focus(); });
  await press("Choose a time: Review");
  expect(document.querySelector(".which-best")?.textContent).toMatch(/^Best: .*3.*It works for everyone\.$/);
  expect(time(1).textContent).toContain("Best");
  expect([said(0), said(1), said(2)]).toEqual([["Works 1: Asha", "Can’t 1: Ben"], ["Works 2: Asha, Ben"], ["If need be 1: Ben", "Can’t 1: Asha"]].map((g) => g.map((s) => s.replace(":", ""))));
  expect(document.querySelector('.which [role="toolbar"]')).toBeNull(); // the asker's own times suit them
  await use(1);
  expect(made()).toEqual({ title: "Review", kind: "review", start: T2, end: T2 + HOUR, host: me, attendees: [asha, ben] });
  expect(lab.shared.update).toHaveBeenCalledWith(Q, expect.anything(), { ifSeq: 0 });
  // The question is over; what the others said is still theirs, and nothing was written for them.
  expect(lab.which.rows.map((r) => [r.id, r.by])).toEqual([[answersId(Q, "u2"), "u2"], [answersId(Q, "u3"), "u3"]]);
  expect(lab.replies.rows).toEqual([]);
  expect([dialog(), line(), marks().length]).toEqual([null, null, 0]);
  expect(announced()).toContain("Added “Review”");
  const block = need(root.querySelector<HTMLElement>(".ev .ev-body"), "the event");
  expect(block.getAttribute("aria-label")).toContain("3 coming");
  expect(document.activeElement).toBe(block);
});

it("counts nobody as coming who said if need be, and asks them", async () => {
  lab.shared.rows = [row(Q, { title: "Review", host: asha, attendees: [me, ben], start: T2, end: T2 + HOUR })];
  lab.which.rows = [says(me, { [T2]: "maybe" }), says(ben, { [T2]: "yes" })];
  await start();
  const label = () => root.querySelector(".ev-body")?.getAttribute("aria-label");
  expect(label()).toContain("you have not answered yet");
  expect(label()).toContain("2 coming"); // Asha, who hosts, and Ben, who said it works
  await click(root.querySelector<HTMLElement>(".ev-body"), "the event");
  const who = need(document.querySelector<HTMLElement>(".who"), "who is coming");
  expect(who.textContent).toContain("Ben");
  await press("Can’t", who);
  // Their own answer to the event is what counts from now on.
  expect(lab.replies.rows).toHaveLength(1);
  expect(label()).not.toContain("you have not answered yet");
});

it("says who is busy before it makes the event, and takes a second yes", async () => {
  lab.which.rows = [mineAsked(), says(asha, { [T1]: "yes" })];
  lab.shared.rows = [row("a", { title: "Planning", host: ben, attendees: [asha], start: T1, end: T1 + HOUR })];
  await start();
  await press("See answers: Review");
  expect(time(0).querySelector(".which-clash")?.textContent).toContain("Asha");
  await use(0);
  expect(made()).toBeUndefined();
  expect(time(0).textContent).toContain("Use this time anyway?");
  expect(document.activeElement?.textContent).toBe("Not now");
  await press("Not now");
  expect(document.activeElement?.textContent).toBe("Use this time");
  await use(0);
  await press("Use it anyway");
  expect(made()?.start).toBe(T1);
});

it("makes one event, however often it is tried or from how many windows", async () => {
  lab.which.rows = [mineAsked()];
  await start();
  await press("See answers: Review");
  lab.shared.update.mockRejectedValueOnce(new Error("The connection dropped."));
  await use(0);
  expect(dialog()?.textContent).toContain("The connection dropped.");
  expect(lab.which.rows).toHaveLength(1); // still open, to try again
  // Another window of theirs chose the second time a moment ago; this one hears of it only from the refusal.
  lab.shared.update.mockImplementationOnce(async () => {
    lab.shared.rows = [row(Q, { title: "Review", attendees: [asha, ben], start: T2, end: T2 + HOUR })];
    throw new CollabConflictError(lab.shared.get(Q) as never);
  });
  await use(0);
  expect(lab.shared.rows).toHaveLength(1);
  expect(made()?.start).toBe(T2);
  expect(dialog()).toBeNull();
  expect(lab.which.rows).toEqual([]);
});

it("still counts as over when only the clearing up fails, and clears up the next time", async () => {
  lab.which.rows = [mineAsked()];
  await start();
  await press("See answers: Review");
  lab.which.remove.mockRejectedValueOnce(new Error("offline"));
  await use(0);
  expect([made()?.start, dialog(), line(), marks().length]).toEqual([T1, null, null, 0]);
  expect(lab.which.rows).toHaveLength(1);
  await act(() => render(null, root));
  await start();
  expect(lab.which.rows).toEqual([]);
  expect(lab.shared.rows).toHaveLength(1);
});

it("tells someone with the question open that a time was chosen, or that it was withdrawn", async () => {
  lab.which.rows = [asks(asha)];
  await start();
  await press("Answer: Review");
  await change(() => { lab.shared.rows = [row(Q, { title: "Review", host: asha, attendees: [me, ben], start: T3, end: T3 + HOUR })]; lab.which.rows = []; });
  expect(dialog()?.textContent).toContain("Asha chose a time: ");
  expect(dialog()?.textContent).toContain("It is on the schedule now.");
  await press("Close", need(document.querySelector<HTMLElement>('[role="dialog"]'), "the dialog"));
  expect([line(), marks().length]).toEqual([null, 0]);

  await change(() => { lab.shared.rows = []; lab.which.rows = [asks(asha)]; });
  await press("Answer: Review");
  await change(() => { lab.which.rows = []; });
  expect(dialog()?.textContent).toContain("This question is no longer open.");
});

it("withdraws after a second yes, and nothing is added", async () => {
  lab.which.rows = [mineAsked(), says(ben, { [T1]: "yes" })];
  await start();
  await press("See answers: Review");
  await press("Withdraw question");
  expect(document.activeElement?.textContent).toBe("Keep it");
  await press("Keep it");
  expect(document.activeElement?.textContent).toContain("Withdraw question");
  await press("Withdraw question");
  await press("Withdraw");
  expect(lab.which.rows.map((r) => r.by)).toEqual(["u3"]);
  expect([dialog(), line(), marks().length]).toEqual([null, null, 0]);
  expect(lab.shared.update).not.toHaveBeenCalled();
});

it("a viewer reads the answers and is asked nothing", async () => {
  lab.shared.readOnly = true;
  lab.which.readOnly = true;
  lab.which.rows = [asks(asha), says(ben, { [T1]: "yes" })];
  await start();
  expect(line()).toBeNull();
  expect(marks()).toHaveLength(3);
  expect(marks()[0]?.textContent).not.toContain("does it suit you?");
  await click(marks()[0], "a possible time");
  expect(said(0)).toEqual(["Works 1 Ben"]);
  expect(document.querySelector('.which [role="toolbar"]')).toBeNull();
  expect(dialog()?.textContent).toContain("Your role can see the answers here, but not give one.");
});

it("has nothing of this in a personal workspace", async () => {
  lab.shared.scope.kind = "personal";
  await start();
  expect(lab.opened).not.toContain("schedule-which-time");
  await openForm();
  expect(button("Ask which time suits")).toBeFalsy();
  expect([line(), marks().length]).toEqual([null, 0]);
});

it("closes the room of another workspace unread, and tries again after one that would not open", async () => {
  lab.which.scope.key = "another";
  lab.which.rows = [asks(asha)];
  await start();
  expect(lab.which.close).toHaveBeenCalled();
  expect([line(), marks().length]).toEqual([null, 0]);

  await act(() => render(null, root));
  lab.which.scope.key = "team";
  lab.whichError = new Error("no");
  await start();
  expect(line()?.textContent).toContain("Questions about which time suits could not be loaded.");
  lab.whichError = undefined;
  await press("Try again");
  expect(line()?.textContent).toContain("Asha asks which time suits");
});

it("shows in Month and Agenda too, and a search looks at them", async () => {
  lab.which.rows = [asks(asha)];
  await start();
  await press("Month");
  expect(root.querySelectorAll(".month-ev.possible")).toHaveLength(3);
  expect(need(button("Answer: Review"), "the line")).toBeTruthy();
  await press("Agenda");
  expect(root.querySelectorAll(".row.possible")).toHaveLength(3);
  await click(root.querySelector<HTMLElement>(".row.possible button"), "a possible time");
  expect(dialog()?.textContent).toContain("Asha asks which time suits");
});

it("stays whole with many people, long names and more questions than there is room for", async () => {
  const long = "Aleksandra-Konstantinovna Featherstonehaugh-Montgomery the Third", crowd = Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, name: `${long.slice(0, 70)} ${i}` }));
  lab.which.rows = [
    asks(asha, { people: [me, ...crowd], title: "A".repeat(120) }),
    ...crowd.map((p) => says(p, { [T1]: "yes", [T2]: "no" })),
    ...Array.from({ length: 5 }, (_, i) => asks(ben, { title: `Other ${i}`, starts: [T1 + i * 60_000, T3], people: [] }, `99999999-0000-${i}`)),
  ];
  await start();
  expect(line()?.querySelectorAll("li")).toHaveLength(3);
  await press("4 more");
  expect(line()?.querySelectorAll("li")).toHaveLength(6);
  expect(document.activeElement?.closest("li")).toBe(line()?.querySelectorAll("li")[2]);
  await press(`Answer: ${"A".repeat(120)}`);
  expect(said(0)[0]).toMatch(/^Works 30 .* and 22 more$/);
  await press("Show every name");
  expect(said(0)[0]).toContain("29");
});
