// @vitest-environment happy-dom
// Round two hundred and ninety-five: Activity never loses an event it showed. Round two hundred and ninety-two found the gap: when
// a new event arrived after the person had scrolled and read older events, the page read the log's newest 60 again and the event
// pushed out of those 60 was gone from the list until the page was opened again (it was still in the log). Now each read is merged
// into what the page holds, by id, newest first, each once; more than 60 landing at once are read on until they meet what is held;
// an event the host changes in place shows its new words; the next older chunk is read from the oldest event held; and the filters
// and round two hundred and ninety-two's speed (a held event's cells are not drawn again) are as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, options, render, type VNode } from "preact";
import { act } from "preact/test-utils";
import type { ActivityEvent } from "@mini/types";
import { api } from "../../api/client";
import { ActivityPage } from "../activity";
import { eventSummaryShown, gapFilled, headGapFrom, isNewer, mergeEvents } from "../activity/logic";
import { invalidateLoadCache } from "../common/hooks";
import { activityTick } from "../../state";
import { resetLabsForTest } from "../../state/labs";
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

const NOW = Date.now();
/** Event `i`, ten minutes older than event `i - 1` (a negative `i` is newer than every event at the start), from three apps. */
const ev = (i: number, words = `Made note ${i}`): ActivityEvent => ({
  id: `ev_${String(100_000 - i)}`, at: NOW - i * 600_000,
  actor: i % 3 ? { kind: "agent", runId: `run_${i % 9}`, appId: "dev.mini.agent" } : { kind: "user" },
  kind: "action.invoke", appId: ["dev.mini.notes", "dev.mini.files", "dev.mini.browser"][((i % 3) + 3) % 3], action: "notes.create.v1",
  summary: words, result: "ok", detail: {},
}) as ActivityEvent;

type Read = { before?: number; beforeId?: string; limit?: number };
let pool: ActivityEvent[] = [];
let reads: Read[] = [];
let failBefore = false;
let root: HTMLElement;
let timeCells = 0;
const prior = options.diffed;
beforeEach(() => {
  resetLabsForTest(); invalidateLoadCache(); ScrollIO.all = []; reads = []; failBefore = false;
  vi.stubGlobal("IntersectionObserver", ScrollIO);
  // The host's keyset read (`before` and `beforeId`), newest first; each read gives new objects, as the host's JSON does.
  vi.spyOn(api, "activity").mockImplementation(async (f: Read = {}) => {
    reads.push(f);
    const b = f.before;
    if (b !== undefined && failBefore) throw new Error("The host did not answer");
    const from = b === undefined ? pool : pool.filter((e) => e.at < b || (e.at === b && e.id < (f.beforeId ?? "")));
    return structuredClone(from.slice(0, f.limit ?? 60));
  });
  vi.spyOn(api, "activityStats").mockResolvedValue({ days: [], totals: {} });
  vi.spyOn(api, "agents").mockResolvedValue([]);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
  root = document.createElement("div"); document.body.appendChild(root);
  timeCells = 0;
  options.diffed = (v: VNode) => { if (v.type === "span" && (v.props as Record<string, unknown>).class === "num muted") timeCells++; prior?.(v); };
});
afterEach(() => { options.diffed = prior; act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); resetLabsForTest(); invalidateLoadCache(); });

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
/** Wait, a task at a time and for at most `ms`, until `done` (the page waits about 400 ms for events landing together). */
const until = async (done: () => boolean, ms = 5000) => { const end = Date.now() + ms; while (!done() && Date.now() < end) await flush(); expect(done()).toBe(true); };
const rows = () => [...root.querySelectorAll<HTMLTableRowElement>("tbody tr")];
const lines = () => rows().map((r) => r.children[1]?.textContent ?? "");
const shown = (events: readonly ActivityEvent[]) => events.map((e) => eventSummaryShown(e));
/** Scroll to the end until `n` rows are drawn, the page reading the log 60 at a time. */
const scrollTo = async (n: number) => {
  for (let k = 0; k < 100 && rows().length < n; k++) { await act(async () => { ScrollIO.reach(); }); await flush(); }
  expect(rows()).toHaveLength(n);
};
const open = async (n: number) => {
  pool = Array.from({ length: n }, (_, i) => ev(i));
  act(() => { render(h(ActivityPage, { navigate() {}, openApp() {}, toast() {}, params: {} } as unknown as PageProps), root); });
  await until(() => rows().length === Math.min(n, 60));
};
/** New events land in the log and the host says so, once per event, as `activity.appended` does. */
const land = (...events: ActivityEvent[]) => { pool = [...events, ...pool]; act(() => { for (let k = 0; k < events.length; k++) activityTick.value++; }); };
const search = (text: string) => act(() => { const s = root.querySelector<HTMLInputElement>('input[placeholder="Search activity"]'); if (!s) return; s.value = text; s.dispatchEvent(new Event("input", { bubbles: true })); });

describe("what the page holds, merged with a read of the log", () => {
  const ids = (l: readonly ActivityEvent[]) => l.map((e) => e.id);
  it("merges by id, newest first, each once, and keeps every held event the read did not bring", () => {
    const held = [ev(0), ev(1), ev(2), ev(3)];
    const read = [ev(-2), ev(-1), ev(0), ev(1)];
    const out = mergeEvents(held, read);
    expect(ids(out)).toEqual(ids([ev(-2), ev(-1), ev(0), ev(1), ev(2), ev(3)]));
    // The read's objects take the held ones' place; the rest keep their very objects.
    expect(out[2]).toBe(read[2]);
    expect(out[4]).toBe(held[2]);
    expect(out[5]).toBe(held[3]);
  });
  it("comes back as it was when the read changes nothing, and takes a read in any order or twice over", () => {
    const held = [ev(0), ev(1)];
    expect(mergeEvents(held, [])).toBe(held);
    expect(mergeEvents(held, [held[1] as ActivityEvent, held[0] as ActivityEvent])).toBe(held);
    expect(ids(mergeEvents([], [ev(2), ev(0), ev(1), ev(0)]))).toEqual(ids([ev(0), ev(1), ev(2)]));
  });
  it("shows an event the host changed in place with its new words, in its place by time", () => {
    const held = [ev(0), ev(1), ev(2)];
    const changed = { ...ev(2, "Made note 2, then renamed"), at: NOW + 1 };
    const out = mergeEvents(held, [changed]);
    expect(out.map((e) => e.summary)).toEqual(["Made note 2, then renamed", "Made note 0", "Made note 1"]);
  });
  it("orders as the host does: newest first, then the highest id at the same time", () => {
    const a = { ...ev(0), id: "ev_b" }, b = { ...ev(0), id: "ev_a" };
    expect(isNewer(a, b)).toBe(true);
    expect(isNewer(b, a)).toBe(false);
    expect(isNewer(a, a)).toBe(false);
    expect(ids(mergeEvents([b], [a]))).toEqual(["ev_b", "ev_a"]);
  });
  it("finds a gap only when a full read is all newer than what is held, and says when a read from it meets what is held", () => {
    const held = [ev(0), ev(1)];
    const full = Array.from({ length: 60 }, (_, i) => ev(i - 100));
    expect(headGapFrom(held, full, 60)?.id).toBe(ev(-41).id);
    expect(headGapFrom(held, full.slice(1), 60)).toBeUndefined();
    expect(headGapFrom([], full, 60)).toBeUndefined();
    expect(headGapFrom(held, [...full.slice(1), ev(0)], 60)).toBeUndefined();
    const from = ev(-41);
    expect(gapFilled(held, from, Array.from({ length: 60 }, (_, i) => ev(i - 40)), 60)).toBe(true);
    expect(gapFilled(held, ev(-141), Array.from({ length: 60 }, (_, i) => ev(i - 140)), 60)).toBe(false);
    expect(gapFilled(held, from, [ev(-40)], 60)).toBe(true);
    expect(gapFilled(held, from, [], 60)).toBe(true);
  });
});

describe("Activity when new events arrive after older ones were read", () => {
  it("keeps the event pushed out of the newest 60, and draws only the cells of the rows the read brought", async () => {
    await open(300);
    await scrollTo(300);
    expect(lines()).toEqual(shown(pool));
    timeCells = 0;
    land(ev(-1));
    await until(() => lines()[0] === "Made note -1");
    // The newest 60 read again: the new event and the 59 below it. The 241 held below are not drawn again.
    expect(timeCells).toBe(60);
    await scrollTo(301);
    expect(lines()).toEqual(shown(pool));
    expect(lines()).toContain("Made note 59");
    expect(new Set(lines()).size).toBe(301);
  }, 30_000);

  it("takes several events landing together in one read, with nothing lost or twice", async () => {
    await open(200);
    await scrollTo(200);
    const n = reads.length;
    land(ev(-5), ev(-4), ev(-3), ev(-2), ev(-1));
    await until(() => lines()[0] === "Made note -5");
    expect(reads.length - n).toBe(1);
    await scrollTo(205);
    expect(lines()).toEqual(shown(pool));
  }, 30_000);

  it("reads on when more than 60 land while the person is scrolled down, until the reads meet what is held", async () => {
    await open(200);
    await scrollTo(200);
    const n = reads.length;
    land(...Array.from({ length: 150 }, (_, i) => ev(i - 150)));
    await until(() => lines()[0] === "Made note -150");
    await scrollTo(350);
    expect(lines()).toEqual(shown(pool));
    // The newest 60, then on from the oldest of them, and no further than the first event held.
    const after = reads.slice(n);
    expect(after[0]?.before).toBeUndefined();
    expect(after[1]).toMatchObject({ before: ev(-91).at, beforeId: ev(-91).id });
    expect(after[2]).toMatchObject({ before: ev(-31).at, beforeId: ev(-31).id });
    expect(after).toHaveLength(3);
  }, 30_000);

  it("fills a gap the host could not answer for with the next read", async () => {
    await open(120);
    await scrollTo(120);
    failBefore = true;
    land(...Array.from({ length: 80 }, (_, i) => ev(i - 80)));
    await until(() => lines()[0] === "Made note -80");
    // The 20 between the newest 60 and what is held are not there yet; nothing held is lost.
    await scrollTo(180);
    expect(lines()).toEqual(shown([...pool.slice(0, 60), ...pool.slice(80)]));
    failBefore = false;
    land(ev(-81));
    await until(() => lines().includes("Made note -20"));
    await scrollTo(201);
    expect(lines()).toEqual(shown(pool));
  }, 30_000);

  it("shows an event the host changed in place with its new words, once", async () => {
    await open(120);
    await scrollTo(120);
    pool = pool.map((e, i) => (i === 3 ? { ...e, summary: "Made note 3, then renamed" } : e));
    land(ev(-1));
    await until(() => lines()[0] === "Made note -1");
    await scrollTo(121);
    expect(lines()).toEqual(shown(pool));
    expect(lines().filter((l) => /^Made note 3(,|$)/.test(l))).toEqual(["Made note 3, then renamed"]);
  }, 30_000);

  it("reads the next older chunk from the oldest event held", async () => {
    await open(400);
    await scrollTo(120);
    land(ev(-1));
    await until(() => lines()[0] === "Made note -1");
    for (let k = 0; k < 100 && rows().length < 241; k++) { await act(async () => { ScrollIO.reach(); }); await flush(); }
    expect(rows().length).toBeGreaterThanOrEqual(241);
    // Each older chunk is read from the oldest event held (59, 119, 179, ...), never from the head's own length, which moved.
    const older = reads.filter((r) => r.before !== undefined);
    expect(older.length).toBeGreaterThanOrEqual(3);
    older.forEach((r, k) => { expect(r).toMatchObject({ before: ev(60 * k + 59).at, beforeId: ev(60 * k + 59).id }); });
    expect(lines()).toEqual(shown(pool.slice(0, rows().length)));
  }, 30_000);

  it("keeps the pushed-out event under a search, which stays as it was typed", async () => {
    await open(300);
    await scrollTo(300);
    search("made note 5");
    // Note 5, 50 to 59 and 500-odd do not exist: 11 events, 59 among them.
    expect(lines()).toEqual(shown(pool.filter((e) => /^Made note 5\d?$/.test(e.summary))));
    land(ev(-5, "Made note 5, again"), ev(-1));
    await until(() => lines()[0] === "Made note 5, again");
    expect(lines()).toEqual(shown(pool.filter((e) => /^Made note 5/.test(e.summary))));
    expect(lines()).toContain("Made note 59");
    search("");
    await scrollTo(302);
    expect(lines()).toEqual(shown(pool));
  }, 30_000);
});
