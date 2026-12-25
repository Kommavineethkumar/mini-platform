// @vitest-environment happy-dom
// Share when you are busy, in the whole app: the choice under Only me and in the More menu, what is written, and what others see.
import { CollabPermissionError } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, ben, button, buttons, click, field, lab, me, need, press, root, row, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { BUSY_DEVICE_KEY, HOW_IT_WORKS, WHAT_OTHERS_SEE, type BusyTimes } from "../src/busy";
import { addDays } from "../src/model";

// Wednesday 7 February 2024, nine in the morning.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const DEVICE = "this-computer";
const MINE = `${DEVICE}~${me.id}`;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
  await settle();
};
const box = () => [...document.querySelectorAll<HTMLElement>('[role="checkbox"], input[type="checkbox"]')].find((c) => (c.closest("label, .busy-choice")?.textContent ?? "").includes("Share when I’m busy"));
const ticked = () => { const b = need(box(), "the choice"); return b instanceof HTMLInputElement ? b.checked : b.getAttribute("aria-checked") === "true"; };
const dialog = () => need(document.querySelector<HTMLElement>('[role="dialog"]'), "the dialog");
const said = () => dialog().textContent ?? "";
const onlyMe = async () => { await press("New event"); await press("Only me"); };
const more = async () => { await press("More"); return [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((b) => b.textContent?.includes("Share when I’m busy")); };
const entry = (person: { id: string }, spans: [number, number][], o: { device?: string; by?: string; at?: number; to?: number } = {}) =>
  ({ id: `${o.device ?? "their-computer"}~${person.id}`, by: o.by ?? person.id, seq: 5, at: o.at ?? on(7, 8), value: { to: o.to ?? on(35, 0), spans } });
const written = () => (lab.busy.get(MINE)?.value as BusyTimes | undefined)?.spans;
const alreadyOn = () => { lab.kv.set(BUSY_DEVICE_KEY, DEVICE); lab.busy.rows = [entry(me, [[on(7, 12), on(7, 13)]], { device: DEVICE, to: addDays(on(7, 0), 28) })]; };

beforeEach(() => {
  setUp(on(7, 9));
  lab.shared.rows = [row("a", { title: "Planning", host: me, attendees: [asha, ben], start: on(8, 12), end: on(8, 13) })];
  lab.mine.rows = [row("p", { title: "Dentist", notes: "Room 4", start: on(7, 12, 5), end: on(7, 12, 50) })];
});
afterEach(tearDown);

it("is off until it is turned on: nothing is written, and Only me says it is not shared", async () => {
  await start();
  await press("New event");
  expect(box()).toBeUndefined();
  await press("Only me");
  expect(ticked()).toBe(false);
  expect(said()).toContain("Stays on this device. It is not shared and not synced to anyone.");
  expect(said()).toContain(WHAT_OTHERS_SEE);
  expect(said()).toContain(HOW_IT_WORKS);
  expect(lab.busy.update).not.toHaveBeenCalled();
  expect(lab.busy.batch).not.toHaveBeenCalled();
  expect(lab.kv.has(BUSY_DEVICE_KEY)).toBe(false);
});

it("turned on, it writes times and nothing else, and Only me says what others know", async () => {
  await start();
  await onlyMe();
  await click(box(), "the choice");
  expect(ticked()).toBe(true);
  expect(lab.busy.rows).toHaveLength(1);
  const [made] = lab.busy.rows;
  expect(made?.id).toBe(`${lab.kv.get(BUSY_DEVICE_KEY)}~${me.id}`);
  expect(made?.value).toEqual({ to: addDays(on(7, 0), 28), spans: [[on(7, 12), on(7, 13)]] });
  expect(JSON.stringify(lab.busy.rows)).not.toMatch(/Dentist|Room 4|Planning|Rico/);
  expect(said()).toContain("Others here see only that you are busy then.");
  expect(said()).not.toContain("not shared");
  // It is no part of the event being written.
  expect(lab.mine.update).not.toHaveBeenCalled();
});

it("follows the Only me events, and a change that says nothing new writes nothing", async () => {
  alreadyOn();
  await start();
  expect(lab.busy.update).not.toHaveBeenCalled();
  await act(async () => { await lab.mine.update("p", { ...(lab.mine.get("p")?.value as object), title: "Vet" }); });
  await settle();
  expect(lab.busy.update).not.toHaveBeenCalled();
  await act(async () => { await lab.mine.update("q", row("q", { title: "Interview", start: on(8, 9), end: on(8, 10) }).value); });
  await settle();
  expect(written()).toEqual([[on(7, 12), on(7, 13)], [on(8, 9), on(8, 10)]]);
  await act(async () => { await lab.mine.remove("p"); });
  await settle();
  expect(written()).toEqual([[on(8, 9), on(8, 10)]]);
});

it("brings old times up to date when Schedule opens", async () => {
  lab.kv.set(BUSY_DEVICE_KEY, DEVICE);
  lab.busy.rows = [entry(me, [[on(1, 9), on(1, 10)], [on(7, 15), on(7, 16)]], { device: DEVICE, to: on(28, 0), at: on(1, 8) })];
  await start();
  expect(written()).toEqual([[on(7, 12), on(7, 13)]]);
});

it("turned off, it takes back everything this person shared from every computer, and nothing of anyone else's", async () => {
  alreadyOn();
  lab.busy.rows.push(entry(me, [[on(9, 9), on(9, 10)]], { device: "other-computer" }), entry(asha, [[on(7, 9), on(7, 10)]]));
  await start();
  await onlyMe();
  expect(said()).toContain("Turning it off stops your other computers too.");
  await click(box(), "the choice");
  expect(lab.busy.rows.map((r) => r.id)).toEqual(["their-computer~u2"]);
  expect(ticked()).toBe(false);
  expect(said()).toContain("It is not shared and not synced to anyone.");
  // A later Only me event is no reason to begin again.
  await act(async () => { await lab.mine.update("q", row("q", { start: on(8, 9), end: on(8, 10) }).value); });
  await settle();
  expect(lab.busy.rows).toHaveLength(1);
});

it("taken back in another window, it stays taken back", async () => {
  alreadyOn();
  await start();
  await act(async () => { lab.busy.write([{ op: "del", id: MINE }]); });
  await act(async () => { await lab.mine.update("q", row("q", { start: on(8, 9), end: on(8, 10) }).value); });
  await settle();
  expect(lab.busy.rows).toEqual([]);
  await onlyMe();
  expect(ticked()).toBe(false);
});

it("turned on in another window of this computer, this one keeps it up to date too", async () => {
  await start();
  lab.kv.set(BUSY_DEVICE_KEY, DEVICE);
  await act(async () => { lab.busy.write([{ op: "set", id: MINE, value: { to: addDays(on(7, 0), 28), spans: [[on(7, 12), on(7, 13)]] } }]); });
  await settle();
  await onlyMe();
  expect(ticked()).toBe(true);
  await act(async () => { await lab.mine.remove("p"); });
  await settle();
  expect(written()).toEqual([]);
});

it("says when another computer shares, does not join in by itself, and can stop it", async () => {
  lab.busy.rows = [entry(me, [[on(9, 9), on(9, 10)]], { device: "other-computer" })];
  await start();
  expect(lab.busy.rows).toHaveLength(1);
  await onlyMe();
  expect(ticked()).toBe(false);
  expect(said()).toContain("Another computer of yours shares when you are busy here.");
  await press("Stop sharing");
  expect(lab.busy.rows).toEqual([]);
  expect(said()).not.toContain("Another computer");
});

it("can be found again in More, where one press turns it on and one takes it back", async () => {
  await start();
  const off = need(await more(), "the row");
  expect(off.getAttribute("aria-current")).toBeNull();
  expect(off.textContent).toContain(WHAT_OTHERS_SEE.replace(/\.$/, ""));
  await click(off, "the row");
  expect(lab.busy.rows).toHaveLength(1);
  expect(root.textContent).toContain(WHAT_OTHERS_SEE);
  const onNow = need(await more(), "the row");
  expect(onNow.getAttribute("aria-current")).toBe("true");
  await click(onNow, "the row");
  expect(lab.busy.rows).toEqual([]);
  expect(root.textContent).toContain("Others here no longer see when you are busy.");
});

it("shows nothing of it in a personal workspace, and opens no room", async () => {
  lab.shared.scope.kind = "personal";
  await start();
  expect(lab.opened).not.toContain("schedule-busy");
  expect(await more()).toBeUndefined();
});

it("a role that can only read gets no control, and is told what it left behind", async () => {
  alreadyOn();
  lab.busy.readOnly = true;
  await start();
  await onlyMe();
  expect(box()).toBeUndefined();
  expect(said()).toMatch(/You shared when you are busy here before your role changed\. Your role can’t take it back; the last of those times is on .*7\./);
  await press("Cancel");
  expect(await more()).toBeUndefined();
  expect(lab.busy.update).not.toHaveBeenCalled();
});

it("says so when it could not be turned on or off, and leaves it as it was", async () => {
  await start();
  await onlyMe();
  lab.busy.update.mockRejectedValueOnce(new CollabPermissionError("write", "viewer", "workspace", "no"));
  await click(box(), "the choice");
  expect(ticked()).toBe(false);
  expect(said()).toContain("Your role can no longer change what is shared here, so nothing changed.");
  await click(box(), "the choice");
  expect(ticked()).toBe(true);
  lab.busy.batch.mockRejectedValueOnce(new Error("The Portal did not answer."));
  await click(box(), "the choice");
  expect(ticked()).toBe(true);
  expect(said()).toContain("The Portal did not answer.");
});

it("says when the choice could not be loaded, and tries again on request", async () => {
  lab.busyError = new Error("nope");
  await start();
  await onlyMe();
  expect(box()).toBeUndefined();
  expect(said()).toContain("Whether you share when you are busy could not be loaded.");
  lab.busyError = undefined;
  await press("Try again");
  await settle();
  expect(ticked()).toBe(false);
});

it("offline it can be taken back but not turned on", async () => {
  lab.busy.status = "offline";
  await start();
  await onlyMe();
  expect(said()).toContain("You are offline. Turn this on when you are back online.");
  expect(box()?.hasAttribute("disabled") || box()?.getAttribute("aria-disabled") === "true").toBe(true);
  await press("Cancel");
  await act(async () => { lab.kv.set(BUSY_DEVICE_KEY, DEVICE); lab.busy.write([{ op: "set", id: MINE, value: { to: on(28, 0), spans: [] } }]); });
  await settle();
  await onlyMe();
  await click(box(), "the choice");
  expect(said()).toContain("Others stop seeing when you are busy once you are back online.");
});

it("never writes while the Only me events cannot be read", async () => {
  alreadyOn();
  lab.mine.status = "loading";
  lab.mine.rows = [];
  await start();
  expect(lab.busy.update).not.toHaveBeenCalled();
  expect(written()).toHaveLength(1);
});

it("does not mix workspaces: a room that opened for another one is closed unused", async () => {
  lab.busy.scope.key = "another";
  lab.busy.rows = [entry(asha, [[on(7, 9), on(7, 10)]])];
  await start();
  expect(lab.busy.close).toHaveBeenCalled();
  await onlyMe();
  expect(box()).toBeUndefined();
});

it("removes this person's times from a computer nobody used for three months", async () => {
  lab.busy.rows = [entry(me, [], { device: "old-laptop", at: addDays(on(7, 0), -91) }), entry(asha, [], { at: addDays(on(7, 0), -91) })];
  await start();
  expect(lab.busy.rows.map((r) => r.id)).toEqual(["their-computer~u2"]);
});

// ------------------------------------------------------------------ what others see

const withPeople = async (people: string, from: string, to: string) => {
  await press("New event");
  await act(async () => need(buttons().find((b) => b.textContent?.startsWith("More options")), "More options").click());
  await type("People", people);
  await type("Starts", from);
  await type("Ends", to);
};
const suit = () => document.querySelector<HTMLElement>(".suit");

it("without any lab, the event form says that someone on it is busy then, and nothing more", async () => {
  lab.busy.rows = [entry(asha, [[on(7, 14), on(7, 15)]]), entry(ben, [[on(7, 14), on(7, 15)]], { by: "u9" })];
  await start();
  await withPeople("Asha, Ben", "14:30", "15:30");
  expect(suit()?.textContent).toBe("Asha is busy then.");
  expect(suit()?.querySelector('[role="status"]')).toBeTruthy();
  await type("Starts", "15:00");
  expect(suit()?.textContent).toBe("");
  await type("People", "Ben");
  expect(suit()).toBeNull();
});

it("Find a time proposes nobody who is busy, and says whose times it goes by", async () => {
  lab.settings = { labsFindTime: true };
  lab.mine.rows = [];
  lab.busy.rows = [entry(asha, [[on(7, 9), on(7, 16)]])];
  await start();
  await withPeople("Asha", "10:00", "11:00");
  expect(suit()?.textContent).toContain("Asha is busy then.");
  expect(suit()?.textContent).toContain("the busy times Asha shares");
  expect(document.querySelector(".suit-slots button")?.textContent).toMatch(/^Today, (4|16)/);
  // She takes it back while the form is open.
  await act(async () => { lab.busy.write([{ op: "del", id: "their-computer~u2" }]); });
  expect(suit()?.textContent).not.toMatch(/busy then|busy times/);
  expect(document.querySelector(".suit-slots button")?.textContent).toMatch(/^Today, 9/);
});

it("says when someone's times are old", async () => {
  lab.settings = { labsFindTime: true };
  lab.busy.rows = [entry(asha, [[on(7, 9), on(7, 16)]], { at: on(1, 8) })];
  await start();
  await withPeople("Asha", "10:00", "11:00");
  expect(suit()?.textContent).toContain("The busy times of Asha were last updated more than 3 days ago.");
});

it("Everyone's day has a plain Busy block in their column, which is no button", async () => {
  lab.settings = { labsEveryonesDay: true };
  lab.busy.rows = [entry(asha, [[on(7, 14), on(7, 15)]])];
  await start();
  await click([...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent === "Day"), "Day");
  await press("More");
  await click([...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((b) => b.textContent?.includes("Everyone’s day")), "Everyone's day");
  const held = need(root.querySelector<HTMLElement>(".together-held"), "the block");
  expect(held.closest(".together-col")?.getAttribute("aria-label")).toBe("Asha");
  expect(held.querySelector(".t")?.textContent).toBe("Busy");
  expect(held.querySelector("button, a, [tabindex]")).toBeNull();
  await click(held.querySelector<HTMLElement>(".ev-body"), "the block");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(root.querySelector(".together")?.textContent).toContain("the busy times Asha shares");
  const open = [...root.querySelectorAll(".together-open button")].map((b) => b.getAttribute("aria-label"));
  expect(open).toHaveLength(3);
});

it("keeps a very long name whole in what it says", async () => {
  const long = { id: "u7", name: "Aleksandra-Wilhelmina ".repeat(5).trim() };
  lab.shared.rows = [row("a", { title: "Planning", attendees: [long], start: on(8, 12), end: on(8, 13) })];
  lab.busy.rows = [entry(long, [[on(7, 14), on(7, 15)]])];
  await start();
  await withPeople(long.name, "14:00", "15:00");
  expect(suit()?.textContent).toBe(`${long.name} is busy then.`);
  expect(field("People").value).toBe(long.name);
});
