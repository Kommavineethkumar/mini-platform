// @vitest-environment happy-dom
// Wrap up the day (Labs, `labsWrapup`) on the real App: off it leaves no trace, on it shows from its hour, folds, keeps a line.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { SuggestionCard } from "@mini/types";
import manifest from "../manifest.json";
import { DashError } from "../src/client";
import { WRAP_KEY } from "../src/core/wrapup";
import type { Store } from "../src/store";
import { audience } from "../src/ui/Redacted";
import { cards } from "../src/ui/Suggested";
import { modal } from "../src/ui/ctx";
import { button, decl, key, labHost, mountLab, press, settle } from "./labKit";

let aud: Record<string, unknown> = {};
vi.mock("@mini/sdk", async () => {
  const { redactWidgetOutput } = await import("@mini/types/redaction");
  return { mini: { get audience() { return aud; }, on: () => () => {}, activeInterval: () => () => {}, redactWidget: (d: unknown, p: string | undefined) => redactWidgetOutput(d, p, { ...aud, surface: "dashboard" }) } };
});

const root = document.createElement("div");
document.body.append(root);
let store: Store | undefined;
const at = (h: number, m = 0, day = 14) => new Date(2026, 0, day, h, m);
beforeAll(async () => { await import("../src/ui/WrapUpCard"); });
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: at(17) }); });
afterEach(() => { render(null, root); store?.dispose(); store = undefined; aud = {}; audience.value = {}; cards.value = []; modal.value = null; vi.useRealTimers(); });

const ON = { labsWrapup: true };
const DECLS = [decl("dev.mini.focus", "active"), decl("dev.mini.teamboard", "due-soon"), decl("dev.mini.schedule", "next"), decl("dev.mini.agent", "runs")];
const host = () => {
  const h = labHost(DECLS);
  h.answers = {
    "focus.session.digest.v1": { totals: { completed: 2, focusedMinutes: 50 } },
    "agent.runs.list.v1": { runs: [{ id: "r", status: "waiting", startedAt: at(9).getTime() }] },
    "teamboard.tasks.list.v1": { board: { columns: [{ id: "a", name: "To do" }, { id: "z", name: "Done" }] }, tasks: [{ id: "t1", title: "Send the invoice", columnId: "a", due: "2026-01-14", updatedAt: 1 }] },
    "schedule.events.list.v1": { events: [{ title: "Standup", start: "2026-01-15T09:30" }], now: "", truncated: false },
  };
  return h;
};
const card = () => root.querySelector('[data-testid="wrapup"]');
const tick = async (d: Date) => { vi.setSystemTime(d); await act(async () => { if (store) store.minute.value = d.getTime(); }); await settle(); };
const type = async (v: string) => { const i = card()?.querySelector("input"); if (!i) throw new Error("no field"); await act(async () => { i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); }); };
const saved = async (mem: Map<string, unknown>, f: (v: unknown) => void) => vi.waitFor(() => f(mem.get(WRAP_KEY)), { timeout: 2000 });

it("is declared as a switch that starts off", () => {
  const s = manifest.settings.find((x) => x.key === "labsWrapup");
  expect(s).toMatchObject({ type: "boolean", default: false, title: "Labs: Wrap up the day" });
  expect(s?.description).toContain("Off by default; also in Settings › Labs.");
});

it("off: nothing shows, nothing is read or asked for", async () => {
  const h = host();
  const m = await mountLab(root, { host: h, mem: new Map([[WRAP_KEY, { from: 16, doneOn: "", notes: [{ day: "2026-01-13", text: "Call Dana" }] }]]) });
  store = m.store;
  expect(root.querySelector(".wu")).toBeNull();
  expect(m.touched).not.toContain(WRAP_KEY);
  expect(h.reads.map((r) => r.action).filter((a) => a !== "agent.runs.list.v1")).toEqual([]);
});

it("on: says what is finished, open and first tomorrow, and every line opens its app", async () => {
  const h = host();
  store = (await mountLab(root, { host: h, settings: ON })).store;
  expect(card()?.textContent).toContain("2 focus blocks finished");
  expect(card()?.textContent).toContain("Send the invoice");
  expect(card()?.textContent).toContain("1 agent run waiting for you");
  expect(card()?.textContent).toContain("Standup");
  expect(h.reads.find((r) => r.action === "schedule.events.list.v1")?.input).toEqual({ from: "2026-01-15", to: "2026-01-15" });
  expect(h.reads.find((r) => r.action === "teamboard.tasks.list.v1")?.input).toEqual({ limit: 500 });
  await press(/Send the invoice/);
  expect(h.opened.at(-1)).toEqual({ app: "dev.mini.teamboard", view: "main", params: { task: "t1" } });
  await press(/Standup/);
  expect(h.opened.at(-1)).toMatchObject({ app: "dev.mini.schedule" });
});

it("names tomorrow's first event from the day Schedule gives the Dashboard, without reading its widget", async () => {
  const h = host();
  const asked: unknown[] = [];
  h.readDay = async (input) => { asked.push(input); return { events: [{ title: "Dentist", start: "2026-01-15T08:15", mine: true, private: true }] }; };
  let widget = 0;
  h.widgetRead = async () => { widget++; return { status: "ok", data: null }; };
  const m = await mountLab(root, { host: h, settings: ON });
  store = m.store;
  expect(card()?.textContent).toContain("Dentist");
  expect(asked).toEqual([{ from: "2026-01-15", to: "2026-01-15" }]);
  expect(h.reads.some((r) => r.action.startsWith("schedule."))).toBe(false);
  expect(widget).toBe(0);
  // What is on the card is kept nowhere.
  expect(JSON.stringify([...m.mem])).not.toContain("Dentist");
});

it("says only that something is there when the person turned the titles off, and does not ask the widget instead", async () => {
  const h = host();
  h.readDay = async () => ({ events: [{ title: "A private event", start: "2026-01-15T09:30", busy: true }] });
  h.data["dev.mini.schedule/next"] = { kind: "timeline", items: [{ id: "x", title: "Dentist", time: at(9, 30, 15).getTime() }] } as never;
  store = (await mountLab(root, { host: h, settings: ON })).store;
  expect(card()?.textContent).toContain("A private event");
  expect(card()?.textContent).not.toContain("Dentist");
});

it("a Schedule that refuses the day, or has none, is asked for the list and named by its widget", async () => {
  for (const readDay of [async () => null, async () => { throw new Error("Refused"); }]) {
    const h = host();
    h.readDay = readDay;
    h.answers["schedule.events.list.v1"] = { events: [{ title: "A private event", start: "2026-01-15T09:30", busy: true }] };
    h.data["dev.mini.schedule/next"] = { kind: "timeline", items: [{ id: "x", title: "Dentist", time: at(9, 30, 15).getTime() }] } as never;
    store = (await mountLab(root, { host: h, settings: ON })).store;
    expect(card()?.textContent).toContain("Dentist");
    render(null, root); store.dispose(); store = undefined;
  }
});

it("waits for its hour, asks for nothing before it, and goes at midnight", async () => {
  vi.setSystemTime(at(15, 50));
  const h = host();
  store = (await mountLab(root, { host: h, settings: ON })).store;
  expect(card()).toBeNull();
  expect(h.reads.some((r) => r.action.startsWith("focus"))).toBe(false);
  await tick(at(16));
  expect(card()).not.toBeNull();
  const n = h.reads.length;
  await tick(at(16, 1));
  expect(h.reads.length).toBe(n);
  await tick(at(16, 6));
  expect(h.reads.length).toBeGreaterThan(n);
  await tick(at(0, 1, 15));
  expect(card()).toBeNull();
});

it("Done for today folds it until tomorrow, keeps the focus, and can be opened again", async () => {
  const m = await mountLab(root, { host: host(), settings: ON });
  store = m.store;
  await press("Done for today");
  expect(card()).toBeNull();
  expect(document.activeElement?.textContent).toBe("Open again");
  await saved(m.mem, (v) => expect(v).toMatchObject({ doneOn: "2026-01-14" }));
  await press("Open again");
  expect(card()).not.toBeNull();
  expect(document.activeElement?.textContent).toBe("Done for today");
  await press("Done for today");
  await tick(at(17, 0, 15));
  expect(card()).not.toBeNull();
});

it("one thing for tomorrow: kept, shown the next morning, ticked off and unticked", async () => {
  const m = await mountLab(root, { host: host(), settings: ON });
  store = m.store;
  await type("Call Dana");
  expect(root.querySelector(".wu-notes")).toBeNull();
  await saved(m.mem, (v) => expect(v).toMatchObject({ notes: [{ day: "2026-01-14", text: "Call Dana" }] }));
  await tick(at(8, 0, 15));
  const box = () => root.querySelector<HTMLInputElement>(".wu-notes input");
  expect(root.querySelector(".wu-notes")?.textContent).toContain("Call Dana");
  expect(root.querySelector(".wu-notes")?.textContent).toContain("One thing for today");
  await act(async () => { box()?.click(); });
  await saved(m.mem, (v) => expect(v).toMatchObject({ notes: [] }));
  expect(root.querySelector(".wu-notes")?.textContent).toContain("Ticked off");
  await act(async () => { box()?.click(); });
  await saved(m.mem, (v) => expect(v).toMatchObject({ notes: [{ text: "Call Dana" }] }));
  await act(async () => { box()?.click(); });
  await tick(at(8, 1, 15));
  expect(root.querySelector(".wu-notes")).toBeNull();
});

it("the hour is chosen in More, by keyboard too", async () => {
  const m = await mountLab(root, { host: host(), settings: ON });
  store = m.store;
  await press("More for Wrap up the day");
  const later = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].filter((x) => x.textContent?.startsWith("Show from"));
  expect(later.length).toBe(7);
  await key(document.activeElement ?? window, "Escape");
  expect(document.querySelector('[role="menuitem"]')).toBeNull();
  await press("More for Wrap up the day");
  await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent?.startsWith("Show from") && /(^|\D)(6|18):00/.test(x.textContent))?.click(); });
  await settle();
  expect(card()).toBeNull();
  await saved(m.mem, (v) => expect(v).toMatchObject({ from: 18 }));
});

it("one block at a time: waits behind the checklist, and holds the suggestions while open", async () => {
  const c: SuggestionCard = { id: "a", source: "app", kind: "add", app: "dev.mini.weather", appName: "Weather", widget: "now", widgetTitle: "Now", reason: "Handy", createdAt: 1 };
  cards.value = [c];
  store = (await mountLab(root, { host: host(), settings: ON })).store;
  expect(root.querySelector('[data-testid="suggested-shelf"]')).toBeNull();
  await press("Done for today");
  expect(root.querySelector('[data-testid="suggested-shelf"]')).not.toBeNull();
  render(null, root); store.dispose();
  store = (await mountLab(root, { host: host(), settings: ON, setup: true })).store;
  expect(card()).toBeNull();
  await press("Wrap up the day");
  expect(card()).not.toBeNull();
});

it("not while presenting, not while editing, not on a dashboard the organization fixed", async () => {
  store = (await mountLab(root, { host: host(), settings: ON })).store;
  const s = store;
  await act(async () => { s.editing.value = true; });
  expect(card()).toBeNull();
  await act(async () => { s.editing.value = false; });
  await settle();
  expect(card()).not.toBeNull();
  await act(async () => { aud = { presenting: true }; audience.value = { presenting: true }; });
  expect(root.querySelector(".wu")).toBeNull();
  await act(async () => { aud = {}; audience.value = {}; s.fixed.value = true; });
  expect(root.querySelector(".wu")).toBeNull();
});

it("switched off mid-use it goes at once; what was written is kept but not shown", async () => {
  const m = await mountLab(root, { host: host(), settings: ON });
  store = m.store;
  await type("Call Dana");
  await act(async () => { m.store.setMine({}); });
  expect(root.querySelector(".wu")).toBeNull();
  expect(button("Show suggestions")).toBeUndefined();
  await saved(m.mem, (v) => expect(v).toMatchObject({ notes: [{ text: "Call Dana" }] }));
});

it("an app that fails is named, the rest still shows; a damaged record reads as an empty one", async () => {
  const h = host();
  h.answers["focus.session.digest.v1"] = new DashError("internal", "It is taking a break.");
  const m = await mountLab(root, { host: h, settings: ON, mem: new Map<string, unknown>([[WRAP_KEY, { from: "late", notes: 7 }]]) });
  store = m.store;
  expect(card()?.textContent).toContain("Couldn't read Focus: It is taking a break.");
  expect(card()?.textContent).toContain("Send the invoice");
});
