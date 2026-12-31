// @vitest-environment happy-dom
// The week beside the backlog as a person meets it: an item goes on a day with "Put on…", by dragging and by keyboard; hours move and
// change places; one Undo takes back a change and another all of them; what cannot be saved stays where it was.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const host = vi.hoisted(() => ({ store: new Map<string, unknown>(), events: [] as object[], fail: "" }));
vi.mock("@mini/sdk", async (orig) => {
  const { default: worker } = await import("../src/worker");
  const ctx = {
    actor: { kind: "user" }, context: { workspace: "local:one" }, settings: {}, log() {}, invoke: async () => ({}),
    async cap(_cap: string, op: string, args: { key: string; value?: unknown; prefix?: string }) {
      switch (op.replace(/Guarded$/, "")) {
        case "get": return { value: structuredClone(host.store.get(args.key) ?? null) };
        case "set": host.store.set(args.key, structuredClone(args.value)); return {};
        case "delete": host.store.delete(args.key); return {};
        case "list": return { keys: [...host.store.keys()].filter((k) => k.startsWith(args.prefix ?? "")) };
        case "getPrefix": return { entries: [...host.store].filter(([k]) => k.startsWith(args.prefix ?? "")).map(([key, value]) => ({ key, value: structuredClone(value) })) };
        default: throw new Error(op);
      }
    },
  };
  const actions = worker as unknown as Record<string, (input: object, ctx: unknown) => Promise<unknown>>;
  return { ...(await orig<typeof import("@mini/sdk")>()), mini: {
    context: { workspace: "local:one" }, settings: {}, on: () => () => {}, ui: { setTitle() {} }, activeInterval: () => () => {}, intents: { send: async () => ({ ok: true }) },
    cap: async () => ({ actions: [{ id: "schedule.events.list.v1" }] }), kv: { get: async () => null, set: async () => {} },
    call: async (name: string, input: object) => { if (host.fail && name.includes(host.fail)) throw new Error("This device is full."); return name.startsWith("schedule.") ? { events: host.events } : actions[name]?.(input, ctx); },
  } };
});
import { App } from "../src/App";
import { addDays } from "../src/planTimes";

const TODAY = "2026-12-22", on = (n: number) => addDays(TODAY, n); // a Tuesday
const root = document.body.appendChild(document.createElement("div"));
const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 25)); }); };
const plain = (t: string | null | undefined) => (t ?? "").replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();
const all = () => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")];
const named = (text: string) => all().find((b) => plain(b.getAttribute("aria-label") ?? b.textContent).startsWith(text));
const press = async (text: string) => { const b = named(text); if (!b) throw new Error(`Missing ${text}. There: ${all().map((x) => plain(x.getAttribute("aria-label") ?? x.textContent)).join(" | ")}`); await act(async () => { b.focus(); b.click(); }); await settle(); };
const text = () => plain(document.body.textContent);
const list = (name: string) => [...host.store].filter(([k]) => k.startsWith(`capital.${name}.`)).map(([, v]) => v as Record<string, string>);
const rows = () => list("hours").map((h) => `${h.date} ${h.startTime} ${h.intention}`).sort();
const hour = (date: string, startTime: string, intention: string, extra: object = {}) => { const id = `${date}-${startTime.replace(":", "")}`; host.store.set(`capital.hours.${id}`, { id, date, startTime, intention, category: "Learning", workMode: "human", expectedOutput: "", status: "planned", createdAt: `${date}T06:00:00.000Z`, updatedAt: `${date}T06:00:00.000Z`, ...extra }); };
const item = (id: string, title: string, minutes: number, extra: object = {}) => host.store.set(`capital.backlog.${id}`, { id, title, category: "Artifact Creation", energy: "Medium", minutes, expectedOutput: "", status: "open", createdAt: "2026-12-01T08:00:00.000Z", updatedAt: "2026-12-01T08:00:00.000Z", ...extra });
const choose = async (label: string, value: string) => { const s = [...document.querySelectorAll("label")].find((l) => plain(l.textContent).startsWith(label))?.querySelector("select"); if (!s) throw new Error(`Missing ${label}`); await act(async () => { s.value = value; s.dispatchEvent(new Event("change", { bubbles: true })); }); };
const key = async (k: string, init: object = {}) => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init })); }); await settle(); };
const day = (n: number) => [...root.querySelectorAll<HTMLElement>(".pw-day")].find((d) => d.querySelector(".pw-num")?.textContent === String(22 + n));
/** Drags one thing onto an hour of a day, or onto the day's name. Preact listens under these names where the page does not know dragging. */
const drag = async (from: Element | null | undefined, to: Element | null | undefined, atHour = 8) => {
  if (!from || !to) throw new Error("Nothing to drag");
  const ev = (type: string) => { const e = new Event(type, { bubbles: true, cancelable: true }); Object.assign(e, { clientY: (atHour - 8) * 48 + 5, dataTransfer: { setData() {}, effectAllowed: "", dropEffect: "" } }); return e; };
  await act(async () => { from.dispatchEvent(ev("DragStart")); }); await act(async () => { to.dispatchEvent(ev("DragOver")); }); await act(async () => { to.dispatchEvent(ev("Drop")); from.dispatchEvent(ev("DragEnd")); }); await settle();
};
const open = async () => { await act(async () => { render(<App/>, root); }); await settle(); await key("b", { code: "KeyB", altKey: true }); };
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 22, 8, 0) }); host.store.clear(); host.events = []; host.fail = ""; });
afterEach(() => { render(null, root); vi.useRealTimers(); });

it("puts several hours of an item on a day from the lists, says how many are left, and takes them back with one Undo", async () => {
  item("a", "Write the chapter", 240, { importance: "High", due: on(3) }); hour(on(1), "10:00", "Call");
  await open();
  expect(text()).toContain("4 hours · by Fri, Dec 25 · Matters a lot");
  await press("Put on a day: Write the chapter");
  await choose("Day", on(1)); await choose("Time", "09:00"); await choose("How many hours", "3");
  expect(text()).toContain("9:00 AM, 11:00 AM, 12:00 PM");
  await press("Put it there");
  expect(rows()).toEqual([`${on(1)} 09:00 Write the chapter`, `${on(1)} 10:00 Call`, `${on(1)} 11:00 Write the chapter`, `${on(1)} 12:00 Write the chapter`]);
  expect(text()).toContain("Planned 3 hours of “Write the chapter” for tomorrow at 9:00 AM. 1 hour still to plan");
  expect(text()).toContain("1 of 4 hours to plan");
  await press("Undo");
  expect(rows()).toEqual([`${on(1)} 10:00 Call`]);
  expect(text()).toContain("4 hours · by");
});

it("drags an item to an hour, an hour onto a day, one hour onto another, and an hour back to the backlog", async () => {
  item("a", "Write", 60); item("b", "Draw", 60); hour(on(1), "10:00", "Call"); hour(on(2), "09:00", "Swim"); hour(on(1), "08:00", "Done", { status: "completed" });
  host.events = [{ title: "Train", start: `${on(2)}T10:00`, end: `${on(2)}T12:00`, mine: true }];
  await open();
  const row = (name: string) => [...root.querySelectorAll(".pw-item")].find((x) => x.textContent?.includes(name)), block = (name: string) => [...root.querySelectorAll(".pw-hour")].find((x) => x.textContent?.startsWith(name));
  await drag(row("Write"), day(1)?.querySelector(".pw-col"), 13);
  expect(rows()).toContain(`${on(1)} 13:00 Write`);
  // Over the train it goes to the next free hour, and a day that is over takes nothing.
  await drag(row("Draw"), day(2)?.querySelector(".pw-col"), 10);
  expect(rows()).toContain(`${on(2)} 12:00 Draw`);
  await drag(block("Draw"), day(-1)?.querySelector(".pw-col"), 10);
  expect(rows()).toContain(`${on(2)} 12:00 Draw`);
  await drag(block("Call"), day(2)?.querySelector(".pw-col"), 9);
  expect(rows()).toEqual(expect.arrayContaining([`${on(2)} 09:00 Call`, `${on(1)} 10:00 Swim`]));
  expect(text()).toContain("“Call” and “Swim” changed places");
  await drag(block("Swim"), day(3)?.querySelector(".pw-dayhead"));
  expect(rows()).toContain(`${on(3)} 10:00 Swim`);
  await drag(block("Write"), root.querySelector(".pw-side"));
  expect(rows().some((r) => r.endsWith("Write"))).toBe(false);
  expect(text()).toContain("“Write” is back on the backlog");
  await press("Undo all 5 changes");
  expect(rows()).toEqual([`${on(1)} 08:00 Done`, `${on(1)} 10:00 Call`, `${on(2)} 09:00 Swim`]);
  expect(named("Undo all")).toBeUndefined();
});

it("carries one with the arrow keys, says where it is, and leaves it with Escape", async () => {
  item("a", "Write", 60); hour(TODAY, "11:00", "Call");
  await open();
  await act(async () => named("Put on a day: Write")?.focus());
  await key(" ");
  expect(text()).toContain("Write. today at 8:00 AM.");
  await key("ArrowRight"); await key("ArrowDown"); await key("ArrowDown");
  expect(text()).toContain("Write. tomorrow at 10:00 AM.");
  await key("Escape");
  expect(rows()).toHaveLength(1);
  await key(" "); await key("ArrowRight"); await key("Enter");
  expect(rows()).toContain(`${on(1)} 08:00 Write`);
  await act(async () => [...root.querySelectorAll<HTMLElement>(".pw-hour")].find((b) => b.textContent?.startsWith("Call"))?.focus());
  await key(" "); await key("ArrowRight"); await key("ArrowUp"); await key("ArrowUp"); await key("ArrowUp");
  expect(text()).toContain("Call. Changes places with “Write”, tomorrow at 8:00 AM.");
  await key("Enter");
  expect(rows()).toEqual([`${TODAY} 11:00 Write`, `${on(1)} 08:00 Call`]);
  await act(async () => named("Put on")?.focus() ?? named("Later week")?.focus());
  await key("Escape");
  expect(root.querySelector(".pw")).toBeNull();
});

it("keeps everything as it was when saving fails, and tries again", async () => {
  item("a", "Write", 60);
  await open();
  host.fail = "week.arrange";
  await press("Put on a day: Write"); await press("Put it there");
  expect(text()).toContain("This could not be saved, so nothing moved.");
  expect(text()).toContain("This device is full.");
  expect(rows()).toEqual([]);
  host.fail = "";
  await press("Try again");
  expect(rows()).toEqual([`${TODAY} 08:00 Write`]);
  expect(text()).not.toContain("nothing moved");
});

it("shows an empty backlog, a full week and what clashes", async () => {
  await open();
  expect(text()).toContain("Nothing on the backlog");
  render(null, root);
  for (let d = 0; d < 5; d++) for (let h = 8; h < 18; h++) hour(on(d), `${String(h).padStart(2, "0")}:00`, `Hour ${h}`);
  hour(on(1), "09:30", "Swim"); item("a", "Write", 120);
  await open();
  expect(text()).toContain("2 hours to plan, and no free hour is left this week. 3 hours clash with something.");
  expect([...root.querySelectorAll(".pw-hour")].find((b) => b.textContent?.startsWith("Swim"))?.textContent).toContain("clashes with “Hour 9”");
  await press("Look at the week after");
  expect(text()).toContain("Next week");
});

it("opens an hour of the week to move it or take it off, and marks an item complete once all its hours are closed", async () => {
  item("a", "Write", 60); hour(TODAY, "09:00", "Write", { backlogId: "a", status: "completed" }); hour(TODAY, "12:00", "Call");
  await open();
  await press("Call"); await choose("Day", on(2)); await press("Move");
  expect(rows()).toContain(`${on(2)} 12:00 Call`);
  await press("Call"); await press("Take off the plan");
  expect(rows()).toHaveLength(1);
  await press("Mark complete: Write");
  expect(list("backlog")[0]?.status).toBe("completed");
});

it("tells what a search of the backlog beside the week finds, while the keyboard stays in the field", async () => {
  for (let i = 0; i < 10; i++) item(`i${i}`, `Chapter ${i}`, 60);
  await open();
  const field = root.querySelector<HTMLInputElement>(".pw-search input"), told = () => [...root.querySelectorAll(".pw-side .sr-only[role=status]")].map((e) => e.textContent).filter(Boolean);
  if (!field) throw new Error("no field");
  const type = async (v: string) => { await act(async () => { field.value = v; field.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
  expect(told()).toEqual([]);
  await type("chapter 7"); expect(told()).toEqual(["1 item found"]);
  await type("boats"); expect(told()).toEqual(["Nothing matches “boats”."]);
});
