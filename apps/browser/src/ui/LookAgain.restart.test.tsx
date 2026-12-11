// @vitest-environment happy-dom
// Look again (Labs), marks kept across a restart (browse.html#look-again: "leaving a page with unseen changes keeps the old baseline
// and the marks"): marks the person put up and left with changes unseen are written beside the page's kept reading, so after Mini
// restarts (a new Browser view over the same storage) the next look at that page draws them again quietly, and Next starts at the
// first change not seen yet. Never after Clear marks, every change seen, forgetting, or with the switch off, and never on a page
// where the person did not put marks up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings, type Tab, type TabsState } from "../core/types";
import type { SnapshotKv } from "../core/lookAgain";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const tabs = signal<TabsState>({ tabs: [], groups: [], activeId: null, rev: 0 });
const ready = signal(true);
vi.mock("../state", () => ({ settings, tabs, ready }));
vi.mock("../mini", () => ({ mini: { kv: {} } }));

const { LookAgainChip, LookAgainPanel } = await import("./LookAgain");
const L = await import("../lookAgain");
const M = await import("../lookAgainMarks");

function memKv() {
  const m = new Map<string, unknown>();
  const kv: SnapshotKv = {
    async get<T>(k: string) { return (m.has(k) ? JSON.parse(JSON.stringify(m.get(k))) : undefined) as T | undefined; },
    async set(k, v) { m.set(k, JSON.parse(JSON.stringify(v))); },
    async delete(k) { m.delete(k); },
    async list(prefix = "") { return [...m.keys()].filter((k) => k.startsWith(prefix)); },
  };
  return kv;
}

const URL_ = "https://news.example/story";
const OTHER = "https://news.example/other";
const tab1: Tab = { id: "t1", url: URL_, title: "Story", private: false, agent: false } as Tab;
const tab2: Tab = { id: "t2", url: OTHER, title: "Other", private: false, agent: false } as Tab;
const filler = "lorem ipsum dolor sit amet ".repeat(4);
const P = (name: string) => `${name} ${filler}`;
const html = (...ps: string[]) => `<!doctype html><html><head><title>Story</title></head><body><article>${ps.map((p) => `<p>${p}</p>`).join("")}</article></body></html>`;
const DAY = 86_400_000;

/** Every marks script a page was asked to run: which tab, the passages (null = clear), the index and whether it was quiet. */
let runs: { tabId: string; passages: string[] | null; index: number; quiet: boolean }[] = [];
const pageHtml: Record<string, string> = {};

/** What the Browser hands Look again to run a script in a tab's page. */
type Evaluator = Parameters<typeof L.noteLoaded>[1];
/** A tab's page: gives up its HTML to the reader, and answers the marks script as a page would (every passage found). */
const pageOf = (tabId: string): Evaluator => (async (script: string): Promise<unknown> => {
  if (!script.includes("mini-look-again")) return { url: tabs.value.tabs.find((t) => t.id === tabId)?.url, html: pageHtml[tabId] };
  const m = /var P=(.*?),I=(\d+);\nvar Q=(\d);/.exec(script);
  if (!m) throw new Error("not a marks script");
  const passages = JSON.parse(m[1]) as string[] | null;
  const index = Number(m[2]);
  runs.push({ tabId, passages, index, quiet: m[3] === "1" });
  if (!passages) return { ok: true, found: [], count: 0, index: 0, how: "none" };
  return { ok: true, found: passages.map(() => true), count: passages.length, index: index < passages.length ? index : 0, how: "highlight" };
}) as Evaluator;

let root: HTMLElement;
let t = 0;
let stopKept: () => void = () => {};
let kv: SnapshotKv;
const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const visit = async (tabId: string, ...ps: string[]) => {
  pageHtml[tabId] = html(...ps);
  L.noteLoaded(tabId, pageOf(tabId), 0);
  await new Promise((r) => setTimeout(r, 5));
  await settle();
};
const front = () => tabs.value.tabs.find((x) => x.id === tabs.value.activeId);
const View = () => h("div", {}, h(LookAgainChip, { tab: front(), now: () => t }), h(LookAgainPanel, { tab: front(), now: () => t }));
const steps = () => root.querySelector<HTMLElement>(".la-steps[role=group]");
const button = (name: string, within: ParentNode = root) =>
  [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const click = async (el: HTMLElement) => { await act(async () => { el.click(); }); await settle(); };
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}

const BEFORE = [P("Alpha"), P("Bravo")];
const AFTER = [P("Alpha"), P("Charlie"), P("Delta"), P("Echo")];
/** A page seen on Tuesday, then two days later with Bravo gone and three paragraphs added. */
const changed = async () => {
  await visit("t1", ...BEFORE);
  t += DAY * 2;
  await visit("t1", ...AFTER);
};
/** Show the marks from the chip's pin: the first is current and counts as seen. */
const showMarks = async () => { await click(must(button("Show changes in the page"))); };

/** Mini restarts: everything in memory goes, the storage stays. */
const restart = async () => {
  stopKept();
  L.resetSnapshotsForTests(kv, () => t);
  M.resetKeptMarksForTests();
  runs = [];
  stopKept = M.startKeptMarks();
  await settle();
};
/** What the device holds for the page. */
const stored = () => L.snapshots().read(URL_);

beforeEach(async () => {
  root = document.createElement("div"); document.body.appendChild(root);
  t = new Date(2026, 11, 8, 10, 0).getTime(); // a Tuesday
  kv = memKv();
  L.resetSnapshotsForTests(kv, () => t);
  M.resetKeptMarksForTests();
  settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
  tabs.value = { tabs: [tab1, tab2], groups: [], activeId: "t1", rev: 1 };
  runs = [];
  stopKept = M.startKeptMarks();
  await act(async () => { render(h(View, {}), root); });
});
afterEach(() => { stopKept(); render(null, root); root.remove(); });

/** Marks put up, then the page left (another address in the same tab) with changes unseen. */
const markAndLeave = async () => {
  await changed();
  await showMarks();
  tabs.value = { ...tabs.value, tabs: [{ ...tab1, url: OTHER }, tab2], rev: tabs.value.rev + 1 };
  await visit("t1", P("Elsewhere"), P("Entirely"));
};
/** Back to the page in the front tab. */
const back = async () => {
  tabs.value = { ...tabs.value, tabs: [tab1, tab2], activeId: "t1", rev: tabs.value.rev + 1 };
  t += 60_000;
  await visit("t1", ...AFTER);
};

describe("marks left up with changes unseen, after a restart", () => {
  it("are kept with the page's reading on the device", async () => {
    await markAndLeave();
    expect((await stored())?.marksKept).toBe(true);
  });

  it("are drawn again quietly on the next look, and Next starts at the first change not seen yet", async () => {
    await markAndLeave();
    await restart();
    expect(M.keptMarks.value.size).toBe(0);
    await back();
    expect(L.changeNotes.value.t1.marksKept).toBe(true);
    expect(M.marksKeptFor(URL_)).toBe(true);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ tabId: "t1", quiet: true });
    expect(runs[0].passages).toHaveLength(3);
    expect(L.pageMarks.value).toMatchObject({ tabId: "t1", quiet: true });
    // Nothing more counts as seen until the person steps: Charlie was seen before the restart.
    expect(L.changeNotes.value.t1.seenIds).toHaveLength(1);
    expect(steps()?.textContent).toContain("3 marked");
    await click(must(button("Next change", must(steps()))));
    expect(runs.at(-1)).toMatchObject({ index: 1, quiet: false });
    expect(L.changeNotes.value.t1.seenIds).toHaveLength(2);
  });

  it("only in the tab in front", async () => {
    await markAndLeave();
    await restart();
    tabs.value = { ...tabs.value, tabs: [tab1, tab2], activeId: "t2", rev: tabs.value.rev + 1 };
    t += 60_000;
    await visit("t1", ...AFTER);
    expect(runs).toEqual([]);
    tabs.value = { ...tabs.value, activeId: "t1", rev: tabs.value.rev + 1 };
    await settle();
    expect(runs.map((r) => r.quiet)).toEqual([true]);
  });

  it("stay through more than one restart until every change is seen", async () => {
    await markAndLeave();
    await restart();
    await back();
    await restart();
    await back();
    expect(runs.map((r) => r.quiet)).toEqual([true]);
    // Seeing the rest in the panel settles the page, and the device forgets the marks with the old baseline.
    await click(must(root.querySelector<HTMLButtonElement>("button.la-chip")));
    expect(L.changeNotes.value.t1.seen).toBe(true);
    await settle();
    expect((await stored())?.marksKept).toBeUndefined();
    await restart();
    await back();
    expect(runs).toEqual([]);
    expect(L.pageMarks.value).toBeNull();
  });
});

describe("after a restart, are never drawn again", () => {
  it("once the person cleared them, also when cleared after the restart", async () => {
    await markAndLeave();
    await restart();
    await back();
    expect(runs.map((r) => r.quiet)).toEqual([true]);
    await click(must(button("Clear marks", must(steps()))));
    expect(M.marksKeptFor(URL_)).toBe(false);
    expect(L.changeNotes.value.t1.marksKept).toBeUndefined();
    await settle();
    expect((await stored())?.marksKept).toBeUndefined();
    // Not in this session (the note's flag went) and not after the next restart.
    runs = [];
    t += 60_000;
    await visit("t1", ...AFTER);
    expect(runs).toEqual([]);
    await restart();
    await back();
    expect(runs).toEqual([]);
    expect(root.querySelector("button.la-chip")).not.toBeNull();
  });

  it("once cleared before leaving", async () => {
    await changed();
    await showMarks();
    await click(must(button("Clear marks", must(steps()))));
    tabs.value = { ...tabs.value, tabs: [{ ...tab1, url: OTHER }, tab2], rev: tabs.value.rev + 1 };
    await visit("t1", P("Elsewhere"), P("Entirely"));
    expect((await stored())?.marksKept).toBeUndefined();
    await restart();
    await back();
    expect(runs).toEqual([]);
  });

  it("on a page where the person never put marks up", async () => {
    await changed();
    tabs.value = { ...tabs.value, tabs: [{ ...tab1, url: OTHER }, tab2], rev: tabs.value.rev + 1 };
    await visit("t1", P("Elsewhere"), P("Entirely"));
    await restart();
    await back();
    expect(root.querySelector("button.la-chip")).not.toBeNull();
    expect(runs).toEqual([]);
  });

  it("after the page is forgotten", async () => {
    await markAndLeave();
    await act(async () => { await L.snapshots().forgetPage(URL_); });
    await restart();
    await back();
    expect(runs).toEqual([]);
    expect(L.changeNotes.value.t1).toBeUndefined();
  });

  it("after the switch went off", async () => {
    await markAndLeave();
    // The Browser's own start-up effect forgets everything kept when the switch goes off.
    const stopLook = L.startLookAgain();
    await act(async () => { settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: false }; });
    await settle();
    stopLook();
    await act(async () => { settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true }; });
    expect(await stored()).toBeUndefined();
    await restart();
    await back();
    expect(runs).toEqual([]);
    expect((await stored())?.marksKept).toBeUndefined();
  });
});
