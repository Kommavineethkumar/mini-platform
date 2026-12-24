// @vitest-environment happy-dom
// Take turns, in the whole app: the event's dialog, what the calendar says to whoever leads, and what happens to it when dates
// change, somebody leaves, or two people press at once.
import { CollabConflictError, CollabPermissionError } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, ben, button, buttons, click, lab, me, need, press, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import type { Person, ScheduleEvent } from "../src/model";
import { linkId } from "../src/talk";
import { heldId, swapId, turnsId, type Swap, type Taker, type TurnsKept } from "../src/turns";

// Wednesday 7 February 2024, nine in the morning; the event is on every weekday from that day at noon.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const key = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const standup = (o: Partial<ScheduleEvent> = {}) => row("a", { title: "Standup", host: asha, attendees: [me, ben], start: on(7, 12), end: on(7, 14), repeat: "weekdays", ...o });
const kept = (people: Taker[], o: Partial<TurnsKept["orders"][number]> = {}, seq = 5) => ({ id: turnsId("a"), seq, by: asha.id, value: { name: "Asha", at: 0, orders: [{ key: key(1), start: on(7, 12), of: on(7, 12), first: 0, people, ...o }] } satisfies TurnsKept });
const swapped = (n: number, from: Person, to: Person, a: number, b: number, seq = 6 + n) => ({ id: swapId(key(100 + n), from.id), seq, by: from.id, value: { turns: key(1), a, b, from, to, name: from.name, at: 0 } satisfies Swap });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); };
const card = (day: number) => root.querySelector<HTMLElement>(`[data-day="2024-02-${String(day).padStart(2, "0")}"] .ev-body`);
const open = (day = 7) => click(card(day), `the event on the ${day}th`);
const turns = () => document.querySelector<HTMLElement>(".turns");
const now = () => turns()?.querySelector(".turns-now")?.textContent;
const shown = () => buttons(need(turns(), "who leads")).map((b) => b.textContent);
const said = () => turns()?.querySelector('.talk-said [role="status"], .sr-only[role="status"], .sr-only > [role="status"]')?.textContent;
const value = () => lab.talk.get(turnsId("a"))?.value as TurnsKept | undefined;
const people = () => value()?.orders.map((o) => o.people.map((p) => p.name).join());
const list = () => [...document.querySelectorAll<HTMLElement>(".turns [data-person]")].map((r) => `${r.querySelector("input")?.checked ? "x" : "-"} ${r.querySelector(".mini-check")?.textContent}`);
const box = (name: string) => need([...document.querySelectorAll<HTMLElement>(".turns [data-person]")].find((r) => r.querySelector("bdi")?.textContent === name)?.querySelector<HTMLInputElement>("input"), name);
const tick = (name: string) => act(async () => { box(name).click(); });
const keyDown = async (k: string, o: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o });
  await act(async () => { need(document.activeElement, "focus").dispatchEvent(e); await new Promise((r) => setTimeout(r, 0)); });
};
const menu = async (item: string) => click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.startsWith(item)), item);
const theirs = (ops: Parameters<typeof lab.talk.write>[0], by = ben.id) => act(async () => { lab.talk.write(ops, by); await new Promise((r) => setTimeout(r, 0)); });
const dialog = () => document.querySelector('[role="dialog"]');

beforeEach(() => {
  setUp(on(7, 9));
  lab.shared.rows = [standup()];
  // As the Portal does: a version that was not the one seen is refused, one by one.
  lab.talk.batch.mockImplementation(async (ops?: { op: "set" | "del"; id: string; value?: unknown; ifSeq?: number }[]) => {
    for (const o of ops ?? []) {
      if (o.ifSeq !== undefined && o.ifSeq !== (lab.talk.get(o.id)?.seq ?? 0)) throw new CollabConflictError(lab.talk.get(o.id) as never);
      lab.talk.write([o]);
    }
  });
  lab.talk.update.mockImplementation(async (id, v, o) => {
    if (o?.ifSeq !== undefined && o.ifSeq !== (lab.talk.get(id)?.seq ?? 0)) throw new CollabConflictError(lab.talk.get(id) as never);
    lab.talk.write([{ op: "set", id, value: v }]);
    return lab.talk.get(id) as never;
  });
});
afterEach(tearDown);

it("assigns nothing until somebody turns it on, and then says who leads each date", async () => {
  await start();
  expect(card(7)?.getAttribute("aria-label")).not.toContain("lead");
  await open();
  expect(shown()).toEqual(["Take turns leading"]);
  expect(lab.talk.rows).toEqual([]);

  await press("Take turns leading");
  expect(list()).toEqual(["x Asha · next, Wed, Feb 7", "x You · Thu, Feb 8", "x Ben · Fri, Feb 9"]);
  expect(document.activeElement).toBe(box("Asha"));
  expect(turns()?.textContent).toContain("Everyone here sees who leads each date.");
  await press("Start taking turns");
  expect(people()).toEqual(["Asha,Rico,Ben"]);
  expect(now()).toBe("Asha leads");
  expect(said()).toBe("Started. Asha, You and Ben take turns.");
  expect(document.activeElement?.textContent).toBe("Change who takes turns");
  // The event was left alone, and only this person's own date says so on the calendar.
  expect(lab.shared.update).not.toHaveBeenCalled();
  await keyDown("Escape");
  await vi.waitFor(() => expect(dialog()).toBeNull());
  expect([7, 8, 9].map((d) => card(d)?.getAttribute("aria-label")?.includes("you lead this one"))).toEqual([false, true, false]);
  expect([7, 8, 9].map((d) => card(d)?.querySelector(".ev-meta")?.textContent?.includes("You lead"))).toEqual([false, true, false]);
  await open(8);
  expect(now()).toBe("You lead this one");
  await keyDown("Escape");
  await vi.waitFor(() => expect(dialog()).toBeNull());
  await press("Agenda");
  expect([...root.querySelectorAll(".row")].filter((r) => r.textContent?.includes("You lead")).length).toBe(1);
  await press("Month");
  expect([...root.querySelectorAll(".month-ev")].filter((r) => r.textContent?.includes("you lead this one")).length).toBeGreaterThan(1);
});

it("puts people in order with the keyboard and the menu, and needs two of them", async () => {
  await start();
  await open();
  await press("Take turns leading");
  await act(async () => box("Ben").focus());
  await keyDown("ArrowUp", { altKey: true });
  await keyDown("ArrowUp", { altKey: true });
  expect(list()).toEqual(["x Ben · next, Wed, Feb 7", "x Asha · Thu, Feb 8", "x You · Fri, Feb 9"]);
  expect(document.activeElement).toBe(box("Ben"));
  expect(turns()?.querySelector("fieldset > [role=\"status\"]")?.textContent).toBe("Ben is now 1 of 3.");
  await press("Move yourself");
  await menu("Lead next");
  expect(list().map((x) => x.split(" ")[1])).toEqual(["You", "Ben", "Asha"]);
  await tick("Ben");
  expect(list()).toEqual(["x You · next, Wed, Feb 7", "x Asha · Thu, Feb 8", "- Ben"]);
  await tick("Asha");
  expect((button("Start taking turns") as HTMLButtonElement).disabled).toBe(true);
  expect(turns()?.textContent).toContain("Choose at least two people.");
  // Whoever is ticked again comes last.
  await tick("Ben");
  await press("Start taking turns");
  expect(people()).toEqual(["Rico,Ben"]);
  // Escape leaves the list and not the dialog, and changes nothing.
  await press("Change who takes turns");
  await tick("Asha");
  await keyDown("Escape");
  expect(dialog()).toBeTruthy();
  expect(document.activeElement?.textContent).toBe("Change who takes turns");
  expect(people()).toEqual(["Rico,Ben"]);
});

it("swaps this person's date for somebody's next one, and either of the two takes it back", async () => {
  lab.talk.rows = [kept([asha, me, ben])];
  await start();
  await open(7);
  // Somebody else's date is theirs to pass on.
  expect(shown()).toEqual(["Change who takes turns"]);
  await keyDown("Escape");
  await vi.waitFor(() => expect(dialog()).toBeNull());
  await open(8);
  expect(shown()).toEqual(["Swap with…", "Change who takes turns"]);
  await press("Swap with…");
  expect([...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent)).toEqual(["Asha, Wed, Feb 7", "Ben, Fri, Feb 9"]);
  await menu("Ben");
  expect(now()).toBe("Ben leads");
  expect(turns()?.textContent).toContain("Swapped with you: you lead Fri, Feb 9.");
  expect(said()).toBe("Swapped. Ben leads Thu, Feb 8, and you lead Fri, Feb 9.");
  expect(document.activeElement?.textContent).toBe("Undo the swap");
  // The order and the event stay as they were: one entry of this person's own was added.
  expect(lab.talk.rows).toHaveLength(2);
  expect(lab.shared.update).not.toHaveBeenCalled();
  expect(card(9)?.getAttribute("aria-label")).toContain("you lead this one");
  await press("Undo the swap");
  expect(now()).toBe("You lead this one");
  expect(document.activeElement?.textContent).toBe("Swap with…");
  expect(lab.talk.rows).toHaveLength(1);

  // Asha swaps with this person: it is said on both dates, and this person can take it back.
  await theirs([{ op: "set", ...swapped(1, asha, me, 0, 1) }], asha.id);
  expect(now()).toBe("Asha leads");
  expect(turns()?.textContent).toContain("Swapped with you: you lead Wed, Feb 7.");
  await press("Undo the swap");
  expect(now()).toBe("You lead this one");
  // One between the two others is theirs.
  await theirs([{ op: "set", ...swapped(2, asha, ben, 0, 2) }], asha.id);
  await keyDown("Escape");
  await vi.waitFor(() => expect(dialog()).toBeNull());
  await open(7);
  expect(now()).toBe("Ben leads");
  expect(turns()?.textContent).toContain("Swapped with Asha, who leads Fri, Feb 9.");
  expect(shown()).toEqual(["Change who takes turns"]);
});

it("of two swaps that cross, says to whoever was second that theirs does not count", async () => {
  lab.talk.rows = [kept([me, ben, asha])];
  await start();
  await open(7);
  // Ben's swap of the 8th with Asha was stored first, and gets here a moment after this person's press.
  lab.talk.batch.mockImplementationOnce(async (ops) => { lab.talk.write(ops ?? []); });
  await press("Swap with…");
  await menu("Ben");
  expect(now()).toBe("Ben leads");
  await theirs([{ op: "set", ...swapped(1, ben, asha, 1, 2, 6) }]);
  await act(async () => { lab.talk.rows = lab.talk.rows.map((r) => (r.by === ben.id ? { ...r, seq: 6 } : r)); lab.talk.tell(); await new Promise((r) => setTimeout(r, 0)); });
  expect(now()).toBe("You lead this one");
  expect(turns()?.textContent).toContain("Someone else changed the turns at the same moment, so your swap does not count. Look at who leads now.");
  expect(lab.talk.rows.filter((r) => r.by === me.id)).toEqual([]);
  // It stays until the next thing is done.
  await press("Swap with…");
  expect(turns()?.textContent).toContain("your swap does not count");
  await menu("Asha");
  expect(turns()?.textContent).not.toContain("your swap does not count");
  expect(now()).toBe("Asha leads");
});

it("says it too when the other swap was already here and this one was only just stored", async () => {
  lab.talk.rows = [kept([me, ben, asha])];
  await start();
  // Without this the room says nothing when a write it already shows is stored, and "Swapped" would stand there for one that lost.
  expect(lab.openedWith["schedule-talk"]?.notifySetConfirmation).toBe(true);
  await open(7);
  lab.talk.batch.mockImplementationOnce(async (ops) => {
    lab.talk.write(ops ?? []);
    lab.talk.rows = [...lab.talk.rows.map((r) => (r.by === me.id ? { ...r, pending: true as const } : r)), swapped(1, ben, asha, 1, 2, 6)];
    lab.talk.tell();
  });
  await press("Swap with…");
  await menu("Ben");
  expect(now()).toBe("You lead this one");
  await act(async () => { lab.talk.rows = lab.talk.rows.map(({ pending: _pending, ...r }) => (r.by === me.id ? { ...r, seq: 7 } : r)); lab.talk.tell(); await new Promise((r) => setTimeout(r, 0)); });
  expect(turns()?.textContent).toContain("your swap does not count");
  expect(said()).toBe("");
});

it("says on the page that a swap did not count when the event was closed by then", async () => {
  lab.talk.rows = [kept([me, ben, asha])];
  await start();
  await open(7);
  await press("Swap with…");
  await menu("Ben");
  await keyDown("Escape");
  await vi.waitFor(() => expect(dialog()).toBeNull());
  await act(async () => { lab.talk.rows = [...lab.talk.rows, swapped(1, ben, asha, 1, 2, 6)]; lab.talk.tell(); await new Promise((r) => setTimeout(r, 0)); });
  expect(root.querySelector(".notice")?.textContent).toContain("your swap does not count");
});

it("keeps what was chosen when somebody else was first, and uses it only on the next press", async () => {
  await start();
  await open();
  await press("Take turns leading");
  await tick("Asha");
  await theirs([{ op: "set", id: turnsId("a"), value: { ...kept([ben, asha]).value, name: "Ben" } }]);
  expect(now()).toBe("Ben leads");
  await press("Save the order");
  expect(turns()?.textContent).toContain("The turns were not saved. Ben changed the turns a moment ago. Yours are still here: save them to use them instead, or cancel to keep what is there.");
  expect(people()).toEqual(["Ben,Asha"]);
  expect(list()[0]).toContain("You");
  await press("Save the order");
  expect(people()).toEqual(["Rico,Ben"]);
  expect(turns()?.textContent).not.toContain("not saved");
});

it("stops for everyone, can be taken back, and never over what somebody chose since", async () => {
  lab.talk.rows = [kept([me, ben]), swapped(1, me, ben, 0, 1)];
  await start();
  await open();
  expect(now()).toBe("Ben leads");
  await press("Change who takes turns");
  await press("Stop taking turns");
  expect(value()).toBeUndefined();
  expect(now()).toBeUndefined();
  expect(turns()?.textContent).toContain("Nobody takes turns any more.");
  await press("Undo", need(turns(), "who leads"));
  // With its swap.
  expect(now()).toBe("Ben leads");
  await press("Change who takes turns");
  await press("Stop taking turns");
  await theirs([{ op: "set", id: turnsId("a"), value: kept([asha, ben]).value }]);
  await press("Undo", need(turns(), "who leads"));
  expect(turns()?.textContent).toContain("Someone chose the turns again a moment ago, so those stay.");
  expect(people()).toEqual(["Asha,Ben"]);
});

it("changes the order from the next date on, and leaves the one that has begun", async () => {
  vi.setSystemTime(on(7, 13));
  lab.talk.rows = [kept([asha, me, ben])];
  await start();
  await open(9);
  expect(now()).toBe("Ben leads");
  await press("Change who takes turns");
  // Whoever is next comes first.
  expect(list()).toEqual(["x You · next, Thu, Feb 8", "x Ben · Fri, Feb 9", "x Asha · Mon, Feb 12"]);
  await tick("You");
  await press("Save the order");
  expect(value()?.orders.map((o) => [o.start, o.people.map((p) => p.name).join()])).toEqual([[on(7, 12), "Asha,Rico,Ben"], [on(8, 12), "Ben,Asha"]]);
  expect(now()).toBe("Asha leads");
  await keyDown("Escape");
  await vi.waitFor(() => expect(dialog()).toBeNull());
  await open(7);
  expect(now()).toBe("Asha leads");
});

it("takes whoever is no longer on the event out of the turns, once", async () => {
  lab.talk.rows = [kept([ben, me, asha])];
  lab.shared.rows = [standup({ attendees: [me] })];
  await start();
  await settle();
  expect(people()).toEqual(["Rico,Asha"]);
  expect(lab.talk.batch).toHaveBeenCalledTimes(1);
  await open(7);
  expect(now()).toBe("You lead this one");
  await press("Change who takes turns");
  expect(list().join()).not.toContain("Ben");
});

it("takes whoever left the workspace out of the turns, going by the Board's list of who may change things", async () => {
  const team = (...ids: Person[]) => lab.call.mockImplementation(async (action) => (action === "teamboard.project.people.v1" ? { people: ids } : {}));
  lab.actions = [{ id: "teamboard.project.people.v1" }];
  // Ben was not on the list when he was chosen: he only looks, and that is no leaving.
  team(me, asha);
  await start();
  await open();
  await press("Take turns leading");
  await press("Start taking turns");
  expect(value()?.orders[0]?.people).toEqual([{ ...asha, team: true }, { ...me, team: true }, ben]);
  await tearDown();

  const rows = lab.talk.rows;
  setUp(on(7, 9));
  lab.actions = [{ id: "teamboard.project.people.v1" }];
  lab.shared.rows = [standup()];
  lab.talk.rows = rows;
  // A list without this person is not the list of this place.
  team(ben);
  await start();
  expect(people()).toEqual(["Asha,Rico,Ben"]);
  await tearDown();
  setUp(on(7, 9));
  lab.actions = [{ id: "teamboard.project.people.v1" }];
  lab.shared.rows = [standup()];
  lab.talk.rows = rows;
  team(me);
  await start();
  await settle();
  expect(people()).toEqual(["Rico,Ben"]);
});

it("says so when one is left, or nobody, and when the leader is not on a date's own event", async () => {
  lab.talk.rows = [kept([me, ben])];
  lab.shared.rows = [standup({ attendees: [me] })];
  await start();
  await open();
  expect(turns()?.textContent).toContain("You are the only one left taking turns.");
  expect(shown()).toEqual(["Change who takes turns"]);
  await act(async () => { lab.talk.rows = [kept([ben])]; lab.talk.tell(); await new Promise((r) => setTimeout(r, 0)); });
  expect(now()).toBe("Nobody is left to take turns, so nobody leads this one");
  expect(card(7)?.getAttribute("aria-label")).not.toContain("lead");
  await keyDown("Escape");
  await vi.waitFor(() => expect(dialog()).toBeNull());

  await act(async () => {
    const { repeat: _repeat, ...once } = standup().value as ScheduleEvent;
    lab.shared.rows = [standup({ skipped: ["2024-02-08"] }), { id: "x", seq: 2, value: { ...once, title: "Standup", start: on(8, 15), end: on(8, 17), attendees: [me] } }];
    lab.talk.rows = [kept([me, ben, asha]), { id: linkId("x"), seq: 7, by: asha.id, value: { event: "a", start: on(8, 12), of: on(7, 12) } }];
    lab.shared.tell();
    lab.talk.tell();
  });
  await open(8);
  expect(now()).toBe("It is Ben’s turn, but Ben is not on this event, so nobody leads it");
  expect(shown()).toEqual([]);
});

it("keeps the turn of a date that is changed alone, and of one that is deleted after it began", async () => {
  vi.setSystemTime(on(8, 13));
  lab.talk.rows = [kept([asha, me, ben])];
  await start();
  await open(9);
  await act(async () => { const input = need(document.querySelector<HTMLInputElement>('.event-form input'), "the title"); input.value = "Standup, long"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await press("Only Fri, Feb 9");
  await press("Save");
  await vi.waitFor(() => expect(dialog()).toBeNull());
  const link = need(lab.talk.rows.find((r) => r.id.startsWith("l~")), "the link");
  expect(link.value).toEqual({ event: "a", start: on(9, 12), of: on(7, 12) });
  await open(9);
  expect(now()).toBe("Ben leads");
  await keyDown("Escape");
  await vi.waitFor(() => expect(dialog()).toBeNull());

  // The 8th has begun, and is deleted: nobody after it moves up.
  await open(8);
  expect(now()).toBe("You lead this one");
  await press("Delete");
  await press("This one");
  await vi.waitFor(() => expect(dialog()).toBeNull());
  expect(lab.talk.get(heldId("a", on(8, 12)))?.value).toEqual({ event: "a", start: on(8, 12), of: on(7, 12) });
  await open(9);
  expect(now()).toBe("Ben leads");
});

it("goes on in the series that every later date becomes", async () => {
  lab.talk.rows = [kept([asha, me, ben]), swapped(1, me, ben, 1, 2)];
  await start();
  await open(8);
  expect(now()).toBe("Ben leads");
  await act(async () => { const input = need(document.querySelector<HTMLInputElement>('.event-form input'), "the title"); input.value = "Daily"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await press("This and later");
  await press("Save");
  await vi.waitFor(() => expect(dialog()).toBeNull());
  await open(8);
  expect(now()).toBe("Ben leads");
  await keyDown("Escape");
  await vi.waitFor(() => expect(dialog()).toBeNull());
  await open(9);
  expect(now()).toBe("You lead this one");
});

it("lets a viewer read who leads, and nothing else", async () => {
  lab.shared.readOnly = lab.talk.readOnly = lab.replies.readOnly = true;
  lab.talk.rows = [kept([asha, me, ben]), swapped(1, asha, me, 0, 1)];
  await start();
  await open(7);
  expect(now()).toBe("You lead this one");
  expect(turns()?.textContent).toContain("Swapped with Asha, who leads Thu, Feb 8.");
  expect(shown()).toEqual([]);
  await keyDown("Escape");
  await vi.waitFor(() => expect(dialog()).toBeNull());
  await act(async () => { lab.talk.rows = []; lab.talk.tell(); });
  await open(7);
  expect(turns()).toBeNull();
  expect(lab.talk.batch).not.toHaveBeenCalled();
});

it("shows nothing of it on an event that does not repeat, one with nobody else, an Only me event, or in a personal workspace", async () => {
  const { repeat: _repeat, ...once } = standup().value as ScheduleEvent;
  lab.shared.rows = [{ id: "a", seq: 1, value: once }, row("b", { title: "Alone", start: on(8, 12), end: on(8, 14), repeat: "weekly", attendees: [{ ...me }] })];
  lab.mine.rows = [row("c", { title: "Mine", start: on(9, 12), end: on(9, 14), repeat: "weekly", attendees: [ben] })];
  await start();
  for (const day of [7, 8, 9]) {
    await open(day);
    expect(turns(), String(day)).toBeNull();
    await keyDown("Escape");
    await vi.waitFor(() => expect(dialog()).toBeNull());
  }
  await tearDown();
  setUp(on(7, 9));
  lab.shared.scope.kind = "personal";
  lab.shared.rows = [standup()];
  lab.talk.rows = [kept([asha, me, ben])];
  await start();
  await open(7);
  expect(turns()).toBeNull();
  expect(card(8)?.getAttribute("aria-label")).not.toContain("lead");
  expect(lab.opened).not.toContain("schedule-talk");
});

it("has no button that cannot work while offline, and says why", async () => {
  lab.talk.rows = [kept([me, ben, asha])];
  await start();
  await open();
  await press("Change who takes turns");
  await act(async () => { lab.talk.status = "offline"; lab.talk.tell(); });
  expect((button("Save the order") as HTMLButtonElement).disabled).toBe(true);
  await press("Cancel", need(turns(), "who leads"));
  expect(shown()).toEqual([]);
  expect(now()).toBe("You lead this one");
  expect(turns()?.textContent).toContain("You are offline. The turns can be changed when you are back online.");
});

it("says a refused write in plain words and gives the focus back", async () => {
  lab.talk.rows = [kept([me, ben])];
  await start();
  await open();
  const swap = need(button("Swap with Ben for Thu, Feb 8"), "the swap");
  lab.talk.batch.mockRejectedValueOnce(new CollabPermissionError("write", "viewer", "workspace", "no"));
  await act(async () => swap.focus());
  await click(swap, "the swap");
  expect(turns()?.textContent).toContain("Nothing was swapped. Your role can see whose turn it is, but not change it.");
  expect(now()).toBe("You lead this one");
  expect(document.activeElement).toBe(swap);
  lab.talk.update.mockRejectedValueOnce(new Error("The Portal did not answer."));
  await press("Change who takes turns");
  await press("Save the order");
  expect(turns()?.textContent).toContain("The turns were not saved. The Portal did not answer.");
  expect(list()).toHaveLength(3);
});

it("wraps long names, and leaves out what is not valid", async () => {
  const long = { id: "u9", name: "Wolfeschlegelsteinhausenbergerdorff ".repeat(4).trim() };
  lab.shared.rows = [standup({ attendees: [me, long] })];
  lab.talk.rows = [{ id: turnsId("a"), seq: 3, by: ben.id, value: { name: "Ben", at: 0, orders: "all" } }];
  await start();
  await open();
  expect(shown()).toEqual(["Take turns leading"]);
  // What is there and cannot be read is written over only by a choice made here.
  await act(async () => { lab.talk.rows = [kept([{ ...long, name: long.name.slice(0, 79) }, me])]; lab.talk.tell(); });
  expect(now()?.length).toBeLessThan(90);
  expect(turns()?.querySelector(".turns-now bdi")).toBeTruthy();
});
