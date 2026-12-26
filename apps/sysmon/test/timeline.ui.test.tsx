// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { Live } from "../src/live";
import { startTimeline } from "../src/timeline/feed";
import { DAY, emptyRecord, fold, HOUR, MINUTE, pack } from "../src/timeline/record";
import { RECORD_KEY, TURN_KEY } from "../src/timeline/store";
import { Timeline } from "../src/timeline/Timeline";
import { fakeDeps, settle, snapshot } from "./fixtures";

const NOW = new Date(2026, 2, 3, 12, 0).getTime(), MB = 1024 ** 2;
const host = document.body.appendChild(document.createElement("div"));
afterEach(() => { render(null, host); localStorage.clear(); });
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the page"); return v; };
const q = (s: string) => host.querySelector<HTMLElement>(s);
const button = (t: string) => must([...document.querySelectorAll<HTMLElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === t));
const press = (t: string) => act(async () => { button(t).click(); await settle(); });
const chart = () => must(q(".tl-chart"));
const key = (k: string) => act(async () => { chart().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); await settle(); });

/** Two days with a night closed and an hour with twice the memory. */
function days() {
  let r = emptyRecord();
  for (let t = NOW - 2 * DAY; t < NOW; t += 5 * MINUTE) {
    if (t > NOW - 14 * HOUR && t < NOW - 5 * HOUR) continue;
    const busy = t > NOW - 3 * HOUR && t < NOW - 2 * HOUR, web = busy ? 1300 : 400;
    r = fold(r, [{ t, cpu: 5, mem: (200 + web) * MB, g: { host: [1, 200 * MB], webview: [4, web * MB] } }], t, { startedAt: t - 1000, disk: 2048 * MB });
  }
  return pack({ ...r, savedAt: NOW });
}

/** What the host's calls take here. */
interface Args { keys: string[]; checks: Record<string, { present: boolean; value?: unknown }>; entries: Record<string, unknown>; since?: number; every?: number }
async function mount(o: { kept?: unknown; record?: boolean; noSchedule?: boolean; table?: boolean } = {}) {
  const f = fakeDeps([snapshot({ t: NOW })]), live = new Live(f.deps), kv = new Map<string, unknown>(o.kept || o.record === false ? [[RECORD_KEY, o.kept ?? pack({ ...emptyRecord(), off: true })], [TURN_KEY, 1]] : []);
  const s = { broken: false, schedules: [] as unknown[] };
  const cap = async (c: string, op: string, a: Args) => {
    if (c === "schedule") { if (o.noSchedule) throw Object.assign(new Error("no"), { code: "capability_not_granted" }); if (op === "set") s.schedules = [{ ...a, spec: { minutes: 5 } }]; if (op === "remove") s.schedules = []; return { schedules: s.schedules }; }
    if (s.broken) throw new Error("disk");
    if (op === "getMany") return { values: Object.fromEntries(kv) };
    if (op === "compareExchangeMany") { for (const [k, v] of Object.entries(a.entries)) kv.set(k, v); return { swapped: true }; }
    return { samples: [] };
  };
  const feed = startTimeline(live, { cap: cap as never, now: () => NOW });
  await live.start();
  // The card is loaded when it is first shown. Loaded here beforehand, a busy machine does not make the page late for the test.
  await import("../src/timeline/TimelineCard");
  await act(async () => { render(<Timeline live={live} table={o.table ?? false} openLibrary={() => {}} />, host); await settle(); });
  await act(settle);
  return { feed, kv, s };
}

describe("Over time", () => {
  it("leads with what is usual, shows the latest moment with its parts, and lists what stands out", async () => {
    await mount({ kept: days() });
    expect(q("h2 + p")?.textContent).toBe("Mini usually uses about 600 MB of memory.");
    expect(q(".tl-read")?.textContent).toMatch(/Latest/);
    const notes = [...host.querySelectorAll(".tl-notes li")].map((n) => n.textContent);
    expect(notes[0]).toMatch(/^Much more than usual, 9:05 AM to 9:55 AM, mostly Web pages$/);
    expect(notes[1]).toMatch(/^Nothing recorded, yesterday, 10:00 PM to today, 7:00 AM: Mini was closed$/);
    expect([...host.querySelectorAll('[aria-label="How far back"] [role=radio]')].map((b) => b.textContent)).toEqual(["Hour", "Day", "Week"]);
  });
  it("goes from moment to moment with the keys, and compares two of them in words", async () => {
    await mount({ kept: days() });
    const latest = chart().getAttribute("aria-valuetext");
    await key("ArrowLeft");
    expect(chart().getAttribute("aria-valuetext")).not.toBe(latest);
    expect(chart().getAttribute("aria-valuetext")).toMatch(/^11:5\d AM\. 600 MB, about usual\. Web pages 400 MB, Mini 200 MB\.$/);
    await key("Enter");
    expect(q(".tl-compare")?.textContent).toMatch(/^Comparing with 11:5\d AM/);
    await act(async () => { must(host.querySelector<HTMLElement>(".tl-notes button")).click(); await settle(); });
    expect(q(".tl-compare p")?.textContent).toMatch(/less memory than 9:\d\d AM, mostly Web pages/);
    expect([...host.querySelectorAll("[role=status]")].map((e) => e.textContent).join()).toMatch(/less memory than/);
    await press("Stop comparing");
    expect(q(".tl-compare")).toBeNull();
    await key("Escape");
    expect(q(".tl-read")?.textContent).toMatch(/Latest/);
  });
  it("moves through the record and comes back to now", async () => {
    await mount({ kept: days() });
    await press("Earlier");
    expect(q(".tl-time p")?.textContent).not.toMatch(/to now$/);
    await press("Back to now");
    expect(q(".tl-time p")?.textContent).toMatch(/to now$/);
    await act(async () => { must(q(".tl-strip")).dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true })); await settle(); });
    expect(must(q(".tl-strip")).getAttribute("aria-valuenow")).toBe("0");
    await press("Week");
    expect(q(".tl-strip")).toBeNull();
  });
  it("says what time is on screen after Earlier and Later, and never drops the keyboard on a button that ended", async () => {
    await mount({ kept: days() });
    const go = async (t: string) => { button(t).focus(); await press(t); await act(() => new Promise((r) => requestAnimationFrame(() => r()))); };
    const heard = () => q("span[role=status]")?.textContent;
    await go("Earlier");
    expect(heard()).toMatch(/ to .*\.$/);
    await go("Later");
    expect(heard()).toBe("Showing up to now.");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Earlier");
    await go("Earlier"); await go("Earlier");
    expect(button("Earlier").matches(":disabled")).toBe(true);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Later");
  });
  it("does not read the latest moment out again each time it moves on, only when a key was pressed", async () => {
    const { feed } = await mount({ kept: days() });
    await act(async () => { chart().focus(); await settle(); });
    const before = chart().getAttribute("aria-valuetext");
    const r = must(feed.record), last = must(r.slots.at(-1));
    await act(async () => { feed.record = { ...r, slots: [...r.slots.slice(0, -1), { ...last, mem: last.mem * 2 }] }; (feed as unknown as { notify(): void }).notify(); await settle(); });
    const now = must(q(".tl-v")?.textContent);
    expect(before).not.toContain(now);
    expect(chart().getAttribute("aria-valuetext")).toBe(before);
    await key("ArrowLeft"); await key("ArrowRight");
    expect(chart().getAttribute("aria-valuetext")).toContain(now);
  });
  it("stops, starts and clears, and asks before it clears", async () => {
    const { feed, kv, s } = await mount({ kept: days() });
    expect(s.schedules).toHaveLength(1);
    await press("More for Over time"); await press("Record how Mini runs");
    expect(feed.on).toBe(false);
    expect(s.schedules).toEqual([]);
    expect(host.textContent).toContain("Recording is off.");
    await press("Start recording");
    expect(s.schedules).toHaveLength(1);
    await press("More for Over time"); await press("Clear the record…");
    expect(document.activeElement?.textContent).toBe("Keep the record");
    await press("Clear the record");
    expect((kv.get(RECORD_KEY) as { slots: unknown[] }).slots).toEqual([]);
    expect(host.textContent).toContain("Recording has just begun.");
  });
  it("has words for every start: begun, off, not allowed to look by itself, and a record that cannot be read", async () => {
    await mount();
    expect(host.textContent).toContain("Recording has just begun.");
    render(null, host);
    await mount({ record: false });
    expect(host.textContent).toContain("Recording is off.");
    render(null, host);
    await mount({ kept: days(), noSchedule: true });
    expect(q(".tl-foot")?.textContent).toMatch(/^Recorded only while this page is open.*Open in Library$/);
    render(null, host);
    const { feed, s } = await mount();
    s.broken = true; feed.record = null;
    await act(() => feed.read());
    expect(host.textContent).toContain("The record could not be read.");
    s.broken = false;
    await press("Try again");
    expect(host.textContent).toContain("Recording has just begun.");
  });
  it("is a table too, and is not there without a record", async () => {
    await mount({ kept: days(), table: true });
    expect(host.querySelectorAll('table[aria-label="What Mini used over time"] tbody tr')).toHaveLength(24);
    expect(q(".tl-chart")).toBeNull();
    render(null, host);
    await act(() => { render(<Timeline live={new Live(fakeDeps([]).deps)} table={false} />, host); });
    expect(host.innerHTML).toBe("");
  });
  it("moves nothing by itself", () => {
    expect(readFileSync(`${import.meta.dirname}/../src/timeline/timeline.css`, "utf8")).not.toMatch(/\b(transition|animation)\s*:/);
  });
});
