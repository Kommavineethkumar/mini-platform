// @vitest-environment happy-dom
// The week on Today, over the real worker and a fake store: hours by day, opened in place, moved by menu and by drag, planned on a
// day, each with Undo.
import type { WorkerCtx } from "@mini/sdk/worker";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const host = vi.hoisted(() => ({
  store: new Map<string, unknown>(), settings: {} as Record<string, unknown>, context: { workspace: "local:one" } as Record<string, unknown>,
  actions: [] as string[], board: {} as Record<string, unknown>, asked: [] as { name: string; input: unknown }[], failAt: "",
  on: {} as Record<string, (arg?: unknown) => void>,
}));
vi.mock("@mini/sdk", async (orig) => {
  const { default: worker } = await import("../src/worker");
  type Kv = { key: string; value: unknown; prefix: string };
  const ctx = {
    actor: { kind: "user" }, get context() { return host.context; }, settings: {}, log() {}, invoke: async () => { throw new Error("no"); },
    async cap(_c: string, op: string, a: Kv) {
      const what = op.replace(/Guarded$/, "");
      if (what === "get") return { value: structuredClone(host.store.get(a.key) ?? null) };
      if (what === "set") host.store.set(a.key, structuredClone(a.value));
      else if (what === "delete") host.store.delete(a.key);
      else if (what === "list") return { keys: [...host.store.keys()].filter(k => k.startsWith(a.prefix)) };
      else throw new Error("Unknown op");
      return {};
    },
  } as unknown as WorkerCtx;
  return { ...(await orig<typeof import("@mini/sdk")>()), mini: {
    get context() { return host.context; }, get settings() { return host.settings; },
    on: (name: string, fn: (arg?: unknown) => void) => { host.on[name] = fn; return () => {}; }, ui: { setTitle() {} }, intents: { send: async () => ({ ok: true }) }, activeInterval: () => () => {},
    cap: async () => ({ actions: host.actions.map(id => ({ id })) }),
    call: async (name: string, input: Record<string, unknown> = {}) => {
      host.asked.push({ name, input });
      if (name.startsWith("teamboard.")) { const a = host.board[name]; if (a instanceof Error) throw a; return a; }
      if (host.failAt && JSON.stringify(input).includes(host.failAt)) throw new Error("This device is full.");
      return (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<unknown>>)[name]?.(input, ctx);
    },
  } };
});
import { App } from "../src/App";

const TODAY = "2026-12-24", at = (h: number, m: number) => new Date(2026, 11, 24, h, m);
const root = document.body.appendChild(document.createElement("div"));
// Outside `act`, which holds back drawing: here a draw comes before the next frame, as it does in the app.
const settle = () => new Promise(r => setTimeout(r, 60));
const seed = (id: string, date: string, startTime: string, intention: string, extra: Record<string, unknown> = {}) =>
  host.store.set(`capital.hours.${id}`, { id, date, startTime, intention, category: "Learning", workMode: "human", expectedOutput: "", status: "planned", createdAt: `${date}T00:00:00Z`, updatedAt: `${date}T00:00:00Z`, ...extra });
const hours = () => [...host.store.entries()].filter(([k]) => k.startsWith("capital.hours.")).map(([, v]) => v as Record<string, unknown>)
  .sort((a, b) => `${String(a.date)}${String(a.startTime)}`.localeCompare(`${String(b.date)}${String(b.startTime)}`)).map(h => `${h.date === TODAY ? "" : `${String(h.date)} `}${String(h.startTime)} ${String(h.intention)}${h.status === "completed" ? " done" : ""}`);
const plain = (text: string | null | undefined) => (text ?? "").replace(/\u00a0/g, " ");
const find = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem], [role=radio]")].find(b => plain(b.getAttribute("aria-label") ?? b.textContent).startsWith(name));
const press = async (name: string) => { const b = find(name); if (!b) throw new Error(`Missing ${name}`); await act(async () => { b.focus(); b.click(); }); await settle(); };
const field = (label: string) => { const l = [...root.querySelectorAll("label")].find(x => x.textContent?.startsWith(label)); const f = l?.querySelector("input, select") ?? document.getElementById(l?.htmlFor ?? ""); if (!f) throw new Error(`Missing ${label}`); return f as HTMLInputElement; };
const type = (el: HTMLInputElement | HTMLSelectElement, value: string, event = "input") => act(async () => { el.value = value; el.dispatchEvent(new Event(event, { bubbles: true })); });
const submit = async (el: HTMLElement) => { await act(async () => { el.closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle(); };
const open = async (settings: Record<string, unknown> = {}) => { host.settings = settings; await act(async () => render(<App />, root)); await settle(); };
const toast = () => plain(root.querySelector(".mini-toasts")?.textContent);

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(at(10, 13)); });
afterEach(() => {
  act(() => render(null, root)); vi.useRealTimers();
  host.store.clear(); host.actions = []; host.board = {}; host.asked = []; host.failAt = ""; host.context = { workspace: "local:one" };
});

// Monday starts this week, whatever the machine says.
vi.mock("../src/weekPlan", async (orig) => ({ ...(await orig<typeof import("../src/weekPlan")>()), firstWeekday: () => 1 }));
const FRI = "2026-12-25", SAT = "2026-12-26";
const dayBox = (date: string) => { const el = root.querySelector<HTMLElement>(`[data-day="${date}"]`); if (!el) throw new Error(`Missing ${date}`); return el; };
const names = (date: string) => [...dayBox(date).querySelectorAll(".week-name")].map(n => n.textContent);
const items = () => [...document.querySelectorAll("[role=menuitem]")].map(i => plain(i.textContent));
/** Preact listens under the name as written where the page does not know the event, as this one does not know dragging. */
const fire = async (el: Element, name: string) => { const e = new Event(`on${name}`.toLowerCase() in el ? name.toLowerCase() : name, { bubbles: true, cancelable: true }); await act(async () => { el.dispatchEvent(e); }); return e; };
const week = async () => { await open(); await press("Week"); };

it("shows this week's planned and closed hours by day, and Today's sections are as they were", async () => {
  seed("b", TODAY, "14:00", "Review"); seed("a", TODAY, "09:00", "Mail", { status: "completed" }); seed("m", "2026-12-21", "10:00", "Sort"); seed("n", "2026-12-29", "10:00", "Next week");
  await week();
  expect(root.querySelectorAll(".sections button")).toHaveLength(5);
  expect([...root.querySelectorAll("[data-day]")].map(d => (d as HTMLElement).dataset.day)).toEqual(["2026-12-21", "2026-12-22", "2026-12-23", TODAY, FRI, SAT, "2026-12-27"]);
  expect(names(TODAY)).toEqual(["Mail", "Review"]);
  expect(plain(dayBox(TODAY).querySelector(".week-open")?.textContent)).toBe("9:00 AM ClosedMail");
  expect(dayBox("2026-12-21").textContent).toContain("Still open");
  expect(root.textContent).toContain("2 planned, 1 closed.");
  expect(root.querySelector(".week")?.textContent).not.toContain("Next week");
  expect(root.textContent).not.toContain("Coming up");
  // A day behind has nothing to plan on it.
  expect(dayBox("2026-12-22").querySelector("button")).toBeNull();
  // The week stays while another section is looked at.
  await press("Backlog"); await press("Today");
  expect(root.querySelector(".week")).not.toBeNull();
  await press("Day");
  expect(root.textContent).toContain("Coming up");
});

it("opens an hour under its day: a planned one to change, a closed one to read", async () => {
  seed("b", FRI, "14:00", "Review"); seed("a", TODAY, "09:00", "Mail", { status: "completed", actualActivity: "Answered mail", output: "Empty inbox", score: 4 });
  await week();
  await press("9:00 AM ClosedMail");
  const panel = () => root.querySelector(".week-panel");
  expect(panel()?.previousElementSibling).toBe(dayBox(TODAY));
  expect(plain(panel()?.textContent)).toContain("Empty inbox");
  expect(panel()?.textContent).toContain("4 of 5");
  await press("Close");
  expect(panel()).toBeNull();
  expect(document.activeElement?.className).toBe("week-open");
  await press("2:00 PMReview");
  const time = panel()?.querySelector<HTMLInputElement>("input[type=time]");
  if (!time) throw new Error("Missing the form");
  await type(time, "16:00"); await submit(time);
  expect(hours()).toContain("2026-12-25 16:00 Review");
  expect(panel()).toBeNull();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("More for Review");
});

it("moves an hour to another day from its menu, at its own time, with Undo", async () => {
  seed("a", TODAY, "14:00", "Draft");
  await week();
  await press("More for Draft");
  expect(items()).toEqual(["Close out", "Edit", "Move to tomorrow", "Move to Sat, Dec 26", "Move to Sun, Dec 27", "Move to Thu, Dec 31", "Repeat", "Remove from plan"]);
  await press("Move to Sat");
  expect(names(SAT)).toEqual(["Draft"]);
  expect(toast()).toContain("Moved “Draft” to Sat, Dec 26 at 2:00 PM");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("More for Draft");
  await press("Undo");
  expect(hours()).toEqual(["14:00 Draft"]);
});

it("moves an hour by dragging it to a day still to come, and to no other", async () => {
  seed("a", TODAY, "14:00", "Draft"); seed("c", TODAY, "09:00", "Mail", { status: "completed" });
  await week();
  const rows = () => [...root.querySelectorAll("article")];
  expect(rows().map(r => r.getAttribute("draggable") === "true")).toEqual([false, true]);
  await fire(rows()[1] as Element, "DragStart");
  expect(root.querySelectorAll(".can-land")).toHaveLength(3);
  expect((await fire(dayBox("2026-12-22"), "DragOver")).defaultPrevented).toBe(false);
  await fire(dayBox("2026-12-22"), "Drop"); await settle();
  expect(hours()).toContain("14:00 Draft");
  await fire(rows()[1] as Element, "DragStart");
  expect((await fire(dayBox(FRI), "DragOver")).defaultPrevented).toBe(true);
  expect(dayBox(FRI).classList.contains("is-over")).toBe(true);
  await fire(dayBox(FRI), "Drop"); await settle();
  expect(names(FRI)).toEqual(["Draft"]);
  await press("Undo");
  expect(names(TODAY)).toEqual(["Mail", "Draft"]);
});

it("plans an hour on an empty day, says where it went, and Undo takes it off", async () => {
  await week();
  expect(root.textContent).toContain("Nothing on this week yet. Pick a day to plan its first hour.");
  await press("Plan an hour for Sat, Dec 26");
  expect(document.activeElement?.id).toBe("intention");
  expect([field("Date").value, field("Start time").value]).toEqual([SAT, "09:00"]);
  await type(field("What will you do?"), "Call the bank"); await submit(field("What will you do?"));
  expect(names(SAT)).toEqual(["Call the bank"]);
  expect(toast()).toContain("Planned “Call the bank” for Sat, Dec 26 at 9:00 AM");
  await press("Undo");
  expect(hours()).toEqual([]);
});

const title = () => plain(root.querySelector(".week-nav h2")?.textContent);
const key = async (name: string, on: Element = document.body) => { const e = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }); await act(async () => { on.dispatchEvent(e); }); await settle(); return e.defaultPrevented; };

it("goes to later and earlier weeks, names each in words, and comes back", async () => {
  seed("n", "2026-12-29", "10:00", "Budget"); seed("o", "2026-12-15", "10:00", "Sort", { status: "completed" }); seed("p", "2026-12-16", "10:00", "Call");
  await week();
  expect(title()).toMatch(/^This weekDec 21\s?–\s?27$/);
  expect(find("This week")).toBeUndefined();
  await press("Later week");
  expect(title()).toMatch(/^Next weekDec 28, 2026\s?–\s?Jan 3, 2027$/);
  expect(names("2026-12-29")).toEqual(["Budget"]);
  await press("Later week");
  expect(title()).toContain("In 2 weeks");
  expect(root.textContent).toContain("Nothing on this week yet. Pick a day to plan its first hour.");
  await press("This week");
  expect(title()).toContain("This week");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Earlier week");
  await press("Earlier week");
  expect(title()).toContain("Last week");
  expect(root.textContent).toContain("1 closed, 1 still open.");
  // A week that is over has nothing to plan on; what is still open in it can go to today.
  expect(find("Plan an hour")).toBeUndefined();
  await press("More for Call");
  expect(items()).toContain("Move to today");
  await press("Move to today");
  expect(toast()).toContain("Moved “Call” to today at 11:00");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Earlier week");
  await press("Earlier week");
  expect(root.textContent).toContain("Nothing was planned in this week. Press This week to go back to now.");
  // Day and back is this week again.
  await press("Day"); await press("Week");
  expect(title()).toContain("This week");
});

it("turns the week with the arrow keys, but not while typing", async () => {
  await week();
  expect(await key("ArrowRight")).toBe(true);
  expect(title()).toContain("Next week");
  // Two quick presses are two weeks, even before the first is drawn.
  await act(async () => { for (let i = 0; i < 2; i++) document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true })); }); await settle();
  expect(title()).toContain("Last week");
  expect(await key("ArrowRight", field("What will you do?"))).toBe(false);
  expect(title()).toContain("Last week");
  await press("Day");
  expect(await key("ArrowRight")).toBe(false);
});

it("keeps the keyboard on the switch between the day and the week, both ways", async () => {
  seed("a", TODAY, "15:00", "Call the bank"); await open();
  const now = () => `${plain(document.activeElement?.textContent)} ${document.activeElement?.getAttribute("aria-checked")}`;
  const arrow = async (key: string) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); }); await settle(); };
  await act(async () => find("Day")?.focus());
  await arrow("ArrowRight"); expect([now(), !!root.querySelector(".week")]).toEqual(["Week true", true]);
  await arrow("ArrowLeft"); expect([now(), !!root.querySelector(".week")]).toEqual(["Day true", false]);
});

it("plans into a later week, stays there, and Undo takes it off", async () => {
  await week(); await press("Later week");
  await press("Plan an hour for Wed, Dec 30");
  expect(field("Date").value).toBe("2026-12-30");
  await type(field("What will you do?"), "Budget"); await submit(field("What will you do?"));
  expect(title()).toContain("Next week");
  expect(names("2026-12-30")).toEqual(["Budget"]);
  expect(toast()).toContain("Planned “Budget” for Wed, Dec 30 at 9:00 AM");
  await press("Undo");
  expect(names("2026-12-30")).toEqual([]);
});

it("moves an hour to the same day a week on, from its menu", async () => {
  seed("a", TODAY, "14:00", "Draft");
  await week(); await press("More for Draft"); await press("Move to Thu, Dec 31");
  expect(hours()).toEqual(["2026-12-31 14:00 Draft"]);
  await press("Undo");
  expect(hours()).toEqual(["14:00 Draft"]);
});
