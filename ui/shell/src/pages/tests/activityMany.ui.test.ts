// @vitest-environment happy-dom
// Round two hundred and ninety-two: Activity stays quick with a thousand events loaded. Measured first, in happy-dom with the real
// page, 1,000 events read 60 at a time as the person scrolls to the end (the page keeps every event it has read; the host keeps 90
// days). Already fine: the first open (the kit's table draws 60 rows and the rest ahead of scroll). Slow: every row's cells were
// drawn again whenever anything changed, so a new event arriving drew all 1,000 rows (about 100 ms), each writing its full date with
// a new formatter (`fullTime`, about 56 ms per 1,000); each key typed in the search read every event's detail again (about 20 ms per
// 1,000); and clearing a search drew at once every row the table had grown to (about 550 ms). Now a cell is drawn again only when
// its event or what it reads besides changes (`Kept`), `fullTime` writes from one kept formatter in the same words, the search reads
// each event's words once, and a new search or filter shows its first 60 rows at once and the rest ahead of scroll (the kit Table's
// `resetKey`). The words, the order and the controls are as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, options, render, type VNode } from "preact";
import { act } from "preact/test-utils";
import type { ActivityEvent } from "@mini/types";
import { api } from "../../api/client";
import { ActivityPage } from "../activity";
import { applyFilter, eventDetailShown, eventSummaryShown, type Filter } from "../activity/logic";
import { fullTime } from "../common/format";
import { invalidateLoadCache } from "../common/hooks";
import { redactSecrets } from "../common/redact";
import { activityTick } from "../../state";
import { labPremended, resetLabsForTest } from "../../state/labs";
import type { PageProps } from "../common/shell";

/** An IntersectionObserver the test drives: `reach` says every sentinel watched is in view, as scrolling to it would. */
class ScrollIO {
  static all: ScrollIO[] = [];
  watched = new Set<Element>();
  constructor(readonly cb: (entries: { isIntersecting: boolean; target: Element }[]) => void) { ScrollIO.all.push(this); }
  observe(el: Element) { this.watched.add(el); }
  unobserve(el: Element) { this.watched.delete(el); }
  disconnect() { this.watched.clear(); }
  static reach() { for (const io of ScrollIO.all) { const seen = [...io.watched].map((target) => ({ isIntersecting: true, target })); if (seen.length) io.cb(seen); } }
}

const N = 1000;
const LOCKED = { code: "conflict", message: "Your data is locked. Unlock Mini to read or save it.", detail: { reason: "sealed_locked", lock: "idle" } };
const KINDS = ["action.invoke", "capability.call", "request.decided", "request.created"];
/** Event `i`, ten minutes older than event `i - 1`: the Agent or the person, three apps, now and then failed, refused or locked. */
const ev = (i: number, now: number): ActivityEvent => ({
  id: `ev_${String(100_000 - i)}`, at: now - i * 600_000,
  actor: i % 3 ? { kind: "agent", runId: `run_${i % 9}`, appId: "dev.mini.agent" } : { kind: "user" },
  kind: KINDS[(i + 4) % 4], appId: ["dev.mini.notes", "dev.mini.files", "dev.mini.browser"][(i + 3) % 3], action: "notes.create.v1", task: i % 2 ? `run_${i % 9}` : undefined,
  summary: `Made note ${i} for card 4242 4242 4242 4242`, result: i % 7 === 0 ? "error" : i % 5 === 0 ? "denied" : "ok",
  detail: { input: { title: `Note ${i}`, body: "Some words ".repeat(8), token: `secret-${i}` }, error: i % 7 === 0 ? (i % 2 ? LOCKED : { code: "upstream_error", message: "The site did not answer" }) : undefined },
}) as ActivityEvent;

let pool: ActivityEvent[] = [];
let root: HTMLElement;
let timeCells = 0;
const before = options.diffed;
beforeEach(() => {
  resetLabsForTest(); invalidateLoadCache(); ScrollIO.all = [];
  vi.stubGlobal("IntersectionObserver", ScrollIO);
  // Each read gives new objects, as the host's JSON does.
  vi.spyOn(api, "activity").mockImplementation(async (f: { before?: number; beforeId?: string; limit?: number } = {}) => {
    const b = f.before;
    const from = b === undefined ? pool : pool.filter((e) => e.at < b || (e.at === b && e.id < (f.beforeId ?? "")));
    return structuredClone(from.slice(0, f.limit ?? 60));
  });
  vi.spyOn(api, "activityStats").mockResolvedValue({ days: [], totals: {} });
  vi.spyOn(api, "agents").mockResolvedValue([]);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
  root = document.createElement("div"); document.body.appendChild(root);
  timeCells = 0;
  // The Time column's words are drawn inside the cell, so they are diffed once each time its cell is drawn.
  options.diffed = (v: VNode) => { if (v.type === "span" && (v.props as Record<string, unknown>).class === "num muted") timeCells++; before?.(v); };
});
afterEach(() => { options.diffed = before; act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); resetLabsForTest(); invalidateLoadCache(); });

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
/** Wait, a task at a time and for at most `ms`, until `done`. */
const until = async (done: () => boolean, ms = 5000) => { const end = Date.now() + ms; while (!done() && Date.now() < end) await flush(); expect(done()).toBe(true); };
const rows = () => [...root.querySelectorAll<HTMLTableRowElement>("tbody tr")];
const lines = () => rows().map((r) => r.children[1]?.textContent ?? "");
const search = () => root.querySelector<HTMLInputElement>('input[placeholder="Search activity"]');
const type = (text: string) => act(() => { const s = search(); if (!s) return; s.value = text; s.dispatchEvent(new Event("input", { bubbles: true })); });
/** Scroll to the end until `n` rows are drawn, the page reading the log 60 at a time. */
const scrollTo = async (n: number) => {
  for (let k = 0; k < 100 && rows().length < n; k++) { await act(async () => { ScrollIO.reach(); }); await flush(); }
  expect(rows()).toHaveLength(n);
};
/** The page opened afresh with `N` events in the log, scrolled to the end. */
const openAll = async () => {
  pool = Array.from({ length: N }, (_, i) => ev(i, Date.now()));
  invalidateLoadCache();
  act(() => { render(null, root); });
  act(() => { render(h(ActivityPage, { navigate() {}, openApp() {}, toast() {}, params: {} } as unknown as PageProps), root); });
  await until(() => rows().length === 60);
  await scrollTo(N);
};

describe("the full date Activity writes on every row", () => {
  it("is the words toLocaleString wrote, from one kept formatter", () => {
    const o: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "medium" };
    for (const t of [Date.UTC(2026, 0, 5, 7, 3, 9), Date.UTC(2026, 6, 30, 23, 59, 59), Date.now(), 0]) expect(fullTime(t)).toBe(new Date(t).toLocaleString(undefined, o));
    expect(fullTime(Number.NaN)).toBe("Invalid Date");
    expect(fullTime(9e15)).toBe(new Date(9e15).toLocaleString(undefined, o));
    const make = vi.spyOn(Intl, "DateTimeFormat");
    const perCall = vi.spyOn(Date.prototype, "toLocaleString");
    for (let i = 0; i < N; i++) fullTime(Date.now() - i * 600_000);
    expect(make).not.toHaveBeenCalled();
    expect(perCall).not.toHaveBeenCalled();
  });
});

describe("Activity's search reads each event's words once", () => {
  it("finds exactly what it found before: the log as written, the line and the Detail as shown", () => {
    const now = Date.now();
    const events = Array.from({ length: 300 }, (_, i) => ev(i, now));
    // The search as it read each event before this round, on every key.
    const was = (f: Filter) => events.filter((e) => {
      const q = f.q.trim().toLowerCase();
      if (!q) return true;
      return [e.summary, e.action, e.kind, e.appId, e.task, JSON.stringify(redactSecrets(e.detail ?? {})), eventSummaryShown(e), eventDetailShown(e)].join(" ").toLowerCase().includes(q);
    });
    for (const q of ["note 12", "4242 4242 4242 4242", "•••• 4242", "upstream_error", "secret-1", "[hidden]", "RUN_3", "files", "nothing like it"]) {
      const f: Filter = { actor: "all", app: "", q, range: "90d" };
      expect(applyFilter(events, f, now).map((e) => e.id), q).toEqual(was(f).map((e) => e.id));
      // A second key over the same events reads the words it kept, with the same result.
      expect(applyFilter(events, f, now).map((e) => e.id), q).toEqual(was(f).map((e) => e.id));
    }
  });
});

describe(`Activity with ${N} events loaded`, () => {
  it("a new event arriving draws the cells of the rows the log's head brought, and none of the older ones", async () => {
    const times: number[] = [];
    for (let k = 0; k < 3; k++) {
      await openAll();
      expect(lines()).toEqual(pool.map((e) => eventSummaryShown(e)));
      pool = [ev(-1 - k, Date.now()), ...pool];
      timeCells = 0;
      const t = performance.now();
      act(() => { activityTick.value++; });
      // The page waits 400 ms for more events to land together, then reads the log's newest 60 again.
      await until(() => lines()[0] === `Made note ${-1 - k} for card •••• 4242`);
      times.push(performance.now() - t - 400);
      expect(timeCells).toBe(60);
    }
    // Before this round every one of the 1,000 rows was drawn again (about 100 ms here at best).
    console.info(`Activity, ${N} events: a new event ${Math.min(...times).toFixed(0)} ms at best after the page's 400 ms wait, 60 rows' cells drawn (happy-dom); ${times.map((x) => x.toFixed(0)).join(", ")}`);
    expect(Math.min(...times)).toBeLessThan(1000);
  }, 60_000);

  it("a key typed in the search draws no row it keeps, and a new search shows its first rows at once and the rest ahead of scroll", async () => {
    await openAll();
    const keys: number[] = [], clears: number[] = [];
    for (let k = 0; k < 3; k++) {
      type("note 1");
      // Note 1, 10 to 19 and 100 to 199: 111 events, the first 60 drawn at once.
      expect(rows()).toHaveLength(60);
      timeCells = 0;
      let t = performance.now();
      type("note 12");
      keys.push(performance.now() - t);
      expect(timeCells).toBe(0);
      expect(lines()).toEqual(pool.filter((e) => /note 12\d* /.test(e.summary.toLowerCase())).map((e) => eventSummaryShown(e)));
      t = performance.now();
      type("");
      clears.push(performance.now() - t);
      expect(rows()).toHaveLength(60);
      expect(lines()).toEqual(pool.slice(0, 60).map((e) => eventSummaryShown(e)));
      await scrollTo(N);
    }
    expect(lines()).toEqual(pool.map((e) => eventSummaryShown(e)));
    // Before this round a second key took about 23 ms here and clearing the search about 550 ms, drawing every row again.
    console.info(`Activity, ${N} events: a second key ${Math.min(...keys).toFixed(0)} ms, clearing the search ${Math.min(...clears).toFixed(0)} ms at best (happy-dom)`);
    expect(Math.min(...keys)).toBeLessThan(500);
    expect(Math.min(...clears)).toBeLessThan(1000);
  }, 60_000);

  it("a cell still changes when what it reads besides its event does: Pre-mended switched on says Refused", async () => {
    await openAll();
    const locked = pool.findIndex((e) => (e.detail?.error as { code?: string } | undefined)?.code === "conflict");
    expect(locked).toBeGreaterThan(0);
    const result = () => rows()[locked]?.children[2]?.textContent;
    expect(result()).toBe("Failed");
    act(() => { labPremended.value = true; });
    expect(result()).toBe("Refused");
    act(() => { labPremended.value = false; });
    expect(result()).toBe("Failed");
  }, 30_000);
});
