// @vitest-environment happy-dom
// The week ahead (Labs, `labsWeekahead`) on the real App: off it leaves no trace, on it reads once, opens days, tasks and Fit my
// tasks, hides until the next week and comes back from the menu.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import manifest from "../manifest.json";
import { WEEK_KEY } from "../src/core/weekahead";
import type { Store } from "../src/store";
import { audience } from "../src/ui/Redacted";
import { modal, weekAhead } from "../src/ui/ctx";
import { button, decl, labHost, mountLab, press, settle, type LabHost } from "./labKit";

let aud: Record<string, unknown> = {};
let project: string | undefined;
const heard = new Set<(e: unknown) => void>();
vi.mock("@mini/sdk", async () => {
  const { redactWidgetOutput } = await import("@mini/types/redaction");
  return { mini: { get audience() { return aud; }, get context() { return { workspace: "acct/ws_1", project }; }, on: (event: string, fn: (e: unknown) => void) => { if (event !== "storage.changed") return () => {}; heard.add(fn); return () => heard.delete(fn); }, activeInterval: () => () => {}, redactWidget: (d: unknown, p: string | undefined) => redactWidgetOutput(d, p, { ...aud, surface: "dashboard" }) } };
});

const root = document.createElement("div");
document.body.append(root);
let store: Store | undefined;
// Monday, January 12 2026.
const at = (day: number, h = 8, m = 0) => new Date(2026, 0, day, h, m);
beforeAll(async () => { await import("../src/ui/WeekAheadCard"); await import("../src/ui/WrapUpCard"); });
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: at(12) }); });
afterEach(() => { render(null, root); store?.dispose(); store = undefined; project = undefined; aud = {}; audience.value = {}; modal.value = null; heard.clear(); vi.useRealTimers(); });

const ON = { labsWeekahead: true };
const BOARD = { board: { columns: [{ id: "a", name: "To do" }, { id: "z", name: "Done" }] }, tasks: ["Send the invoice", "Order the banners", "Book the van"].map((title, i) => ({ id: `t${i}`, title, columnId: "a", due: "2026-01-14", updatedAt: 1 })) };
const DAY = { events: [{ title: "Planning", start: "2026-01-14T09:00", end: "2026-01-14T14:00", day: "2026-01-14", mine: true }], now: "", truncated: false };
interface Asked { day: unknown[]; blocks: unknown[]; hours: unknown[] }
function host(over: Partial<LabHost> = {}): LabHost & { asked: Asked } {
  const asked: Asked = { day: [], blocks: [], hours: [] };
  const h = labHost([decl("dev.mini.teamboard", "due-soon"), decl("dev.mini.schedule", "next")], {
    readDay: async (i) => { asked.day.push(i); return DAY; }, readHours: async (i) => { asked.hours.push(i); return null; },
    readBlocks: async (i) => { asked.blocks.push(i); return { blocks: [{ id: "b", title: "Send the invoice", start: at(13, 9).getTime(), end: at(13, 10).getTime(), taskId: "t0" }], now: 0, fit: { lengths: [] } }; }, ...over,
  });
  h.answers = { "teamboard.tasks.list.v1": BOARD };
  return Object.assign(h, { asked });
}
const card = () => root.querySelector('[data-testid="weekahead"]');
const row = (day: string) => root.querySelector(`[data-testid="week-${day}"]`);
const tick = async (d: Date) => { vi.setSystemTime(d); await act(async () => { if (store) store.minute.value = d.getTime(); }); await settle(); };
/** On the first use in a run the card's own file takes a moment to arrive. */
const mount = async (h: LabHost, settings: Record<string, unknown>, mem?: Map<string, unknown>) => {
  const m = await mountLab(root, { host: h, settings, ...(mem ? { mem } : {}) });
  await vi.waitFor(() => { if (!weekAhead.value) throw new Error("not there yet"); });
  await settle();
  return m;
};
const boardReads = (h: LabHost) => h.reads.filter((r) => r.action === "teamboard.tasks.list.v1");

it("is declared as a switch that starts off", () => {
  expect(manifest.settings.find((x) => x.key === "labsWeekahead")).toMatchObject({ type: "boolean", default: false, title: "Labs: The week ahead" });
});

it("off: nothing shows, nothing is read or kept", async () => {
  const h = host(), m = await mountLab(root, { host: h });
  store = m.store;
  expect(card()).toBeNull();
  expect(h.asked).toEqual({ day: [], blocks: [], hours: [] });
  expect(m.touched).not.toContain(WEEK_KEY);
  expect(heard.size).toBe(0);
});

it("on: one sentence, a row for each working day, and every press opens the right thing", async () => {
  const h = host();
  store = (await mount(h, ON)).store;
  expect(card()?.textContent).toContain("Wednesday is the fullest: 5 hr of meetings and 3 tasks due.");
  expect(root.querySelectorAll(".wk-day")).toHaveLength(5);
  expect(row("2026-01-14")?.textContent).toContain("5 hr of meetings, 5 hr free");
  expect(h.asked).toEqual({ day: [{ from: "2026-01-12", to: "2026-01-18", limit: 100 }], blocks: [{ from: "2026-01-12", to: "2026-02-01" }], hours: [{ from: "2026-01-12", to: "2026-01-18" }] });
  // In order: the day, then its tasks.
  expect([...(row("2026-01-14")?.querySelectorAll("button") ?? [])].map((b) => b.textContent)).toEqual(["Wednesday Jan 145 hr of meetings, 5 hr free", "Send the invoice", "Order the banners", "Book the van"]);
  await act(async () => { row("2026-01-14")?.querySelector<HTMLButtonElement>(".wk-open")?.click(); });
  await press("Order the banners");
  await press("Find time for 2 tasks");
  const opened = h.opened as { app: string; params: Record<string, unknown> }[];
  expect(opened.map((o) => o.app)).toEqual(["dev.mini.schedule", "dev.mini.teamboard", "dev.mini.schedule"]);
  expect(opened[0]?.params).toMatchObject({ day: "2026-01-14" });
  expect(opened[1]?.params).toEqual({ task: "t1" });
  expect(JSON.parse(String(opened[2]?.params.fit))).toEqual({ tasks: [{ id: "t1", title: "Order the banners" }, { id: "t2", title: "Book the van" }] });
});

it("reads once, not by the minute; again when the Dashboard comes back, and when another week begins", async () => {
  const h = host();
  store = (await mount(h, ON)).store;
  expect(boardReads(h)).toHaveLength(1);
  for (const m of [1, 10, 50]) await tick(at(12, 8, m));
  expect(boardReads(h)).toHaveLength(1);
  await act(async () => { store?.setHidden("t", true); });
  await act(async () => { store?.setHidden("t", false); });
  await settle();
  expect(boardReads(h)).toHaveLength(2);
  await tick(at(15, 12));
  expect(boardReads(h)).toHaveLength(3);
  expect(h.asked.day.at(-1)).toMatchObject({ from: "2026-01-15", to: "2026-01-25" });
  expect(card()?.textContent).toContain("Next week, Jan 19 to Jan 23");
});

it("hides until the next week with one press, with Undo, and comes back from the menu", async () => {
  const m = await mount(host(), ON);
  store = m.store;
  await press("Hide until next week");
  expect(card()).toBeNull();
  expect(m.mem.get(WEEK_KEY)).toEqual({ hidden: "2026-01-12" });
  await press("Undo");
  expect(card()).not.toBeNull();
  await press("Hide until next week");
  await press("Edit");
  await press("More");
  await press("Show The week ahead");
  await press("Done");
  expect(card()).not.toBeNull();
  await press("Hide until next week");
  await tick(at(15, 13));
  expect(card()?.textContent).toContain("Next week");
});

it("another window hides it here too, and a week hidden before is over by now", async () => {
  const mem = new Map<string, unknown>([[WEEK_KEY, { hidden: "2026-01-05" }]]);
  store = (await mount(host(), ON, mem)).store;
  expect(card()).not.toBeNull();
  mem.set(WEEK_KEY, { hidden: "2026-01-12" });
  await act(async () => { for (const fn of heard) fn({ appId: "dev.mini.dashboard", workspace: "", key: WEEK_KEY }); });
  await settle();
  expect(card()).toBeNull();
  expect(weekAhead.value?.hidden).toBe(true);
});

it("an app that is missing, refuses or is off leaves out only its part", async () => {
  const h = host();
  h.answers["teamboard.tasks.list.v1"] = new Error("no");
  store = (await mount(h, ON)).store;
  expect(card()?.textContent).toContain("Wednesday is the fullest: 5 hr of meetings.");
  expect(card()?.textContent).toContain("Board could not be read, so its part is missing.");
  render(null, root); store.dispose();
  const alone = host({ async widgets() { return { decls: [decl("dev.mini.teamboard", "due-soon")], source: "widgets" }; } });
  store = (await mount(alone, ON)).store;
  expect(card()?.textContent).toContain("3 tasks are due, all of them on Wednesday.");
  expect(alone.asked).toEqual({ day: [], blocks: [], hours: [] });
  expect(row("2026-01-14")?.querySelector("button.wk-open")).toBeNull();
  render(null, root); store.dispose();
  store = (await mount(labHost([]), ON)).store;
  expect(card()?.textContent).toContain("Your week shows here once you have Schedule or Board.");
});

it("drops an answer that comes after another project's board is on screen", async () => {
  let free: ((v: unknown) => void) | undefined;
  const h = host({ readDay: () => new Promise((r) => { free = r; }) });
  let key = "one";
  store = (await mount(h, ON)).store;
  const first = free;
  Object.assign(store, { contextKey: () => key });
  key = "two";
  await act(async () => { store?.expireBoardScope(); });
  await settle();
  expect(free).not.toBe(first);
  await act(async () => { first?.({ ...DAY, events: [{ ...DAY.events[0], end: "2026-01-14T18:00" }] }); });
  await settle();
  expect(card()?.textContent).not.toContain("9 hr of meetings");
  await act(async () => { free?.(DAY); });
  await settle();
  expect(card()?.textContent).toContain("5 hr of meetings");
});

it("waits behind one button while Wrap up the day is open, and says nothing while presenting", async () => {
  vi.setSystemTime(at(12, 17));
  store = (await mount(host(), { ...ON, labsWrapup: true })).store;
  expect(card()).toBeNull();
  await press("Show The week ahead");
  expect(card()).not.toBeNull();
  await act(async () => { aud = { presenting: true }; audience.value = { presenting: true }; });
  await settle();
  expect(card()).toBeNull();
  expect(button("Show The week ahead")).toBeUndefined();
});
