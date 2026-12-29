// @vitest-environment happy-dom
// The dates of an app the team made, on the team's Schedule for everyone: who puts them here, who sees them, and moving one from here.
// The app is a stand-in with one record that Mini sets fields of, so each move goes there and comes back from there.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, click, lab, me, press, root, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { HOUR_PX } from "../src/WeekGrid";

// Monday 5 February 2024, before the working day.
const on = (d: number, h: number) => new Date(2024, 1, d, h).getTime();
const offers = (app: string, name: string) => ({ id: `${app}.dates.list.v1`, appId: app, appName: name, sideEffect: "none", handler: "worker", input: { type: "object", properties: { from: { type: "string" }, to: { type: "string" }, shared: { type: "boolean" } } } });
const records = (app: string, team?: string) => ({
  id: `${app}.leads.list.v1`, appId: app, appName: "Crm", sideEffect: "none", handler: "worker", input: { type: "object", properties: {} },
  output: { type: "object", "x-record": { one: "lead", many: "leads", title: "name", fields: { name: "text", followUp: "date", stage: "text" }, ...(team ? { team } : {}) }, properties: { items: { type: "array", items: { type: "object", properties: { id: { type: "string" }, createdAt: { type: "integer" }, updatedAt: { type: "integer" } } } } } },
});
const CRM = "local.crm";
/** What the record says, where the team keeps it. */
let lead: Record<string, unknown>, asks: Record<string, unknown>[], refuse: string;
const answer = () => ({ icon: "flag", dates: [{
  id: "leads:a:followUp", title: String(lead.name), day: String(lead.followUp), open: { view: "main", params: { sharedItem: "record:leads:a" } }, move: { record: "record:leads:a", day: "followUp" },
  ...(lead.stage === "Won" ? {} : { done: { label: "Mark done", said: "Marked done", record: "record:leads:a", set: { stage: "Won" } } }),
}] });
const settle = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); };
const chips = () => [...root.querySelectorAll<HTMLElement>(".ov-chip.app")];
const chip = () => { const c = chips()[0]; if (!c) throw new Error("the date is not on screen"); return c; };
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role^="menuitem"]')];
const rowOf = (words: string) => rows().find((r) => r.textContent?.includes(words));
const toggle = (label: string) => document.querySelector<HTMLButtonElement>(`[role="switch"][aria-label="${label}"]`);
const EVERYONE = "Show dates from Crm to everyone in Team", MINE = "Show dates from Crm";
const openPicker = async (words = "Dates from your team’s apps…") => { await press("More"); await click(rowOf(words), words); await settle(); };
const undo = () => act(async () => { lab.onCommand?.({ name: "toast.action", args: { action: "Undo" } }); await new Promise((r) => setTimeout(r, 30)); });
const alreadyHere = () => { lab.dates.rows = [{ id: CRM, value: { v: 1, by: "Asha", at: 1 }, seq: 3 } as never]; };
const moveTo = async (day: string) => { await click(chip(), "the date"); await click(rowOf("Move to…"), "Move to…"); await type("Day", day); await press("Move"); await settle(); };

beforeEach(() => {
  setUp(on(5, 7));
  lab.toast = vi.fn();
  lead = { name: "Acme", followUp: "2024-02-06", stage: "Open" };
  asks = []; refuse = "";
  lab.actions = [offers(CRM, "Crm"), records(CRM, "k3y9k3y9")];
  lab.call.mockImplementation(async (action, input) => { if (action !== `${CRM}.dates.list.v1`) return {}; asks.push(input as Record<string, unknown>); return answer(); });
  // As Mini does it: only while the fields say what the person saw, and with what they said before.
  lab.setRecord.mockImplementation(async ({ key, fields, expect: seen = {} }) => {
    if (refuse) return { ok: false, why: refuse };
    if (key !== "record:leads:a" || Object.entries(seen).some(([k, v]) => lead[k] !== v)) return { ok: false, why: "Somebody changed it a moment ago." };
    const was = Object.fromEntries(Object.keys(fields).map((k) => [k, lead[k] ?? null]));
    lead = { ...lead, ...fields };
    return { ok: true, was };
  });
});
afterEach(() => { lab.toast = undefined; tearDown(); });

it("is quiet until somebody puts an app's dates here for everyone, without the Labs switch", async () => {
  await start();
  expect(asks).toEqual([]);
  expect(chips()).toEqual([]);
  await openPicker();
  // Not the person's own pick: without the switch there is only the one for everyone.
  expect(toggle(MINE)).toBeNull();
  await click(toggle(EVERYONE), "the switch for everyone");
  await settle();
  expect(lab.dates.update).toHaveBeenCalledExactlyOnceWith(CRM, { v: 1, by: me.name, at: expect.any(Number) }, { ifSeq: 0 });
  expect(document.body.textContent).toContain("For everyone in Team, put here by Rico");
  expect(asks).toEqual([{ from: "2024-01-05", to: "2025-02-05", shared: true }]);
  await press("Done");
  expect(chips()).toHaveLength(1);
  await openPicker();
  await click(toggle(EVERYONE), "the switch for everyone");
  await settle();
  expect(lab.dates.rows).toEqual([]);
  expect(chips()).toEqual([]);
});

it.each([["no app of the team shares records with dates", "workspace"], ["the workspace is a person's own", "personal"]])("offers nothing where %s", async (_where, kind) => {
  if (kind === "personal") { lab.kind = kind; Object.assign(lab.shared.scope, { kind }); } else lab.actions = [offers(CRM, "Crm"), records(CRM)];
  await start();
  await press("More");
  expect(rowOf("Dates from")).toBeUndefined();
  expect(lab.opened).not.toContain("schedule-dates");
});

it("shows a teammate what stands here, until they put it away for themselves", async () => {
  alreadyHere();
  await start();
  expect(chips()).toHaveLength(1);
  expect(chip().getAttribute("aria-label")).toContain("Acme, from Crm");
  await openPicker();
  expect(document.body.textContent).toContain("For everyone in Team, put here by Asha");
  await click(toggle(MINE), "the switch for oneself");
  expect(chips()).toEqual([]);
  // For this person only.
  expect(lab.dates.rows).toHaveLength(1);
  expect(lab.kv.get("schedule:dates-hidden")).toEqual([CRM]);
  await click(toggle(MINE), "the switch for oneself");
  await settle();
  expect(chips()).toHaveLength(1);
});

it("shows what somebody puts here while Schedule is open, once also for a person who picked it", async () => {
  lab.settings = { labsAppDates: true };
  lab.kv.set("schedule:dates-from", [CRM]);
  await start();
  expect(asks.map((a) => a.shared)).toEqual([undefined]);
  await act(async () => lab.dates.write([{ op: "set", id: CRM, value: { v: 1, by: "Asha", at: 1 } }], asha.id));
  await settle();
  expect(asks.map((a) => a.shared)).toEqual([undefined, true]);
  expect(chips()).toHaveLength(1);
});

it("moves it with the menu: the record in the app changes, and Undo sets back what it said", async () => {
  alreadyHere();
  await start();
  const before = chip().getAttribute("aria-label");
  await moveTo("2024-02-08");
  expect(lab.setRecord).toHaveBeenCalledExactlyOnceWith({ app: CRM, key: "record:leads:a", fields: { followUp: "2024-02-08" }, expect: { followUp: "2024-02-06" } });
  expect(lead.followUp).toBe("2024-02-08");
  expect(lab.toast).toHaveBeenLastCalledWith(expect.stringMatching(/^Moved “Acme” to .*8.* in Crm$/), "Undo");
  const there = chip().getAttribute("aria-label");
  expect(there).not.toBe(before);
  await undo();
  expect(lab.setRecord).toHaveBeenLastCalledWith({ app: CRM, key: "record:leads:a", fields: { followUp: "2024-02-06" }, expect: { followUp: "2024-02-08" } });
  expect(lead.followUp).toBe("2024-02-06");
  expect(chip().getAttribute("aria-label")).toBe(before);
});

it("moves it by dragging, and with Alt and an arrow", async () => {
  alreadyHere();
  await start();
  const cols = root.querySelector<HTMLElement>(".cols");
  if (!cols) throw new Error("no week");
  cols.getBoundingClientRect = () => new DOMRect(0, 0, 700, 24 * HOUR_PX);
  // The week starts on Sunday here, so Tuesday is the third day of it.
  const at = (day: number) => day * 100 + 50;
  const fire = (target: EventTarget, name: string, x: number) => act(async () => { target.dispatchEvent(new PointerEvent(name, { pointerId: 7, button: 0, clientX: x, clientY: 5, bubbles: true })); });
  await fire(chip(), "pointerdown", at(2));
  await fire(window, "pointermove", at(4));
  expect(root.querySelector(".ov-chip.dragging")).not.toBeNull();
  expect(lab.setRecord).not.toHaveBeenCalled();
  await fire(window, "pointerup", at(4));
  await settle();
  const from = lab.setRecord.mock.calls[0]?.[0];
  expect(from?.expect).toEqual({ followUp: "2024-02-06" });
  expect(lead.followUp).toBe("2024-02-08");
  await act(async () => { chip().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true, bubbles: true, cancelable: true })); });
  await settle();
  expect(lead.followUp).toBe("2024-02-07");
});

it("puts it back and says why when the move is refused", async () => {
  alreadyHere();
  refuse = "Only the person who added it can change it.";
  await start();
  const before = chip().getAttribute("aria-label");
  await moveTo("2024-02-08");
  expect(root.textContent).toContain("“Acme” was not moved: Only the person who added it can change it.");
  expect(chip().getAttribute("aria-label")).toBe(before);
  expect(lead.followUp).toBe("2024-02-06");
  expect(lab.toast).not.toHaveBeenCalled();
});

it("stays where a teammate put it when they were first", async () => {
  alreadyHere();
  await start();
  lead.followUp = "2024-02-09";
  await moveTo("2024-02-07");
  expect(root.textContent).toContain("Somebody changed it a moment ago.");
  expect(lead.followUp).toBe("2024-02-09");
  expect(chip().getAttribute("aria-label")).toMatch(/9/);
});

it("marks it done in the app, and takes that back", async () => {
  alreadyHere();
  await start();
  await click(chip(), "the date");
  await click(rowOf("Mark done"), "Mark done");
  await settle();
  expect(lead.stage).toBe("Won");
  expect(lab.toast).toHaveBeenLastCalledWith("Marked done in Crm: Acme", "Undo");
  await undo();
  expect(lead.stage).toBe("Open");
});

it("lets a person who may only look see the dates, and change nothing", async () => {
  alreadyHere();
  lab.mayWrite = false; lab.dates.readOnly = true;
  await start();
  expect(chip().hasAttribute("data-moves")).toBe(false);
  // Nothing to choose, so a press opens the record in its app.
  await click(chip(), "the date");
  expect(lab.openView).toHaveBeenCalledWith({ app: CRM, view: "main", params: { sharedItem: "record:leads:a" } });
  await openPicker();
  expect(toggle(EVERYONE)).toBeNull();
  expect(toggle(MINE)).not.toBeNull();
  expect(lab.setRecord).not.toHaveBeenCalled();
});

it("reads the app again when Mini says one of its records changed, and no other app's", async () => {
  alreadyHere();
  await start();
  const before = chip().getAttribute("aria-label");
  lead.followUp = "2024-02-09";
  await act(async () => lab.onRecords?.({ app: "local.other", table: "leads" }));
  await settle(400);
  expect(asks).toHaveLength(1);
  await act(async () => { lab.onRecords?.({ app: CRM, table: "leads" }); lab.onRecords?.({ app: CRM, table: "leads" }); });
  await settle(400);
  expect(asks).toHaveLength(2);
  expect(chip().getAttribute("aria-label")).not.toBe(before);
});

it("goes with its app when that is no longer installed here", async () => {
  alreadyHere();
  lab.actions = [];
  await start();
  expect(chips()).toEqual([]);
  expect(root.querySelector('[role="alert"]')).toBeNull();
});
