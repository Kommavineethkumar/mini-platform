// @vitest-environment happy-dom
// Say whether you are coming, in the whole app: the event's dialog and what the calendar shows of the answers.
import { CollabPermissionError } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, ben, button, buttons, click, lab, me, need, openFolds, press, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { dayKey, type ScheduleEvent } from "../src/model";
import { replyId, type Reply } from "../src/replies";

// Wednesday 7 February 2024, nine in the morning.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const DAY = dayKey(on(7, 12));
const MINE = replyId("a", DAY, me.id);
const says = (who: { id: string; name: string }, answer: Reply["answer"], o: Partial<Reply> = {}, by = who.id) => {
  const value = { answer, start: on(7, 12), of: on(7, 12), name: who.name, ...o };
  return { id: replyId("a", dayKey(value.start), who.id), value, seq: 5, by };
};
const planning = (o: Partial<ScheduleEvent> = {}) => row("a", { title: "Planning", host: asha, attendees: [me, ben], start: on(7, 12), end: on(7, 14), ...o });
const block = (title = "Planning") => need([...root.querySelectorAll<HTMLElement>(".ev")].find((e) => e.querySelector(".t")?.textContent === title), title);
const label = (title?: string) => block(title).querySelector(".ev-body")?.getAttribute("aria-label");
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const openEvent = async (title?: string) => { await click(block(title).querySelector<HTMLElement>(".ev-body"), "the event"); await openFolds(); };
const who = () => document.querySelector<HTMLElement>(".who");
const bar = () => need(who()?.querySelector<HTMLElement>('[role="toolbar"]'), "the answers");
const pressed = () => buttons(bar()).filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.textContent);
const groups = () => Object.fromEntries([...(who()?.querySelectorAll(".who-group") ?? [])].map((g) => [g.querySelector(".who-label")?.textContent?.trim().replace(/\s*\d+$/, ""), [...g.querySelectorAll("li")].map((l) => l.textContent)]));
const note = () => who()?.querySelector<HTMLInputElement>('[aria-label="Note with your answer"]');
const write = async (text: string) => { const n = need(note(), "the note"); await act(async () => { n.focus(); n.value = text; n.dispatchEvent(new Event("input", { bubbles: true })); }); };
const key = async (k: string, o: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o });
  await act(async () => { need(document.activeElement, "focus").dispatchEvent(e); await new Promise((r) => setTimeout(r, 0)); });
  return e;
};
const value = () => lab.replies.get(MINE)?.value as Reply | undefined;

beforeEach(() => { setUp(on(7, 9)); lab.shared.rows = [planning()]; });
afterEach(tearDown);

it("asks someone who was invited, on the calendar in words and in the dialog first", async () => {
  await start();
  expect(block().querySelector(".ev-ask")?.textContent).toBe("Are you coming?");
  expect(label()).toContain("you have not answered yet");
  await openEvent();
  expect(who()?.querySelector("h3")?.textContent).toBe("Are you coming?");
  expect(pressed()).toEqual([]);
  expect(bar().contains(document.activeElement)).toBe(true);
  expect(groups()).toEqual({ Coming: ["Asha · host"], "No answer yet": ["You", "Ben"] });
  expect(note()).toBeFalsy();

  await press("Coming", bar());
  expect(value()).toEqual({ answer: "yes", start: on(7, 12), of: on(7, 12), name: "Rico" });
  expect(pressed()).toEqual(["Coming"]);
  expect(groups()).toEqual({ Coming: ["Asha · host", "You"], "No answer yet": ["Ben"] });
  expect(block().querySelector(".ev-ask")).toBeNull();
  expect(block().querySelector(".ev-meta")?.textContent).toMatch(/^2 coming · Asha/);
  // The event itself was never written.
  expect(lab.shared.update).not.toHaveBeenCalled();
});

it("keeps a note with the answer: Enter or leaving the field saves it, the same answer keeps it, another one clears it", async () => {
  await start();
  await openEvent();
  await press("Coming", bar());
  await write("10 minutes late");
  await key("Enter");
  expect(value()).toMatchObject({ answer: "yes", note: "10 minutes late" });
  expect(document.querySelector('[role="dialog"]')).toBeTruthy();
  expect(groups().Coming).toEqual(["Asha · host", "You · 10 minutes late"]);
  expect(who()?.querySelector('[role="status"]')?.textContent).toBe("Note saved.");
  await write("20 minutes late");
  await press("Coming", bar());
  expect(value()?.note).toBe("20 minutes late");
  await write("x".repeat(90));
  await key("Enter");
  expect(who()?.textContent).toContain("Keep the note under 80 characters.");
  expect(value()?.note).toBe("20 minutes late");
  await press("Can’t", bar());
  expect(value()).toMatchObject({ answer: "no" });
  expect(value()).not.toHaveProperty("note");
});

it("is one stop for Tab, moved along with the arrow keys, and moving answers nothing", async () => {
  await start();
  await openEvent();
  expect(buttons(bar()).map((b) => b.tabIndex)).toEqual([0, -1, -1]);
  await act(async () => buttons(bar())[0]?.focus());
  await key("ArrowRight");
  expect(document.activeElement?.textContent).toBe("Maybe");
  await key("End");
  expect(document.activeElement?.textContent).toBe("Can’t");
  await key("ArrowRight");
  expect(document.activeElement?.textContent).toBe("Coming");
  await key("ArrowLeft");
  expect(document.activeElement?.textContent).toBe("Can’t");
  expect(buttons(bar()).map((b) => b.tabIndex)).toEqual([-1, -1, 0]);
  expect(lab.replies.batch).not.toHaveBeenCalled();
  // The Enter that opened the event, still held down, answers nothing.
  expect((await key("Enter", { repeat: true })).defaultPrevented).toBe(true);
  expect((await key("Enter")).defaultPrevented).toBe(false);
});

it("your own Can’t makes the event quieter and says so, and never hides it", async () => {
  lab.replies.rows = [says(me, "no"), says(ben, "yes")];
  await start();
  expect(block().classList.contains("cant")).toBe(true);
  expect(block().textContent).toContain("You can’t come");
  expect(label()).toContain("you can’t come");
  expect(label()).toContain("2 coming");
  await openEvent();
  // Nothing is owed, so the dialog opens where it always did.
  expect(document.activeElement).toBe(document.querySelector(".event-form input"));
});

it("an event that moved keeps the answer, says so, and the same answer settles it", async () => {
  lab.shared.rows = [planning({ start: on(8, 15), end: on(8, 17) })];
  lab.replies.rows = [says(me, "yes", { note: "Ten late" }), says(ben, "maybe")];
  await start();
  expect(block().querySelector(".ev-ask")?.textContent).toBe("Still coming?");
  await openEvent();
  expect(who()?.textContent).toContain("The time changed after you answered.");
  expect(groups().Maybe).toEqual(["Ben · before the time changed"]);
  await press("Coming", bar());
  expect(lab.replies.get(MINE)).toBeUndefined();
  expect(lab.replies.get(replyId("a", dayKey(on(8, 15)), me.id))?.value).toMatchObject({ answer: "yes", note: "Ten late", start: on(8, 15), of: on(8, 15) });
  expect(who()?.textContent).not.toContain("The time changed");
  expect(block().querySelector(".ev-ask")).toBeNull();
});

it("answers one day of a repeating event", async () => {
  lab.shared.rows = [planning({ repeat: "daily", start: on(5, 12), end: on(5, 14) })];
  await start();
  const days = () => [...root.querySelectorAll<HTMLElement>(".ev")].filter((e) => e.textContent?.includes("Planning"));
  const thursday = need(days().find((e) => e.closest(".col")?.querySelector(".ev") === e && e.querySelector(".ev-body")?.getAttribute("aria-label")?.includes("not answered")), "a day that is still ahead");
  const asking = () => days().filter((e) => e.querySelector(".ev-ask")).length;
  const before = asking();
  await click(thursday.querySelector<HTMLElement>(".ev-body"), "a day");
  expect(who()?.querySelector("h3")?.textContent).toMatch(/^Are you coming on .*Feb 7\?$/);
  await press("Can’t", bar());
  expect(value()).toMatchObject({ answer: "no", start: on(7, 12), of: on(5, 12) });
  expect(asking()).toBe(before - 1);
  expect(days().filter((e) => e.classList.contains("cant"))).toHaveLength(1);
});

it("someone who may only view reads the answers, is told why, and gets no control and no question", async () => {
  lab.replies.readOnly = lab.shared.readOnly = true;
  lab.replies.rows = [says(ben, "maybe", { note: "If the train runs" })];
  await start();
  expect(block().querySelector(".ev-ask")).toBeNull();
  await openEvent();
  expect(who()?.querySelector('[role="toolbar"]')).toBeNull();
  expect(note()).toBeFalsy();
  expect(who()?.textContent).toContain("Your role can see the answers here, but not give one.");
  expect(groups().Maybe).toEqual(["Ben · If the train runs"]);
});

it("a refused or failed answer is one plain sentence, and nothing looks answered", async () => {
  await start();
  await openEvent();
  lab.replies.batch.mockRejectedValueOnce(new CollabPermissionError("write", "viewer", "workspace", "no"));
  await press("Coming", bar());
  expect(who()?.textContent).toContain("Your role can see the answers here, but not give one.");
  expect(pressed()).toEqual([]);
  lab.replies.batch.mockRejectedValueOnce(new Error("The Portal is full."));
  await press("Coming", bar());
  expect(who()?.textContent).toContain("Your answer was not saved. The Portal is full.");
  await press("Coming", bar());
  expect(who()?.textContent).not.toContain("not saved");
  expect(pressed()).toEqual(["Coming"]);
});

it("answers that cannot be opened leave the schedule whole, and can be tried again", async () => {
  lab.repliesError = new Error("offline");
  await start();
  expect(block().querySelector(".ev-ask")).toBeNull();
  await openEvent();
  expect(who()?.textContent).toContain("Who is coming could not be loaded.");
  lab.repliesError = undefined;
  await press("Try again");
  expect(bar()).toBeTruthy();
});

it("an Only me event has none of this, and nothing about it is written", async () => {
  lab.shared.rows = [];
  lab.mine.rows = [row("p", { title: "Dentist", host: asha, attendees: [me, ben], start: on(7, 12), end: on(7, 14) })];
  await start();
  expect(block("Dentist").querySelector(".ev-ask")).toBeNull();
  await openEvent("Dentist");
  expect(document.querySelector('[role="dialog"]')).toBeTruthy();
  expect(who()).toBeNull();
  expect(lab.replies.batch).not.toHaveBeenCalled();
});

it("a personal workspace never opens the answers", async () => {
  lab.shared.scope.kind = "personal";
  await start();
  expect(block().querySelector(".ev-ask")).toBeNull();
  await openEvent();
  expect(who()).toBeNull();
  expect(lab.opened).not.toContain("schedule-replies");
});

it("an event that is over shows the answers and asks nothing", async () => {
  vi.setSystemTime(on(7, 18));
  lab.replies.rows = [says(ben, "yes")];
  await start();
  expect(block().querySelector(".ev-ask")).toBeNull();
  await openEvent();
  expect(who()?.querySelector("h3")?.textContent).toBe("Answers");
  expect(who()?.querySelector('[role="toolbar"]')).toBeNull();
  expect(groups()["No answer yet"]).toEqual(["You"]);
});

it("many people and long names stay behind one button, and an answer under someone else's id counts for nobody", async () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, name: `${"Long ".repeat(10)}${i}` }));
  lab.shared.rows = [planning({ attendees: [me, ben, ...many] })];
  lab.replies.rows = [says(ben, "no", {}, "u9"), { id: "broken", value: { answer: 7 }, seq: 6, by: "u3" }, ...many.map((p) => says(p, "yes"))];
  await start();
  await openEvent();
  expect(groups()["No answer yet"]).toEqual(["You", "Ben"]);
  const coming = () => need(who()?.querySelector(".who-group"), "Coming");
  expect(coming().querySelectorAll("li")).toHaveLength(13);
  await press("Show 19 more", coming());
  expect(coming().querySelectorAll("li")).toHaveLength(31);
  expect(document.activeElement).toBe(coming().querySelectorAll("li")[12]);
});

it("says once what someone else just answered, while the event is open", async () => {
  await start();
  await openEvent();
  await act(async () => lab.replies.write([{ op: "set", id: says(ben, "maybe").id, value: says(ben, "maybe").value }], ben.id));
  expect(groups().Maybe).toEqual(["Ben"]);
  expect(who()?.querySelector('[role="status"]')?.textContent).toBe("Ben: Maybe.");
});

it("removes this person's own answers once their event is gone or long past, and nobody else's", async () => {
  const gone = { ...says(me, "yes"), id: replyId("deleted", DAY, me.id) }, theirs = { ...says(ben, "yes"), id: replyId("deleted", DAY, ben.id) };
  lab.replies.rows = [says(me, "yes"), gone, theirs];
  await start();
  await vi.waitFor(() => expect(lab.replies.batch).toHaveBeenCalledTimes(1));
  expect(lab.replies.rows.map((r) => r.id).sort()).toEqual([MINE, theirs.id].sort());
});

it("Everyone’s day (Labs) shows each person's own answer in their column", async () => {
  lab.settings = { labsEveryonesDay: true, labsShareFree: true };
  lab.replies.rows = [says(ben, "no")];
  await start();
  await click([...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent === "Day"), "Day");
  await press("More");
  await click([...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((b) => b.textContent?.includes("Everyone’s day")), "Everyone's day");
  const column = (name: string) => need([...root.querySelectorAll(".together-col")].find((c) => c.getAttribute("aria-label") === name), name);
  expect(column("Ben").textContent).toContain("Can’t come");
  expect(column("Ben").querySelector(".ev.cant")).toBeTruthy();
  expect(column("Asha").textContent).not.toContain("Can’t come");
  expect(column("You").querySelector(".ask-mark")).toBeTruthy();
  expect(column("You").querySelector(".ev-body")?.getAttribute("aria-label")).toContain("you have not answered yet");
});

it("Month and Agenda say it too", async () => {
  await start();
  for (const [view, at] of [["Month", ".month-ev"], ["Agenda", ".row"]] as const) {
    await click([...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent === view), view);
    expect(need([...root.querySelectorAll(at)].find((e) => e.textContent?.includes("Planning")), view).textContent).toMatch(/you have not answered yet|Are you coming\?/);
  }
});

it("says when an agent gave somebody's answer", async () => {
  lab.replies.rows = [says(ben, "yes", { via: "Claude" }), says(asha, "maybe")];
  await start(); await openEvent();
  const lines = [...need(who(), "who is coming").querySelectorAll("li")].map((l) => l.textContent);
  expect(lines.find((l) => l?.includes("Ben"))).toContain("with Claude");
  expect(lines.find((l) => l?.includes("Asha"))).not.toContain("with ");
});

const lateBox = () => root.querySelector<HTMLElement>(".next .late");
const soon = (o: Partial<ScheduleEvent> = {}) => planning({ start: on(7, 9, 5), end: on(7, 10), ...o });
const SOON = { start: on(7, 9, 5), of: on(7, 9, 5) };

it("says in two presses that this person will be late, keeps their note, and takes it back", async () => {
  lab.shared.rows = [soon()];
  lab.replies.rows = [says(me, "maybe", { ...SOON, note: "From the train" })];
  await start();
  await press("I’ll be late", need(lateBox(), "the line"));
  expect(buttons(lateBox() as HTMLElement).map((b) => b.textContent)).toEqual(["5 min", "10 min", "15 min"]);
  expect(document.activeElement?.textContent).toBe("5 min");
  await press("10 min", lateBox() as HTMLElement);
  expect(value()).toEqual({ answer: "yes", ...SOON, name: "Rico", note: "From the train", late: 10 });
  expect(lateBox()?.textContent).toContain("You will be about 10 min late. The others see it.");
  expect(document.activeElement?.textContent).toBe("Take it back");

  // The same answer keeps it; Can’t clears it.
  await openFolds();
  await press("Take it back", lateBox() as HTMLElement);
  expect(value()).toEqual({ answer: "yes", ...SOON, name: "Rico", note: "From the train" });
  expect(document.activeElement?.textContent).toBe("I’ll be late");
});

it("shows who else is late on the card and beside their name, and not for an old time of the event", async () => {
  lab.shared.rows = [soon()];
  lab.replies.rows = [says(ben, "yes", { ...SOON, late: 15 })];
  await start();
  expect(lateBox()?.textContent).toContain("Ben will be about 15 min late.");
  await openEvent();
  expect(groups().Coming).toContain("Ben · about 15 min late");
  await act(async () => { lab.shared.rows = [soon({ start: on(7, 9, 8) })]; lab.shared.tell(); });
  expect(lateBox()?.textContent).not.toContain("Ben");
});

it("offers it to nobody who only reads, and on no event of one's own", async () => {
  lab.shared.rows = [soon()];
  lab.replies.readOnly = true;
  await start();
  expect(lateBox()).toBeNull();
  await act(async () => { lab.replies.readOnly = false; lab.shared.rows = [soon({ host: me, attendees: [] })]; lab.shared.tell(); });
  expect(lateBox()).toBeNull();
});
