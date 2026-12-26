// @vitest-environment happy-dom
// Open hours, in the whole app: a person offers times and stops them, and the others take one, which is then an event like any other.
import { CollabConflictError } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, ben, button, buttons, click, field, lab, me, need, press, root, row, setLabs, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import type { Person, ScheduleEvent } from "../src/model";
import type { OpenValue } from "../src/openHours";

// Wednesday 7 February 2024, nine in the morning.
const on = (d: number, h = 0, m = 0) => new Date(2024, 1, d, h, m).getTime();
const day = (d: number) => `2024-02-${String(d).padStart(2, "0")}`;
const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); await settle(); };
const entry = (p: Person, d: number, o: Partial<OpenValue> = {}, key = "a".repeat(32)) => ({ id: `${key}~${p.id}`, by: p.id, seq: 5, value: { day: day(d), from: 840, to: 960, each: 30, zone, name: p.name, ...o } });
const dialog = () => document.querySelector<HTMLElement>('.mini-dialog[role="dialog"]');
const said = () => dialog()?.textContent ?? "";
const line = () => [...root.querySelectorAll<HTMLElement>(".open-run")].map((b) => b.getAttribute("aria-label"));
const more = async (text: string) => { await press("More"); return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.includes(text)); };
const slots = () => buttons(need(dialog(), "dialog")).filter((b) => b.closest(".open-slots")).map((b) => b.textContent);
const values = () => lab.open.rows.map((r) => r.value as OpenValue);
const made = () => lab.shared.rows.filter((r) => r.id.startsWith("open-"));

beforeEach(() => {
  setUp(on(7, 9));
  // As the Portal does: only one can create an entry, and it says who wrote it.
  lab.shared.update.mockImplementation(async (id, value, ...rest: unknown[]) => {
    const o = rest[0] as { ifSeq?: number } | undefined, had = lab.shared.get(id);
    if (o?.ifSeq !== undefined && o.ifSeq !== (had?.seq ?? 0)) throw new CollabConflictError(had as never);
    const made = { id, value, seq: ++lab.shared.seq, by: me.id };
    lab.shared.rows = [...lab.shared.rows.filter((r) => r.id !== id), made];
    lab.shared.tell();
    return made;
  });
});
afterEach(tearDown);

it("offers nothing until the button that names who will see it is pressed, and says what is shared", async () => {
  await start();
  await click(await more("Offer times to meet"), "the row");
  expect(said()).toContain("Everyone in Team sees your name and these times.");
  expect(said()).toContain("A time that is taken becomes an event with both names, which everyone here can see.");
  expect(said()).toContain("also for your Only me events on this computer, and nobody is told why.");
  await type("What it is for (optional)", "Design questions");
  await type("Day", day(13));
  await click(need(dialog(), "dialog").querySelector<HTMLElement>('input[type="checkbox"]'), "every week");
  expect(said()).toContain("4 times: Every Tuesday, 2 – 4 PM.");
  expect(lab.open.update).not.toHaveBeenCalled();
  await press("Share with everyone in Team");
  expect(values()).toEqual([{ day: day(13), from: 840, to: 960, each: 30, zone, name: "Rico", weekly: true, words: "Design questions" }]);
  expect(lab.open.rows[0]?.id).toMatch(/^[0-9a-f]{32}~u1$/);
  expect(dialog()).toBeNull();
  expect(root.textContent).toContain("Everyone in Team can take a time with you: Every Tuesday, 2 – 4 PM.");
  // Their own offer is no line over their own week.
  expect(line()).toEqual([]);
});

it("says what is wrong at its field and writes nothing", async () => {
  await start();
  await click(await more("Offer times to meet"), "the row");
  await type("To", "13:00");
  expect(said()).not.toContain("The end is before the start.");
  await press("Share with everyone in Team");
  expect(said()).toContain("The end is before the start.");
  expect(document.activeElement).toBe(field("To"));
  expect(lab.open.update).not.toHaveBeenCalled();
});

it("leaves out what an Only me event covers from the first moment, and follows it, with no word of it", async () => {
  lab.mine.rows = [row("p", { title: "Dentist", start: on(8, 14, 10), end: on(8, 14, 40) })];
  await start();
  await click(await more("Offer times to meet"), "the row");
  await press("Share with everyone in Team");
  const out = () => Object.values(values()[0]?.out ?? {});
  expect(out()).toEqual([[on(8, 14), on(8, 14, 30)]]);
  expect(JSON.stringify(lab.open.rows)).not.toContain("Dentist");
  await act(async () => { lab.mine.rows = []; lab.mine.tell(); });
  await settle(); await settle();
  expect(out()).toEqual([]);
});

it("lists their own, stops one and brings it back", async () => {
  lab.open.rows = [entry(me, 8, { words: "Design questions" })];
  lab.shared.rows = [row(`open-${"a".repeat(32)}-${on(8, 14).toString(36)}`, { host: asha, attendees: [me], start: on(8, 14), end: on(8, 14, 30) })];
  await start();
  await click(await more("Your open hours"), "the row");
  expect(said()).toContain("Thu, Feb 8, 2 – 4 PM");
  expect(said()).toContain("1 taken, 3 open times in the next 8 weeks");
  await press("Stop offering Thu, Feb 8, 2 – 4 PM");
  expect(lab.open.rows).toEqual([]);
  expect(said()).toContain("Times that were taken stay on the schedule.");
  expect(document.activeElement?.textContent).toContain("Offer more times");
  await press("Undo", need(dialog(), "dialog"));
  expect(lab.open.rows).toHaveLength(1);
});

it("a teammate finds the day, takes a time with one press, and it is an event of the two", async () => {
  lab.toast = vi.fn();
  lab.open.rows = [entry(asha, 8, { words: "Design questions" })];
  lab.shared.rows = [row("x", { host: ben, attendees: [asha], start: on(8, 15), end: on(8, 15, 30) })];
  await start();
  expect(line()).toEqual(["Asha: 3 open, Thu, Feb 8"]);
  await click(root.querySelector<HTMLElement>(".open-run"), "the line");
  await settle();
  expect(dialog()?.getAttribute("aria-label") ?? said()).toContain("Open times with Asha");
  expect(slots()).toEqual(["2 PM", "2:30 PM", "3:30 PM"]);
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Take Thu, Feb 8, 2 – 2:30 PM");
  expect(said()).toContain("everyone in Team can see it");
  await type("What you would like to talk about (optional)", "The new form");
  await press("Take Thu, Feb 8, 2:30 – 3 PM");
  expect(dialog()).toBeNull();
  expect(made().map((r) => r.value)).toEqual([{ title: "Design questions: Rico and Asha", kind: "meeting", start: on(8, 14, 30), end: on(8, 15), host: me, attendees: [asha], notes: "The new form" } satisfies ScheduleEvent]);
  expect(lab.toast).toHaveBeenCalledWith("Took Tomorrow, 2:30 – 3 PM with Asha", "Undo");
  expect(line()).toEqual(["Asha: 2 open, Thu, Feb 8"]);
  await act(async () => { lab.onCommand?.({ name: "toast.action", args: { action: "Undo" } }); });
  await settle();
  expect(made()).toEqual([]);
  expect(line()).toEqual(["Asha: 3 open, Thu, Feb 8"]);
});

it("somebody was first: says so, keeps what was typed, and another time can be taken", async () => {
  lab.open.rows = [entry(asha, 8)];
  await start();
  await click(root.querySelector<HTMLElement>(".open-run"), "the line");
  await type("What you would like to talk about (optional)", "The new form");
  const as = lab.shared.update.getMockImplementation();
  lab.shared.update.mockImplementationOnce(async (id, value) => {
    const theirs = { id, value: { ...(value as ScheduleEvent), host: ben }, seq: ++lab.shared.seq, by: ben.id };
    lab.shared.rows = [...lab.shared.rows, theirs];
    lab.shared.tell();
    throw new CollabConflictError(theirs as never);
  });
  await press("Take Thu, Feb 8, 2 – 2:30 PM");
  expect(said()).toContain("Someone else took 2 PM a moment before you. Choose another time.");
  expect(field("What you would like to talk about (optional)").value).toBe("The new form");
  expect(slots()).toEqual(["2:30 PM", "3 PM", "3:30 PM"]);
  expect(dialog()?.contains(document.activeElement)).toBe(true);
  expect(as).toBeTruthy();
  await press("Take Thu, Feb 8, 3 – 3:30 PM");
  expect(made()).toHaveLength(2);
  expect(dialog()).toBeNull();
});

it("the last time goes while the dialog is open: it says so, and the keyboard stays in it", async () => {
  lab.open.rows = [entry(asha, 8, { from: 840, to: 870 })];
  await start();
  await click(root.querySelector<HTMLElement>(".open-run"), "the line");
  await settle();
  await act(async () => { lab.open.write([{ op: "del", id: `${"a".repeat(32)}~u2` }], asha.id); });
  await settle();
  expect(said()).toContain("There are no open times left here. They were taken, or are no longer offered.");
  expect(dialog()?.contains(document.activeElement)).toBe(true);
  expect(line()).toEqual([]);
});

it("several offers are chosen from first, and the one that is open is named for the team", async () => {
  lab.open.rows = [entry(asha, 8, { words: "Design questions" }), entry(ben, 9, { each: 60 }, "b".repeat(32))];
  await start();
  await click(await more("Take an open time"), "the row");
  expect(said()).toContain("4 open times, the next one Thu, Feb 8, 2 PM");
  await press("See times with Ben");
  expect(slots()).toEqual(["2 PM", "3 PM"]);
  expect(lab.sharedItems.at(-1)).toEqual({ key: `open-hours:${"b".repeat(32)}~u3`, title: "Open times with Ben" });
  await press("All open times");
  expect(lab.sharedItems.at(-1)).toBeNull();
  await press("Close");
  await act(async () => { need(lab.onShared, "listener")(`open-hours:${"a".repeat(32)}~u2`); });
  expect(slots()).toHaveLength(4);
  await press("Close");
  await act(async () => { need(lab.onShared, "listener")("open-hours:gone~u2"); });
  expect(said()).toContain("no longer offered");
});

it("a viewer sees the times and can press none", async () => {
  lab.shared.readOnly = lab.open.readOnly = true;
  lab.open.rows = [entry(asha, 8)];
  await start();
  await click(root.querySelector<HTMLElement>(".open-run"), "the line");
  expect(said()).toContain("Your role can see these times, but not take one.");
  expect(slots()).toEqual([]);
  expect(dialog()?.querySelectorAll(".open-slot")).toHaveLength(4);
  await press("Close");
  expect(await more("Offer times to meet")).toBeUndefined();
});

it("offline nothing can be taken, and it says so", async () => {
  lab.open.status = lab.shared.status = "offline";
  lab.open.rows = [entry(asha, 8)];
  await start();
  await click(root.querySelector<HTMLElement>(".open-run"), "the line");
  expect(said()).toContain("You are offline. You can take a time when you are back online.");
  expect(slots()).toEqual([]);
});

it("a personal workspace has none of it, and a room that fails to open can be tried again", async () => {
  lab.shared = new (lab.shared.constructor as typeof import("./labsHarness").FakeRoom)({ key: "p", kind: "personal", label: { workspace: "Me" }, self: me });
  await start();
  expect(lab.opened).not.toContain("schedule-open");
  expect(line()).toEqual([]);
  await act(async () => render(null, root));
  setUp(on(7, 9));
  lab.openError = new Error("no");
  await start();
  lab.openError = undefined;
  lab.open.rows = [entry(asha, 8)];
  await click(await more("Retry open hours"), "retry");
  await settle();
  expect(line()).toHaveLength(1);
});

it("a time taken as the connection goes is said to be waiting, and when somebody else had it, that is said too", async () => {
  lab.open.rows = [entry(asha, 8)];
  let tell: ((c: { id: string }) => void) | undefined, id = "";
  lab.shared.subscribe = ((name: string, fn: typeof tell) => { if (name === "conflict") tell = fn; return () => { tell = undefined; }; }) as never;
  await start();
  await click(root.querySelector<HTMLElement>(".open-run"), "the line");
  lab.shared.update.mockImplementationOnce(async (key, value) => { id = key; return { id: key, value, seq: 0, pending: true }; });
  await press("Take Thu, Feb 8, 2 – 2:30 PM");
  expect(said()).toContain("You went offline before this was confirmed. 2 PM is yours only if nobody else takes it before you are back online.");
  await press("Close");
  await act(async () => { need(tell, "listener")({ id }); });
  expect(root.textContent).toContain("Someone else took Thu, Feb 8, 2 PM, before you were back online, so it is not yours.");
  expect(tell).toBeUndefined();
});

const claim = (h: number, m = 0) => row(`open-${"a".repeat(32)}-${on(8, h, m).toString(36)}`, { host: asha, attendees: [me], start: on(8, h, m), end: on(8, h, m + 30) });
const strict = () => lab.open.update.mockImplementation(async (id, value, o) => {
  if (o?.ifSeq !== undefined && o.ifSeq !== (lab.open.get(id)?.seq ?? 0)) throw new CollabConflictError(lab.open.get(id) as never);
  lab.open.write([{ op: "set", id, value }]);
  return lab.open.get(id) as never;
});
const change = async () => { await click(await more("Your open hours"), "the row"); await press("Change Thu, Feb 8, 2 – 4 PM"); };

it("one is changed in place: what was taken outside the new hours is said first and stays as it is", async () => {
  strict();
  lab.open.rows = [entry(me, 8, { words: "Design questions" })];
  lab.shared.rows = [claim(14), claim(15)];
  const before = structuredClone(lab.shared.rows);
  await start();
  await change();
  expect(said()).toContain("Change your open hours");
  expect(["What it is for (optional)", "Day", "From", "To"].map((l) => field(l).value)).toEqual(["Design questions", day(8), "14:00", "16:00"]);
  expect(document.activeElement).toBe(field("What it is for (optional)"));
  expect(said()).not.toContain("outside these hours");
  await type("From", "15:00");
  await type("To", "17:00");
  expect(said()).toContain("One time that was taken is outside these hours: Thu, Feb 8, 2 PM with Asha. It stays on the schedule as it is.");
  await type("What it is for (optional)", "Anything");
  expect(lab.open.update).not.toHaveBeenCalled();
  await press("Save for everyone in Team");
  expect(lab.open.rows.map((r) => r.id)).toEqual([`${"a".repeat(32)}~u1`]);
  expect(values()).toEqual([{ day: day(8), from: 900, to: 1020, each: 30, zone, name: "Rico", words: "Anything" }]);
  expect(lab.shared.rows).toEqual(before);
  expect(root.textContent).toContain("Saved. Everyone in Team can take a time with you: Thu, Feb 8, 3 – 5 PM.");
});

it("changed or stopped in another window meanwhile, it says so, keeps what was typed and goes with the next press", async () => {
  strict();
  lab.open.rows = [entry(me, 8)];
  await start();
  await change();
  await type("To", "17:00");
  await act(async () => { lab.open.write([{ op: "set", id: `${"a".repeat(32)}~u1`, value: { ...entry(me, 8).value, from: 780 } }]); });
  await press("Save for everyone in Team");
  expect(said()).toContain("Your change was not saved. You changed these hours somewhere else a moment ago.");
  expect(field("To").value).toBe("17:00");
  expect(values()[0]?.from).toBe(780);
  await act(async () => { lab.open.write([{ op: "del", id: `${"a".repeat(32)}~u1` }]); });
  await press("Save for everyone in Team");
  expect(said()).toContain("You stopped these hours somewhere else a moment ago.");
  expect(values()).toEqual([]);
  await press("Save for everyone in Team");
  expect(values()).toMatchObject([{ from: 840, to: 1020 }]);
});

it("a version that only leaves other times out is no change to be told about, and what was left out stays so", async () => {
  strict();
  lab.open.rows = [entry(me, 8)];
  await start();
  await change();
  await type("To", "17:00");
  // Another computer of theirs left out half past two.
  await act(async () => { lab.open.write([{ op: "set", id: `${"a".repeat(32)}~u1`, value: { ...entry(me, 8).value, out: { other: [on(8, 14, 30)] } } }]); });
  await press("Save for everyone in Team");
  expect(values()).toMatchObject([{ to: 1020, out: { other: [on(8, 14, 30)] } }]);
});

it("offline, or once their role can only read, nothing is changed and the form says why", async () => {
  lab.open.rows = [entry(me, 8)];
  await start();
  await change();
  await type("To", "17:00");
  await act(async () => { lab.open.status = "offline"; lab.open.tell(); });
  expect(button("Save for everyone in Team")?.disabled).toBe(true);
  expect(said()).toContain("You are offline. You can share this when you are back online.");
  await act(async () => { lab.open.status = "live"; lab.open.readOnly = true; lab.open.tell(); });
  expect(button("Save for everyone in Team")?.disabled).toBe(true);
  expect(said()).toContain("Your role can no longer share anything here.");
  expect(field("To").value).toBe("17:00");
  expect(lab.open.update).not.toHaveBeenCalled();
});

it("a new offer starts from the person's own working hours, only while they have set some", async () => {
  const ten = { from: 600, to: 960 };
  lab.settings = { labsWorkHours: true, workingHours: { days: [null, ten, ten, ten, null, ten, null], lunch: null } };
  await start();
  await click(await more("Offer times to meet"), "the row");
  // Thursday is a day off.
  expect([field("Day").value, field("From").value, field("To").value]).toEqual([day(9), "10:00", "16:00"]);
  await press("Cancel");
  await setLabs({ workingHours: lab.settings.workingHours });
  await click(await more("Offer times to meet"), "the row");
  expect([field("Day").value, field("From").value, field("To").value]).toEqual([day(8), "14:00", "16:00"]);
  expect(lab.open.update).not.toHaveBeenCalled();
});

it("asks before a form that was filled in is lost to Escape, and not for one that was only opened", async () => {
  const pressEscape = () => act(async () => { need(document.activeElement, "focus").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await start();
  await click(await more("Offer times to meet"), "the row");
  await pressEscape();
  expect(dialog()).toBeNull();
  await click(await more("Offer times to meet"), "the row");
  field("What it is for (optional)").focus();
  await type("What it is for (optional)", "Back soon");
  await pressEscape();
  expect(document.body.textContent).toContain("Leave without saving?");
  await press("Keep editing");
  expect(field("What it is for (optional)").value).toBe("Back soon");
  // As it was opened again: nothing to lose.
  await type("What it is for (optional)", "");
  await pressEscape();
  expect(dialog()).toBeNull();
  expect(lab.open.update).not.toHaveBeenCalled();
});
