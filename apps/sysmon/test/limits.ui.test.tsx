// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { startAlerts } from "../src/alerts/feed";
import { Limits } from "../src/alerts/Limits";
import { type AlertState, judge, noAlerts, packAlerts, unpackAlerts } from "../src/alerts/model";
import { ALERTS_KEY, ALERTS_TURN_KEY } from "../src/alerts/store";
import { Live } from "../src/live";
import { startTimeline } from "../src/timeline/feed";
import { DAY, emptyRecord, fold, HOUR, MINUTE, pack } from "../src/timeline/record";
import { RECORD_KEY, TURN_KEY } from "../src/timeline/store";
import { Timeline } from "../src/timeline/Timeline";
import { fakeDeps, settle, snapshot } from "./fixtures";

const NOW = new Date(2026, 2, 3, 12, 0).getTime(), MB = 1024 ** 2, GB = 1024 ** 3;
const host = document.body.appendChild(document.createElement("div"));
afterEach(() => { render(null, host); localStorage.clear(); });
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the page"); return v; };
const card = () => must(host.querySelector<HTMLElement>('[aria-label="Limits"]'));
const find = (t: string) => [...document.querySelectorAll<HTMLElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === t);
const press = (t: string) => act(async () => { must(find(t)).click(); await settle(); });
const later = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); await settle(); });

/** Two days at 600 MB, with an hour at 1.5 GB this morning; `still`: it goes on until now. */
function record(still = false) {
  let r = emptyRecord();
  for (let t = NOW - 2 * DAY; t <= NOW; t += 5 * MINUTE) {
    const web = (still ? t > NOW - HOUR : t > NOW - 4 * HOUR && t < NOW - 3 * HOUR) ? 1300 : 400;
    r = fold(r, [{ t, cpu: 5, mem: (200 + web) * MB, g: { host: [1, 200 * MB], webview: [4, web * MB] } }], t, { disk: 2 * GB });
  }
  return { ...r, savedAt: NOW };
}
const on: AlertState = { ...noAlerts(), on: true, limits: { mem: { at: GB, since: 0 }, cpu: null, disk: { at: 10 * GB, since: 0 } } };
/** As the background look would have left it. */
function told(r: ReturnType<typeof record>, s = on): AlertState {
  let a = s;
  for (let i = 1; i <= r.slots.length; i++) { const slots = r.slots.slice(0, i); a = judge(a, { ...r, slots }, must(slots.at(-1)).to).state; }
  return { ...a, episodes: a.episodes.map((e) => ({ ...e, told: "yes" as const })) };
}

async function mount(o: { alerts?: AlertState; off?: boolean; still?: boolean; noSchedule?: boolean; outside?: boolean } = {}) {
  const live = new Live(fakeDeps([snapshot({ t: NOW })]).deps), kv = new Map<string, unknown>([[RECORD_KEY, pack({ ...record(o.still), off: o.off === true })], [TURN_KEY, 1]]);
  if (o.alerts) { kv.set(ALERTS_KEY, packAlerts(o.alerts)); kv.set(ALERTS_TURN_KEY, 1); }
  const notices: string[] = [], pages: unknown[] = [];
  const cap = (async (c: string, op: string, a: { entries: Record<string, unknown> }) => {
    if (c === "schedule") { if (o.noSchedule) throw new Error("no"); return { schedules: [] }; }
    if (c === "notify") { notices.push(op); return { on: false, outside: o.outside ?? true }; }
    if (op === "getMany") return { values: Object.fromEntries(kv) };
    if (op === "compareExchangeMany") { for (const [k, v] of Object.entries(a.entries)) kv.set(k, structuredClone(v)); return { swapped: true }; }
    return { samples: [] };
  }) as never;
  const feed = startTimeline(live, { cap, now: () => NOW });
  startAlerts(feed, cap);
  await live.start();
  await Promise.all([import("../src/timeline/TimelineCard"), import("../src/alerts/LimitsCard")]);
  await act(async () => { render(<><Timeline live={live} table={false} /><Limits live={live} openPage={(p) => pages.push(p)} openLibrary={() => {}} /></>, host); await settle(); });
  await act(settle);
  return { feed, kv, notices, pages, kept: () => must(unpackAlerts(kv.get(ALERTS_KEY))) };
}

describe("Limits", () => {
  it("is off until the person turns it on, from values above what is usual, and never speaks from the page", async () => {
    const { kept, kv, notices } = await mount();
    expect(card().textContent).toMatch(/Mini can tell you when it uses too much/);
    expect(kv.has(ALERTS_KEY)).toBe(false);
    await press("Set limits…");
    expect(document.activeElement?.getAttribute("type")).toBe("checkbox");
    const sliders = [...card().querySelectorAll<HTMLInputElement>("input[type=range]")];
    expect(sliders.map((s) => `${s.getAttribute("aria-label")}: ${s.getAttribute("aria-valuetext")}`)).toEqual(["Memory limit: 1 GB", "Processor limit: 100% of one core", "Disk limit: 5 GB"]);
    expect(card().textContent).toMatch(/going by the last 2 days/);
    await act(async () => { const s = must(sliders[0]); s.value = String(GB / 2); s.dispatchEvent(new Event("input", { bubbles: true })); await settle(); });
    expect(card().querySelector(".lim-warn")?.textContent).toMatch(/Mini uses 600 MB right now/);
    await press("Use suggested values");
    expect(card().querySelector(".lim-warn")).toBeNull();
    await act(async () => { must(card().querySelectorAll<HTMLInputElement>("input[type=checkbox]")[1]).click(); await settle(); });
    await press("Turn on");
    await later();
    expect(kept()).toMatchObject({ on: true, limits: { mem: { at: GB, since: NOW }, cpu: null, disk: { at: 5 * GB } } });
    expect(card().textContent).toMatch(/Mini is within your limits\..*600 MB limit 1 GB/);
    expect(document.activeElement?.textContent).toBe("Change limits…");
    expect(notices).not.toContain("toast");
    // The first test draws the whole page for the first time, which a busy computer takes its time for.
  }, 20_000);
  it("says what is over, which part, and what helps", async () => {
    await mount({ still: true, alerts: told(record(true)) });
    expect(card().querySelector(".lim-say")?.textContent).toMatch(/^Mini has used more than 1 GB of memory for 55 min, mostly Web pages\.Close the apps, tabs and panes/);
    expect(card().querySelector(".lim-past li")?.textContent).toMatch(/^Memory reached 1.46 GB, mostly Web pagesSince 11:05 AM · limit 1 GBNow$/);
  });
  it("lists past alerts, and each opens its moment on the timeline, where it is marked", async () => {
    const { feed } = await mount({ alerts: told(record()) });
    expect(host.querySelectorAll(".tl-over")).toHaveLength(1);
    expect(host.querySelector(".tl-limit")).not.toBeNull();
    expect(host.querySelector(".tl-notes li")?.textContent).toBe("Over your limit of 1 GB, 8:05 AM to 9:00 AM, mostly Web pages");
    await act(async () => { must(card().querySelector<HTMLElement>(".lim-past button")).click(); await settle(); });
    await act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); await settle(); });
    expect(host.querySelector(".tl-fig")?.textContent).toMatch(/^8:\d\d AM1.46 GBMuch more than usual/);
    expect(document.activeElement?.classList.contains("tl-chart")).toBe(true);
    await act(async () => { feed.open({ what: "mem", at: NOW - 30 * DAY }); await settle(); });
    expect(host.textContent).toContain("That moment is no longer in the record.");
  });
  it("keeps quiet for a chosen time and can be ended, and turning off keeps the limits", async () => {
    const { kept } = await mount({ alerts: on });
    await press("Keep quiet…"); await press("For an hour");
    expect(kept().quietUntil).toBe(NOW + HOUR);
    expect(card().textContent).toContain("Quiet until 1:00 PM.");
    await press("End quiet");
    expect(kept().quietUntil).toBe(0);
    await press("More for Limits"); await press("Turn off limits");
    expect(kept()).toMatchObject({ on: false, limits: { mem: { at: GB } } });
    await press("Set limits…");
    expect(card().textContent).toMatch(/These are the limits you had\..*No limit/);
  });
  it("says what it cannot work without, with the way to it", async () => {
    const { feed } = await mount({ off: true, alerts: on });
    expect(card().textContent).toContain("Recording is off, and limits go by the record, so Mini cannot check them now.");
    expect(card().textContent).not.toContain("within your limits");
    await act(async () => { [...card().querySelectorAll("button")].find((b) => b.textContent === "Start recording")?.click(); await settle(); });
    expect(feed.on).toBe(true);
    render(null, host);
    await mount({ noSchedule: true });
    expect(card().textContent).toMatch(/may not look by itself, so Mini cannot watch a limit.*Open in Library/);
    expect(find("Set limits…")).toBeUndefined();
    render(null, host);
    const { pages } = await mount({ alerts: on, outside: false });
    expect(card().textContent).toMatch(/shows in Mini's window only.*Mini has to be running\. It checks every five minutes, and measures disk every three hours\./);
    await press("Show it outside Mini too");
    expect(pages).toEqual([{ view: "settings", params: { section: "notifications" } }]);
  });
  it("forgets past alerts with the record, and keeps the limits", async () => {
    const { kept } = await mount({ alerts: told(record()) });
    await press("More for Over time"); await press("Clear the record…");
    expect(host.querySelector(".confirm")?.textContent).toMatch(/and the past alerts with it/);
    await press("Clear the record");
    expect(kept()).toMatchObject({ on: true, episodes: [], limits: { mem: { at: GB } } });
  });
  it("saves only the limits that were changed, and leaves what the Agent set meanwhile", async () => {
    const { kept, kv } = await mount({ alerts: on });
    await press("Change limits…");
    kv.set(ALERTS_KEY, packAlerts({ ...on, limits: { ...on.limits, disk: { at: 20 * GB, since: NOW } } })); kv.set(ALERTS_TURN_KEY, 2);
    await act(async () => { const s = must(card().querySelector<HTMLInputElement>("input[type=range]")); s.value = String(2 * GB); s.dispatchEvent(new Event("input", { bubbles: true })); await settle(); });
    await press("Save"); await later();
    expect(kept().limits).toEqual({ mem: { at: 2 * GB, since: NOW }, cpu: null, disk: { at: 20 * GB, since: NOW } });
  });
  it("moves nothing by itself", () => {
    expect(readFileSync(`${import.meta.dirname}/../src/alerts/alerts.css`, "utf8")).not.toMatch(/\b(transition|animation)\s*:/);
  });
});
