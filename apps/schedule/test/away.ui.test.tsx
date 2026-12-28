// @vitest-environment happy-dom
// Days away, in the whole app: a person says theirs, changes them and takes them back, and the others see them where it matters.
import { CollabConflictError, CollabPermissionError, mini, type MiniCollab } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, ben, button, buttons, click, field, lab, me, need, press, root, row, setLabs, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import type { AwayValue } from "../src/away";
import type { Person } from "../src/model";
import { turnsId } from "../src/turns";

// Wednesday 7 February 2024, nine in the morning.
const on = (d: number, h = 0) => new Date(2024, 1, d, h).getTime();
const day = (d: number) => `2024-02-${String(d).padStart(2, "0")}`;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); };
const entry = (p: Person, from: number, to: number, o: Partial<AwayValue> = {}, key = "k1") => ({ id: `${key}~${p.id}`, by: p.id, seq: 5, value: { from: day(from), to: day(to), name: p.name, ...o } });
const line = () => [...root.querySelectorAll<HTMLElement>(".away-run")].map((b) => b.getAttribute("aria-label"));
const dialog = () => document.querySelector<HTMLElement>('.mini-dialog[role="dialog"]');
const said = () => dialog()?.textContent ?? "";
const more = async (text: string) => { await press("More"); return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.includes(text)); };
const openDialog = async () => { const words = lab.away.rows.some((r) => r.by === me.id) ? "Your days away" : "Say you are away"; await click(await more(words), words); };
const values = () => lab.away.rows.map((r) => r.value as AwayValue);
const theirs = (ops: Parameters<typeof lab.away.write>[0], by = asha.id) => act(async () => { lab.away.write(ops, by); });
const share = () => press("Share with everyone in Team");

beforeEach(() => {
  setUp(on(7, 9));
  lab.shared.rows = [row("a", { title: "Planning", host: me, attendees: [asha, ben], start: on(8, 12), end: on(8, 13) })];
  // As the Portal does: a version that was not the one seen is refused.
  lab.away.update.mockImplementation(async (id, value, o) => {
    if (o?.ifSeq !== undefined && o.ifSeq !== (lab.away.get(id)?.seq ?? 0)) throw new CollabConflictError(lab.away.get(id) as never);
    lab.away.write([{ op: "set", id, value }]);
    return lab.away.get(id) as never;
  });
});
afterEach(tearDown);

it("shares nothing until the button that says with whom is pressed, and then exactly what was filled in", async () => {
  await start();
  expect(root.querySelector(".grid-away")).toBeNull();
  await openDialog();
  expect(said()).toContain("Everyone in Team sees your name and all of this, on the schedule, until you delete it. Nobody is notified.");
  await type("First day", day(8));
  expect(field("Last day").value).toBe(day(8));
  await type("Last day", day(9));
  await type("Who covers for you (optional)", "asha");
  await type("A few words (optional)", "Back on Monday");
  expect(lab.away.update).not.toHaveBeenCalled();
  await share();
  expect(values()).toEqual([{ from: day(8), to: day(9), name: "Rico", words: "Back on Monday", cover: asha }]);
  expect(lab.away.rows[0]?.id).toMatch(/^[0-9a-f-]{36}~u1$/);
  expect(dialog()).toBeNull();
  expect(root.querySelector('[role="status"].notice, .notice')?.textContent).toContain("Everyone in Team can see that you are away from Thu, Feb 8 to Fri, Feb 9.");
  expect(line()).toEqual(["You are away, Asha covers, Thu, Feb 8 to Fri, Feb 9"]);
});

it("Enter in a field shares it, Escape shares nothing", async () => {
  await start();
  await openDialog();
  await act(async () => { need(dialog()?.querySelector("form"), "the form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await settle();
  expect(values()).toHaveLength(1);
  await press("Dismiss");
  await openDialog();
  await press("Add days away");
  await act(async () => { need(document.activeElement, "focus").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(dialog()).toBeNull();
  expect(values()).toHaveLength(1);
});

it("says what is wrong at its field, keeps what was typed, and writes nothing", async () => {
  lab.away.rows = [entry(me, 12, 14)];
  await start();
  await openDialog();
  await press("Add days away");
  await type("First day", day(9));
  await type("Last day", day(12));
  expect(said()).toContain("You already said you are away from Mon, Feb 12 to Wed, Feb 14. Change that one instead.");
  await share();
  expect(lab.away.update).not.toHaveBeenCalled();
  expect((document.activeElement as HTMLInputElement).value).toBe(day(9));
  await type("Last day", day(9));
  await type("Who covers for you (optional)", "Rico");
  expect(said()).toContain("Name somebody other than yourself.");
  await type("Who covers for you (optional)", "Asha, Ben");
  expect(said()).toContain("Name one person.");
  await type("Who covers for you (optional)", "");
  await share();
  expect(values()).toHaveLength(2);
});

it("one that has begun can be made shorter, and its first day stays", async () => {
  lab.away.rows = [entry(me, 5, 9, { words: "Back on Monday" })];
  await start();
  await openDialog();
  await press("Change Mon, Feb 5 to Fri, Feb 9");
  expect(field("First day").disabled).toBe(true);
  expect(document.activeElement).toBe(field("Last day"));
  await type("Last day", day(6));
  await press("Save for everyone in Team");
  expect(values()).toEqual([{ from: day(5), to: day(6), name: "Rico", words: "Back on Monday" }]);
  expect(root.textContent).toContain("Saved. You were away from Mon, Feb 5 to Tue, Feb 6.");
  expect(need(await more("Say you are away"), "the row").textContent).toContain("Everyone here sees which days");
});

it("deleted, nobody sees it, and one press brings it back", async () => {
  lab.away.rows = [entry(me, 7, 8), entry(me, 12, 14, {}, "k2"), entry(asha, 8, 8)];
  await start();
  await openDialog();
  await press("Delete Wed, Feb 7 to Thu, Feb 8");
  expect(lab.away.rows.map((r) => r.id)).toEqual(["k2~u1", "k1~u2"]);
  expect(said()).toContain("Deleted. Nobody here sees it any more.");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Change Mon, Feb 12 to Wed, Feb 14");
  await press("Undo");
  expect(lab.away.rows.find((r) => r.id === "k1~u1")?.value).toMatchObject({ from: day(7), to: day(8) });
  await press("Delete Wed, Feb 7 to Thu, Feb 8");
  await press("Delete Mon, Feb 12 to Wed, Feb 14");
  expect(said()).toContain("You have no days away here.");
  expect(document.activeElement?.textContent).toBe("Add days away");
  await press("Done");
  expect(line()).toEqual(["Asha away, Thu, Feb 8"]);
});

it("changed or deleted in another window meanwhile, it says so, keeps what was typed and goes with the next press", async () => {
  lab.away.rows = [entry(me, 12, 14)];
  await start();
  await openDialog();
  await press("Change Mon, Feb 12 to Wed, Feb 14");
  await type("Last day", day(16));
  await theirs([{ op: "set", id: "k1~u1", value: { from: day(12), to: day(13), name: "Rico" } }], me.id);
  await press("Save for everyone in Team");
  expect(said()).toContain("Your change was not saved. You changed these days somewhere else a moment ago.");
  expect(values()[0]?.to).toBe(day(13));
  expect(field("Last day").value).toBe(day(16));
  await theirs([{ op: "del", id: "k1~u1" }], me.id);
  await press("Save for everyone in Team");
  expect(said()).toContain("You deleted these days somewhere else a moment ago.");
  await press("Save for everyone in Team");
  expect(values()).toEqual([{ from: day(12), to: day(16), name: "Rico" }]);
});

it("refused, it says so in words that stay and keeps the form", async () => {
  await start();
  await openDialog();
  await type("A few words (optional)", "At the coast");
  lab.away.update.mockRejectedValueOnce(new CollabPermissionError("write", "viewer", "workspace", "no"));
  await share();
  expect(said()).toContain("This was not shared. Your role can no longer change what is shared here.");
  expect(field("A few words (optional)").value).toBe("At the coast");
  lab.away.update.mockRejectedValueOnce(new Error("The Portal did not answer."));
  await share();
  expect(said()).toContain("This was not shared. The Portal did not answer.");
  await share();
  expect(values()).toHaveLength(1);
});

it("offline, it cannot be shared and says why; what is there can be deleted", async () => {
  lab.away.status = "offline";
  lab.away.rows = [entry(me, 12, 14)];
  await start();
  await openDialog();
  await press("Add days away");
  expect(button("Share with everyone in Team")?.disabled).toBe(true);
  expect(said()).toContain("You are offline. You can share this when you are back online.");
  await press("Your days away");
  await press("Delete Mon, Feb 12 to Wed, Feb 14");
  expect(said()).toContain("Deleted here. The others stop seeing it once you are back online.");
});

it("a role that only reads sees who is away and has nothing to press", async () => {
  lab.shared.readOnly = true;
  lab.away.readOnly = true;
  lab.away.rows = [entry(asha, 7, 8, { words: "Back on Monday" }), entry(me, 7, 8)];
  await start();
  expect(line()).toEqual(["You and Asha away, Wed, Feb 7 to Thu, Feb 8"]);
  await click(root.querySelector<HTMLElement>(".away-run"), "the line");
  const about = need(document.querySelector(".away-about"), "who is away");
  expect(about.textContent).toContain("Back on Monday");
  expect(about.textContent).toContain("Your role can’t change or delete this any more.");
  expect(about.querySelectorAll("button")).toHaveLength(0);
  expect(await more("away")).toBeUndefined();
});

it("a personal workspace has none of it, and opens no room", async () => {
  lab.shared.scope.kind = "personal";
  lab.away.rows = [entry(asha, 7, 8)];
  await start();
  expect(lab.opened).not.toContain("schedule-away");
  expect(root.querySelector(".grid-away")).toBeNull();
  expect(await more("away")).toBeUndefined();
});

it("could not be loaded: More offers to try again", async () => {
  lab.awayError = new Error("no");
  await start();
  const retry = need(await more("Retry days away"), "the row");
  lab.awayError = undefined;
  await click(retry, "the row");
  await settle();
  expect(await more("Say you are away")).toBeTruthy();
});

it("the line counts when many are away; a press says who, until when, who covers and their words", async () => {
  lab.away.rows = [entry(asha, 6, 8, { cover: ben, words: "Back on Friday" }), entry(ben, 7, 7), ...Array.from({ length: 30 }, (_, i) => entry({ id: `p${i}`, name: `Person ${i} with a rather long name` }, 7, 7))];
  await start();
  expect(line()).toEqual(["Asha away, Ben covers, Tue, Feb 6", "32 away, Wed, Feb 7", "Asha away, Ben covers, Thu, Feb 8"]);
  const [, many] = root.querySelectorAll<HTMLElement>(".away-run");
  await click(many, "32 away");
  const [first] = document.querySelectorAll(".away-about li");
  expect(document.querySelectorAll(".away-about li")).toHaveLength(32);
  expect(first?.textContent).toBe("AshaTue, Feb 6 to Thu, Feb 8Ben covers, but is away tooBack on Friday");
  // What somebody changes while it is open is in it.
  await theirs([{ op: "del", id: "k1~u2" }]);
  expect(document.querySelectorAll(".away-about li")).toHaveLength(31);
});

it("their own opens from the line, and the keyboard comes back to it", async () => {
  lab.away.rows = [entry(me, 8, 9)];
  await start();
  await click(root.querySelector<HTMLElement>(".away-run"), "the line");
  await press("Change", need(document.querySelector(".away-about"), "who is away"));
  expect(field("First day").value).toBe(day(8));
  await press("Close");
  expect(document.activeElement).toBe(root.querySelector(".away-run"));
});

it("Day has the line too, also with everyone's day", async () => {
  lab.away.rows = [entry(asha, 7, 8)];
  await start();
  await press("Day");
  expect(line()).toEqual(["Asha away, Wed, Feb 7"]);
  await setLabs({ labsEveryonesDay: true });
  await click(await more("Everyone’s day"), "Everyone's day");
  expect(root.querySelector(".together .away-run")?.textContent).toContain("Asha away");
});

it("the event form warns beside the people, for the days it is on, and an Only me event is left alone", async () => {
  lab.away.rows = [entry(asha, 8, 9, { cover: ben })];
  await start();
  await press("New event");
  await click(buttons().find((b) => b.textContent?.startsWith("More options")), "More options");
  await type("People", "Asha");
  const warned = () => dialog()?.querySelector(".suit")?.textContent ?? "";
  expect(warned()).toBe("");
  await type("Date", day(8));
  expect(warned()).toBe("Asha is away from Thu, Feb 8 to Fri, Feb 9. Ben covers.");
  await type("Date", day(10));
  expect(warned()).toBe("");
  // A warning stops nobody.
  await type("Date", day(8));
  await type("Title", "Review");
  await press("Create event");
  expect(lab.shared.rows).toHaveLength(2);
  await press("New event");
  await click(buttons().find((b) => b.textContent?.startsWith("More options")), "More options");
  await type("People", "Asha");
  await type("Date", day(8));
  expect(said()).toContain("Asha is away");
  await press("Only me");
  expect(said()).not.toContain("Asha is away");
});

it("a date of a series is warned about by its own day, not the first one", async () => {
  lab.shared.rows = [row("a", { title: "Standup", host: me, attendees: [asha], start: on(5, 12), end: on(5, 13), repeat: "daily" })];
  lab.away.rows = [entry(asha, 5, 7), entry(ben, 5, 9)];
  await start();
  const open = (d: number) => click(root.querySelector<HTMLElement>(`[data-day="${day(d)}"] .ev-body`), `the ${d}th`);
  await open(8);
  expect(dialog()?.querySelector(".suit-clash")?.textContent).toBe("");
  await press("Cancel");
  await open(7);
  expect(dialog()?.querySelector(".suit-clash")?.textContent).toBe("Asha is away from Mon, Feb 5 to Wed, Feb 7.");
});

it("asking which time suits says who is away, and offers no day of theirs", async () => {
  lab.away.rows = [entry(asha, 7, 9)];
  await start();
  await press("New event");
  await click(buttons().find((b) => b.textContent?.startsWith("More options")), "More options");
  await type("Title", "Review");
  await type("People", "Asha");
  await press("Ask which time suits");
  const dates = [...document.querySelectorAll<HTMLInputElement>('.which-offer input[type="date"]')];
  expect(dates.slice(1).every((d) => d.value > day(9))).toBe(true);
  const [first] = dates;
  await act(async () => { const input = need(first, "a date"); input.value = day(8); input.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(dialog()?.querySelector(".which-clash")?.textContent).toContain("Asha is away then");
});

const order = (people: Person[]) => { lab.talk.rows = [{ id: turnsId("a"), seq: 5, by: asha.id, value: { name: "Asha", at: 0, orders: [{ key: "00000000-0000-0000-0000-000000000001", start: on(7, 12), of: on(7, 12), first: 0, people }] } }]; };
const standup = () => { lab.shared.rows = [row("a", { title: "Standup", host: asha, attendees: [me, ben], start: on(7, 12), end: on(7, 14), repeat: "weekdays" })]; };
const today = () => click(root.querySelector<HTMLElement>(`[data-day="${day(7)}"] .ev-body`), "today's");
const turns = () => document.querySelector<HTMLElement>(".turns");

it("leading on a day away, it says so and offers a swap only with whoever is here", async () => {
  standup();
  order([me, asha, ben]);
  lab.away.rows = [entry(me, 7, 7), entry(asha, 7, 7)];
  await start();
  await today();
  expect(turns()?.textContent).toContain("You are away that day. Swap it with somebody who is here:");
  expect(buttons(need(turns(), "turns")).map((b) => b.textContent)).toContain("Swap with Ben for Fri, Feb 9");
  await press("Swap with Ben for Fri, Feb 9");
  expect(turns()?.querySelector(".turns-now")?.textContent).toBe("Ben leads");
  expect(turns()?.textContent).not.toContain("away that day");
});

it("says when nobody can swap, and tells the others who leads is away without a button they cannot use", async () => {
  standup();
  order([me, asha]);
  lab.away.rows = [entry(me, 7, 7), entry(asha, 7, 7)];
  await start();
  await today();
  expect(turns()?.textContent).toContain("You are away that day. Everyone who could swap is away on one of the two days.");
  expect(turns()?.textContent).not.toContain("Swap with");
  await act(async () => { order([asha, me]); lab.talk.tell(); });
  expect(turns()?.textContent).toContain("Asha is away that day. Asha can swap it with somebody else.");
});

it("deletes this person's days a month after they are over, once, and nobody else's", async () => {
  const old = { from: "2023-12-01", to: "2023-12-02" };
  lab.away.rows = [entry(me, 7, 7, old), entry(asha, 7, 7, old), entry(me, 1, 2, {}, "k2")];
  await start();
  expect(lab.away.rows.map((r) => r.id)).toEqual(["k1~u2", "k2~u1"]);
  expect(lab.away.batch).toHaveBeenCalledTimes(1);
});

const card = (id = "a") => need(root.querySelector<HTMLElement>(`button[data-event="${id}"]`), "the event");
const shift = async (key: string, id = "a") => { await act(async () => { card(id).dispatchEvent(new KeyboardEvent("keydown", { key, altKey: true, bubbles: true, cancelable: true })); }); await settle(); };
/** Until the moving has rested: nothing jumps under a nudge with the keys. */
const rest = () => act(async () => { await new Promise((r) => setTimeout(r, 520)); });
const banner = () => [...root.querySelectorAll(".notice")].map((n) => n.textContent).join(" ");
const starts = (id = "a") => (need(lab.shared.get(id), "the event").value as { start: number }).start;

it("an event moved onto a day when somebody on it is away stays moved, and says so until that is undone", async () => {
  lab.toast = vi.fn();
  lab.away.rows = [entry(asha, 9, 9, { cover: ben })];
  await start();
  // Another time on its own day is nothing to say.
  await shift("ArrowDown"); await rest();
  expect(banner()).not.toContain("away");
  await shift("ArrowRight");
  expect(new Date(starts()).getDate()).toBe(9);
  expect(banner()).not.toContain("away");
  await rest();
  expect(banner()).toContain("Asha is away on Fri, Feb 9. Ben covers.");
  await shift("ArrowLeft"); await rest();
  expect(banner()).not.toContain("away");
  await shift("ArrowRight"); await rest();
  expect(banner()).toContain("away");
  await act(async () => { need(lab.onCommand, "command listener")({ name: "toast.action", args: { action: "Undo" } }); await new Promise((r) => setTimeout(r, 0)); });
  expect(new Date(starts()).getDate()).toBe(8);
  expect(banner()).not.toContain("away");
});

it("says nothing of an Only me event, of somebody who is not on it, or of a day that is over", async () => {
  lab.away.rows = [entry(asha, 9, 9), entry(ben, 5, 6)];
  lab.shared.rows = [row("a", { title: "Planning", host: me, attendees: [ben], start: on(8, 12), end: on(8, 13) }), row("b", { title: "Review", host: me, attendees: [ben], start: on(7, 12), end: on(7, 13) })];
  lab.mine.rows = [row("own", { title: "Call Asha", host: me, attendees: [asha], start: on(8, 15), end: on(8, 16) })];
  await start();
  await shift("ArrowRight");
  await act(async () => { card("own").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true, cancelable: true })); });
  await settle();
  await rest();
  await shift("ArrowLeft", "b"); await rest();
  expect(new Date(starts("b")).getDate()).toBe(6);
  expect(banner()).not.toContain("away");
});

it("a repeating event says that every time moved and who is away, and changing only that date still says who", async () => {
  lab.away.rows = [entry(asha, 9, 9)];
  lab.shared.rows = [row("a", { title: "Planning", host: me, attendees: [asha], start: on(8, 12), end: on(8, 13), repeat: "weekly" })];
  await start();
  await shift("ArrowRight"); await rest();
  expect(banner()).toContain("This event was changed every time it repeats. Asha is away on Fri, Feb 9.");
  await click(buttons(root).find((b) => b.textContent?.startsWith("Change only")), "only that date");
  await settle();
  expect(banner()).toContain("Asha is away on Fri, Feb 9.");
  expect(banner()).not.toContain("every time");
});

it("asks before a form that was filled in is lost to Escape, and not for one that was only opened", async () => {
  const pressEscape = () => act(async () => { need(document.activeElement, "focus").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await start();
  await openDialog();
  await pressEscape();
  expect(dialog()).toBeNull();
  await openDialog();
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
  expect(lab.away.update).not.toHaveBeenCalled();
});

it("offers to ask whoever covers once the days have begun, with the same days and words, and says when that comes for later ones", async () => {
  const away = vi.fn(), collab = mini.collab as MiniCollab;
  collab.away = away;
  await start();
  await openDialog();
  await type("Last day", day(9));
  await type("Who covers for you (optional)", "asha");
  expect(said()).toContain("They are not told yet. You can ask them once this is shared.");
  await type("A few words (optional)", "Back on Monday");
  await share();
  expect(away).not.toHaveBeenCalled();
  await press("Ask Asha to cover…");
  expect(away).toHaveBeenCalledExactlyOnceWith({ from: day(7), to: day(9), words: "Back on Monday", cover: asha });
  expect(button("Ask Asha to cover…")).toBeUndefined();

  // Days that have not begun: what a person says of themselves counts at once, so it waits for the first of them.
  await openDialog(); await press("Add days away");
  await type("First day", day(20));
  await type("Who covers for you (optional)", "asha");
  expect(said()).toContain("Mini offers to ask them on your first day.");
  await share();
  expect(root.querySelector(".notice")?.textContent).toContain("On the first day, Mini offers to ask Asha to cover.");
  expect(button("Ask Asha to cover…")).toBeUndefined();
  delete collab.away;
});

it("the offer to ask who covers stays behind with the schedule it was made in", async () => {
  const away = vi.fn(), collab = mini.collab as MiniCollab;
  collab.away = away;
  await start();
  await openDialog();
  await type("Who covers for you (optional)", "asha");
  await share();
  expect(button("Ask Asha to cover…")).toBeTruthy();
  await act(async () => { lab.onScope?.({ key: "another", kind: "workspace" }); });
  await settle();
  expect(button("Ask Asha to cover…")).toBeUndefined();
  expect(root.querySelector(".notice")).toBeNull();
  delete collab.away;
});
