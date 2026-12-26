// @vitest-environment happy-dom
// What to talk about, in the whole app: the event's dialog, the quiet count in the Agenda, and a date that is changed alone.
import { CollabError, CollabPermissionError } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, ben, button, buttons, click, handOver, lab, me, need, openFolds, press, root, row, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import type { Person, ScheduleEvent } from "../src/model";
import { placeId, pointId, tickId, type Point } from "../src/talk";

// Wednesday 7 February 2024, nine in the morning.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const key = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const pid = (n: number, who: Person = me) => pointId(key(n), who.id);
const point = (n: number, o: Partial<Point> = {}, who: Person = me) =>
  ({ id: pid(n, who), seq: n, by: who.id, value: { text: `Point ${n}`, event: "a", start: on(7, 12), of: on(7, 12), at: n * 1000, name: who.name, ...o } });
const planning = (o: Partial<ScheduleEvent> = {}) => row("a", { title: "Planning", host: asha, attendees: [me, ben], start: on(7, 12), end: on(7, 14), ...o });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); };
const openEvent = async (title = "Planning") => { await click([...root.querySelectorAll<HTMLElement>(".ev")].find((e) => e.querySelector(".t")?.textContent === title)?.querySelector<HTMLElement>(".ev-body"), "the event"); await openFolds(); };
const talk = () => need(document.querySelector<HTMLElement>(".talk"), "what to talk about");
const rows = () => [...document.querySelectorAll<HTMLElement>(".talk-row")];
const words = () => rows().map((r) => r.querySelector(".mini-check, .talk-read")?.textContent?.replace(/\s+/g, " "));
const box = (i: number) => need(rows()[i]?.querySelector<HTMLInputElement>('input[type="checkbox"]'), `point ${i + 1}`);
const area = () => document.querySelector<HTMLTextAreaElement>(".talk-add textarea");
const said = () => talk().querySelector('[role="status"]')?.textContent;
const fill = async (el: HTMLInputElement | HTMLTextAreaElement | null | undefined, text: string) => { const f = need(el, "the field"); await act(async () => { f.focus(); f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); }); };
const keyDown = async (k: string, o: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o });
  await act(async () => { need(document.activeElement, "focus").dispatchEvent(e); await new Promise((r) => setTimeout(r, 0)); });
};
const focus = (el: HTMLElement) => act(async () => el.focus());
const menu = async (i: number, item: string) => {
  const more = need(rows()[i]?.querySelector<HTMLElement>('button[aria-haspopup="menu"]'), "More");
  await focus(more);
  await click(more, "More");
  await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.querySelector(".t")?.textContent === item), item);
};
const theirs = (ops: Parameters<typeof lab.talk.write>[0], by = ben.id) => act(async () => lab.talk.write(ops, by));
const dialog = () => document.querySelector('[role="dialog"]');

beforeEach(() => { setUp(on(7, 9)); lab.shared.rows = [planning()]; });
afterEach(tearDown);

it("is one quiet line until there is a point, and the form still opens on the title", async () => {
  await start();
  await openEvent();
  expect(talk().querySelector("h3")).toBeNull();
  expect(buttons(talk()).map((b) => b.textContent)).toEqual(["Add something to talk about"]);
  expect(area()).toBeNull();

  await press("Add something to talk about");
  expect(document.activeElement).toBe(area());
  await fill(area(), "Budget for March");
  await keyDown("Enter");
  expect(words()).toEqual(["Budget for March · You"]);
  expect(talk().querySelector("h3")?.textContent).toBe("What to talk about");
  // The field is ready for the next one, and the dialog and its event were left alone.
  expect(area()?.value).toBe("");
  expect(document.activeElement).toBe(area());
  expect(said()).toBe("Added 1 point.");
  expect(lab.talk.rows[0]?.value).toMatchObject({ text: "Budget for March", event: "a", start: on(7, 12), of: on(7, 12), name: "Rico" });
  expect(lab.shared.update).not.toHaveBeenCalled();

  // Escape leaves the field, then the dialog.
  await fill(area(), "Half a thought");
  await keyDown("Escape");
  expect(dialog()).toBeTruthy();
  expect(area()).toBeNull();
  expect(document.activeElement?.textContent).toBe("Add a point");
  await keyDown("Escape");
  await vi.waitFor(() => expect(dialog()).toBeNull());
  // What was typed and not added is still there.
  await openEvent();
  expect(area()?.value).toBe("Half a thought");
});

it("adds pasted lines as points, in order, and keeps what does not fit in the field", async () => {
  await start();
  await openEvent();
  await press("Add something to talk about");
  await fill(area(), "- One\n- Two\n\n- Three");
  await press("Add 3 points");
  expect(words()).toEqual(["One · You", "Two · You", "Three · You"]);
  expect(lab.talk.batch).toHaveBeenCalledTimes(1);
  await fill(area(), Array.from({ length: 23 }, (_, i) => `Line ${i + 1}`).join("\n"));
  await keyDown("Enter");
  expect(rows()).toHaveLength(23);
  expect(area()?.value).toBe("Line 21\nLine 22\nLine 23");
  expect(said()).toBe("Added 20 points. 3 lines are still in the field.");
  // A line that is too long is said, and nothing is added or lost.
  await fill(area(), `Short\n${"x".repeat(201)}`);
  await keyDown("Enter");
  expect(rows()).toHaveLength(23);
  expect(talk().textContent).toContain("Line 2 is too long. Keep each point under 200 characters.");
  expect(area()?.value).toContain("Short");
});

it("says when a meeting is full", async () => {
  lab.talk.rows = Array.from({ length: 40 }, (_, i) => point(i + 1));
  await start();
  await openEvent();
  expect(button("Add a point")).toBeUndefined();
  expect(talk().textContent).toContain("This is as many points as one meeting holds.");
});

it("adds what fits, and keeps the rest in sight", async () => {
  lab.talk.rows = Array.from({ length: 38 }, (_, i) => point(i + 1));
  await start();
  await openEvent();
  await press("Add a point");
  await fill(area(), "One\nTwo\nThree");
  await keyDown("Enter");
  expect(rows()).toHaveLength(40);
  expect(area()?.value).toBe("Three");
  expect(said()).toBe("Added 2 points. One meeting holds 40, so 1 line is still in the field.");
  await keyDown("Enter");
  expect(rows()).toHaveLength(40);
  expect(area()?.value).toBe("Three");
});

it("shows long words whole, keeps the button's name short, and lets every text have its own direction", async () => {
  const long = "Donaudampfschifffahrtsgesellschaft".repeat(5);
  lab.talk.rows = [point(1, { text: long })];
  await start();
  await openEvent();
  expect(rows()[0]?.querySelector("bdi.talk-text")?.textContent).toBe(long);
  expect(need(rows()[0]?.querySelector("button"), "More").getAttribute("aria-label")?.length).toBeLessThan(90);
});

it("shows what others add and tick off at once, and lets anyone tick any point", async () => {
  await start();
  await openEvent();
  await theirs([{ op: "set", id: pid(1, ben), value: point(1, { text: "Hiring" }, ben).value }]);
  expect(words()).toEqual(["Hiring · Ben"]);
  expect(said()).toBe("Ben added “Hiring”.");
  await click(box(0), "the tick");
  expect(lab.talk.get(tickId(pid(1, ben)))?.value).toEqual({ done: true });
  expect(box(0).checked).toBe(true);
  // The words are the author's: ticking wrote nothing over them.
  expect(lab.talk.get(pid(1, ben))?.by).toBe(ben.id);
  await click(box(0), "the tick");
  expect(lab.talk.get(tickId(pid(1, ben)))).toBeUndefined();
  await theirs([{ op: "set", id: tickId(pid(1, ben)), value: { done: true } }]);
  expect(box(0).checked).toBe(true);
  expect(said()).toBe("“Hiring” was ticked off.");
});

it("changes the order from the keyboard and from the menu, and focus stays on the point", async () => {
  lab.talk.rows = [point(1), point(2, {}, ben), point(3)];
  await start();
  await openEvent();
  await focus(box(2));
  await keyDown("ArrowUp", { altKey: true });
  expect(words()).toEqual(["Point 1 · You", "Point 3 · You", "Point 2 · Ben"]);
  expect(document.activeElement).toBe(box(1));
  expect(said()).toBe("Now 2 of 3.");
  await menu(2, "Move to the top");
  expect(words()?.[0]).toBe("Point 2 · Ben");
  await focus(box(0));
  await keyDown("ArrowUp", { altKey: true });
  expect(words()?.[0]).toBe("Point 2 · Ben");
  // Somebody else's point: moved, not rewritten.
  expect(lab.talk.get(pid(2, ben))?.by).toBe(ben.id);
});

it("lets you change and remove your own point only; focus goes to the point that took its place, and it can come back", async () => {
  lab.talk.rows = [point(1), point(2, {}, ben), point(3)];
  await start();
  await openEvent();
  await click(need(rows()[1]?.querySelector<HTMLElement>('button[aria-haspopup="menu"]'), "More"), "More");
  expect([...document.querySelectorAll('[role="menuitem"] .t')].map((m) => m.textContent)).toEqual(["Move up", "Move down"]);
  // With the keys that do the same from the row, as this computer writes them.
  expect([...document.querySelectorAll('[role="menuitem"] .mi-k')].map((m) => m.textContent)).toEqual(["Alt+↑", "Alt+↓"]);
  await keyDown("Escape");
  expect(dialog()).toBeTruthy();

  await menu(0, "Edit");
  const field = () => document.querySelector<HTMLInputElement>('[aria-label="Your point"]');
  expect(document.activeElement).toBe(field());
  await fill(field(), "Point one");
  await keyDown("Enter");
  expect(words()?.[0]).toBe("Point one · You");
  expect(document.activeElement).toBe(box(0));
  await menu(0, "Edit");
  await fill(field(), "Never mind");
  await keyDown("Escape");
  expect(dialog()).toBeTruthy();
  expect(words()?.[0]).toBe("Point one · You");

  await click(box(0), "the tick");
  await menu(0, "Remove");
  expect(words()).toEqual(["Point 2 · Ben", "Point 3 · You"]);
  expect(lab.talk.rows.map((r) => r.id)).toEqual([pid(2, ben), pid(3)]);
  await vi.waitFor(() => expect(rows()[0]?.contains(document.activeElement)).toBe(true));
  expect(said()).toBe("Removed “Point one”.");
  await press("Undo", talk());
  expect(words()).toEqual(["Point one · You", "Point 2 · Ben", "Point 3 · You"]);
  expect(box(0).checked).toBe(true);
  expect(talk().contains(document.activeElement)).toBe(true);
});

it("keeps the words of a change when the point changed or went meanwhile", async () => {
  lab.talk.rows = [point(1), point(2)];
  await start();
  await openEvent();
  await menu(0, "Edit");
  await fill(document.querySelector<HTMLInputElement>('[aria-label="Your point"]'), "My better words");
  // This person's other window.
  await theirs([{ op: "set", id: pid(1), value: point(1, { text: "Other window" }).value }], me.id);
  await keyDown("Enter");
  expect(words()?.[0]).toBe("Other window · You");
  expect(talk().textContent).toContain("Your change was not saved.");
  expect(area()?.value).toBe("My better words");
});

it("gives focus to the next point when somebody removes the one it was on", async () => {
  lab.talk.rows = [point(1, {}, ben), point(2, {}, ben)];
  await start();
  await openEvent();
  await focus(box(1));
  await theirs([{ op: "del", id: pid(2, ben) }]);
  expect(document.activeElement).toBe(box(0));
  await theirs([{ op: "del", id: pid(1, ben) }]);
  expect(document.activeElement?.textContent).toBe("Add something to talk about");
});

it("lets the host remove a point for everyone, without a way to write it again in the author's name", async () => {
  lab.shared.rows = [planning({ host: me })];
  lab.talk.rows = [point(1, {}, ben)];
  await start();
  await openEvent();
  await menu(0, "Remove for everyone");
  expect(lab.talk.rows).toEqual([]);
  expect(said()).toBe("Removed “Point 1”.");
  expect(button("Undo", talk())).toBeUndefined();
});

it("offers what last time left, brings it here in one press, and takes it back", async () => {
  // Tuesdays; yesterday's is over.
  lab.shared.rows = [planning({ repeat: "weekly", start: on(6, 12), end: on(6, 13) })];
  const of = on(6, 12);
  lab.talk.rows = [point(1, { start: of, of }, ben), point(2, { start: of, of }), point(3, { start: of, of }), { id: tickId(pid(3)), value: { done: true }, seq: 9, by: ben.id }];
  await start();
  await openEvent();
  // The one that is over is still ticked off, but gets no new points.
  expect(words()).toEqual(["Point 1 · Ben", "Point 2 · You", "Point 3 · You"]);
  expect(talk().querySelector("h3")?.textContent).toMatch(/^What to talk about · Tue/);
  expect(button("Add a point")).toBeUndefined();
  await keyDown("Escape");
  await vi.waitFor(() => expect(dialog()).toBeNull());
  await press("Next week");
  await openEvent();
  expect(rows()).toEqual([]);
  await press("Bring 2 points from last time");
  expect(words()).toEqual(["Point 1 · Ben", "Point 2 · You"]);
  expect(said()).toMatch(/^Brought 2 points from Tue, Feb 6\.$/);
  expect(document.activeElement).toBe(box(0));
  expect(lab.talk.get(pid(1, ben))?.by).toBe(ben.id);
  expect(lab.talk.get(placeId(pid(1, ben)))?.value).toEqual({ event: "a", start: on(13, 12), of });
  await press("Undo", talk());
  expect(rows()).toEqual([]);
  expect(button("Bring 2 points from last time")).toBeTruthy();
});

it("leaves where a teammate brings the points in the same moment, also when it is undone", async () => {
  lab.shared.rows = [planning({ repeat: "weekly", start: on(6, 12), end: on(6, 13) })];
  const of = on(6, 12), bens = placeId(pid(1, ben)), theirs = { event: "a", start: on(20, 12), of };
  lab.talk.rows = [point(1, { start: of, of }, ben), point(2, { start: of, of })];
  await start();
  await press("Next week");
  await openEvent();
  // Ben brings his to the week after, which is not here yet when this is pressed.
  lab.talk.first = () => lab.talk.write([{ op: "set", id: bens, value: theirs }], ben.id);
  await press("Bring 2 points from last time");
  expect(lab.talk.get(bens)?.value).toEqual(theirs);
  expect(words()).toEqual(["Point 2 · You"]);
  expect(said()).toMatch(/^Brought 1 point from /);
  // And then mine, just before I take it back.
  lab.talk.first = () => lab.talk.write([{ op: "set", id: placeId(pid(2)), value: theirs }], ben.id);
  await press("Undo", talk());
  expect(lab.talk.get(bens)?.value).toEqual(theirs);
  expect(lab.talk.get(placeId(pid(2)))?.value).toEqual(theirs);
});

it("an Undo of a removed point keeps what a teammate wrote about it in the same moment", async () => {
  lab.talk.rows = [point(1), { id: tickId(pid(1)), value: { done: true }, seq: 9, by: me.id }];
  await start();
  await openEvent();
  await menu(0, "Remove");
  lab.talk.first = () => lab.talk.write([{ op: "set", id: tickId(pid(1)), value: { done: true } }], ben.id);
  await press("Undo", talk());
  expect(words()).toEqual(["Point 1 · You"]);
  expect(lab.talk.get(tickId(pid(1)))?.by).toBe(ben.id);
});

it("takes the points of one date along when only that date is changed, and back when that is undone", async () => {
  lab.toast = vi.fn();
  lab.shared.rows = [planning({ repeat: "weekly", host: me })];
  lab.talk.rows = [point(1, {}, ben), point(2, { start: on(14, 12) }, ben)];
  await start();
  await openEvent();
  await click(button("Only Wed, Feb 7"), "only this date");
  await type("Title", "Planning, later");
  await type("Date", "2024-02-08");
  await press("Save");
  expect(dialog()).toBeNull();
  await openEvent("Planning, later");
  expect(words()).toEqual(["Point 1 · Ben"]);
  expect(lab.talk.get(pid(1, ben))?.value).toMatchObject({ event: "a", start: on(7, 12) });
  await keyDown("Escape");
  await vi.waitFor(() => expect(dialog()).toBeNull());
  await act(async () => { need(lab.onCommand, "command listener")({ name: "toast.action", args: { action: "Undo" } }); await new Promise((r) => setTimeout(r, 0)); });
  await openEvent();
  expect(words()).toEqual(["Point 1 · Ben"]);
});

it("changes the date all the same when its points cannot go along, and says so", async () => {
  lab.shared.rows = [planning({ repeat: "weekly", host: me })];
  lab.talk.rows = [point(1, {}, ben)];
  lab.talk.batch.mockRejectedValueOnce(new Error("no"));
  await start();
  await openEvent();
  await click(button("Only Wed, Feb 7"), "only this date");
  await type("Title", "Planning, later");
  await press("Save");
  expect(dialog()).toBeNull();
  expect(root.textContent).toContain("What to talk about that day stayed behind.");
});

it("shows a viewer the list, with nothing to press, and nothing at all when it is empty", async () => {
  lab.shared.readOnly = lab.talk.readOnly = lab.replies.readOnly = true;
  await start();
  await openEvent();
  expect(document.querySelector(".talk")).toBeNull();
  await theirs([{ op: "set", id: pid(1, ben), value: point(1, {}, ben).value }, { op: "set", id: tickId(pid(1, ben)), value: { done: true } }, { op: "set", id: pid(2, ben), value: point(2, {}, ben).value }]);
  expect(words()).toEqual(["Talked about: Point 1 · Ben", "Point 2 · Ben"]);
  expect(talk().querySelectorAll("button, input, textarea")).toHaveLength(0);
});

it("keeps the words of someone who may only read from now on, to be copied", async () => {
  await start();
  await openEvent();
  await press("Add something to talk about");
  await fill(area(), "Budget for March");
  lab.talk.readOnly = true;
  await act(async () => { lab.talk.tell(); });
  expect(area()?.value).toBe("Budget for March");
  expect(talk().textContent).toContain("Your role can see the points here, but not change them. Copy your words if you still need them.");
  expect(button("Add", talk())?.disabled).toBe(true);
  await keyDown("Enter");
  expect(lab.talk.rows).toEqual([]);
  // And once they may write again, they can add it.
  lab.talk.readOnly = false;
  await act(async () => { lab.talk.tell(); });
  await press("Add", talk());
  expect(words()).toEqual(["Budget for March · You"]);
});

it("keeps a point that is added while the room is still opening", async () => {
  let go = () => {};
  lab.talkOpens = new Promise<void>((r) => { go = r; });
  await start();
  await openEvent();
  await press("Add something to talk about");
  await fill(area(), "Early bird");
  await keyDown("Enter");
  expect(rows()).toEqual([]);
  expect(talk().textContent).toContain("Still loading. What you added goes in as soon as it has.");
  await act(async () => { go(); await new Promise((r) => setTimeout(r, 0)); });
  await settle();
  expect(words()).toEqual(["Early bird · You"]);
  expect(talk().textContent).not.toContain("Still loading");
});

it("gives the words back when the room does not open or refuses them", async () => {
  let go = () => {};
  lab.talkOpens = new Promise<void>((r) => { go = r; });
  lab.talkError = new Error("no");
  await start();
  await openEvent();
  await press("Add something to talk about");
  await fill(area(), "Early bird");
  await keyDown("Enter");
  await act(async () => { go(); await new Promise((r) => setTimeout(r, 0)); });
  await settle();
  expect(dialog()?.textContent).toContain("What to talk about could not be loaded.");
  lab.talkError = undefined;
  await press("Try again", need(dialog(), "the dialog"));
  await settle();
  expect(area()?.value).toBe("Early bird");

  lab.talk.batch.mockRejectedValueOnce(new CollabPermissionError("write", "viewer", "workspace", "no"));
  await fill(area(), "Early bird");
  await keyDown("Enter");
  expect(talk().textContent).toContain("Your point was not added. Your role can see the points here, but not change them.");
  expect(area()?.value).toBe("Early bird");
  lab.talk.batch.mockRejectedValueOnce(new CollabError("collab_too_large", "x"));
  await keyDown("Enter");
  expect(talk().textContent).toContain("There is no room for more points");
  await keyDown("Enter");
  expect(words()).toEqual(["Early bird · You"]);
});

it("says when a point has not been sent yet", async () => {
  lab.talk.status = "offline";
  lab.talk.rows = [{ ...point(1), pending: true } as never];
  await start();
  await openEvent();
  expect(talk().textContent).toContain("Not sent yet. It goes out when you are back online.");
});

it("shows nothing for an Only me event, and opens no room in a personal workspace", async () => {
  lab.mine.rows = [row("m", { title: "Dentist", host: me, start: on(7, 15), end: on(7, 16) })];
  await start();
  await openEvent("Dentist");
  expect(dialog()).toBeTruthy();
  expect(document.querySelector(".talk")).toBeNull();
  await act(async () => render(null, root));
  lab.shared.scope.kind = "personal";
  lab.opened = [];
  await start();
  await openEvent();
  expect(document.querySelector(".talk")).toBeNull();
  expect(lab.opened).not.toContain("schedule-talk");
});

it("counts what is open in the Agenda, only while the event is ahead", async () => {
  lab.shared.rows = [planning(), row("b", { title: "Review", host: asha, start: on(7, 7), end: on(7, 8) })];
  lab.talk.rows = [point(1), point(2), point(3), { id: tickId(pid(3)), value: { done: true }, seq: 9, by: me.id }, point(4, { event: "b", start: on(7, 7), of: on(7, 7) })];
  await start();
  await press("Agenda");
  const line = (t: string) => [...root.querySelectorAll(".row")].find((r) => r.querySelector(".t")?.textContent === t)?.textContent;
  expect(line("Planning")).toContain("2 to talk about");
  expect(line("Review") ?? "").not.toContain("to talk about");
  await act(async () => lab.talk.write([{ op: "set", id: tickId(pid(1)), value: { done: true } }, { op: "set", id: tickId(pid(2)), value: { done: true } }]));
  expect(line("Planning")).not.toContain("to talk about");
});

it("removes this person's old points once, and leaves everyone else's", async () => {
  const old = { event: "gone", start: on(1, 9), of: on(1, 9) };
  lab.talk.rows = [point(1, old), point(2, old, ben), point(3)];
  await start();
  await settle();
  expect(lab.talk.rows.map((r) => r.id)).toEqual([pid(2, ben), pid(3)]);
});

const AT = { eventId: "a", day: "2024-02-07" };
it("another app opens a meeting with something to talk about: it stands in the field, and only a press adds it", async () => {
  await start();
  await handOver({ ...AT, talk: "Ship the beta" });
  await settle();
  expect(dialog()?.textContent).toContain("Hosted by Asha");
  expect(area()?.value).toBe("Ship the beta");
  expect(document.activeElement).toBe(area());
  expect(lab.talk.rows).toEqual([]);
  // Opened with it once more, it is not there twice.
  await handOver({ ...AT, talk: "Ship the beta" });
  expect(area()?.value).toBe("Ship the beta");
  await press("Add", talk());
  expect(words()).toEqual(["Ship the beta · You"]);
  // On the list already: there is nothing to add.
  await handOver({ ...AT, talk: "ship the  beta" });
  expect(area()?.value).toBe("");
  expect(lab.talk.rows).toHaveLength(1);
});

it("what was typed there stays, and the new words go on a line of their own", async () => {
  await start();
  await openEvent();
  await press("Add something to talk about");
  await fill(area(), "Budget for March");
  await handOver({ ...AT, talk: "Ship the beta" });
  expect(area()?.value).toBe("Budget for March\nShip the beta");
  expect(lab.talk.rows).toEqual([]);
  // Taken out of the field again, it does not come back with the next look at the event.
  await fill(area(), "Budget for March");
  await press("Cancel");
  await openEvent();
  expect(area()?.value).toBe("Budget for March");
});

it("waits for another event's form that is open, and for the points to be read", async () => {
  let opens = () => {};
  lab.talkOpens = new Promise((r) => { opens = r; });
  await start();
  await press("New event");
  await handOver({ ...AT, talk: "Ship the beta" });
  expect(area()).toBeNull();
  await press("Cancel");
  await settle();
  expect(dialog()?.textContent).toContain("Hosted by Asha");
  await act(async () => { opens(); });
  await settle(); await settle();
  expect(area()?.value).toBe("Ship the beta");
});

it("a viewer, an Only me event and a time that is over get no field from it, and nothing is written", async () => {
  lab.shared.rows = [planning(), row("b", { title: "Yesterday", host: asha, attendees: [me], start: on(6, 12), end: on(6, 13) })];
  lab.mine.rows = [row("own", { title: "Dentist", start: on(7, 16), end: on(7, 17) })];
  await start();
  await handOver({ eventId: "own", day: "2024-02-07", talk: "Ship the beta" });
  expect(dialog()?.textContent).not.toContain("Ship the beta");
  await press("Cancel");
  await handOver({ eventId: "b", day: "2024-02-06", talk: "Ship the beta" });
  expect(area()).toBeNull();
  await press("Cancel");
  lab.talk.readOnly = true;
  await act(async () => { lab.talk.tell(); });
  await handOver({ ...AT, talk: "Ship the beta" });
  expect(area()).toBeNull();
  expect(lab.talk.rows).toEqual([]);
});
