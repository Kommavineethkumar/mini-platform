// @vitest-environment happy-dom
// Look again (Labs), marks kept until every change is seen (browse.html#look-again: "until then the marks stay"): marks the person
// put up and left with changes unseen are drawn again, quietly (none current, no scroll, nothing counted as seen), on the next
// look at that page in the tab in front; Next then starts at the first change not seen yet. Never for marks the person cleared,
// pages where they never put marks up, once every change is seen, after forgetting, or with the switch off.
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

beforeEach(async () => {
  root = document.createElement("div"); document.body.appendChild(root);
  t = new Date(2026, 11, 8, 10, 0).getTime(); // a Tuesday
  L.resetSnapshotsForTests(memKv(), () => t);
  M.resetKeptMarksForTests();
  settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
  tabs.value = { tabs: [tab1, tab2], groups: [], activeId: "t1", rev: 1 };
  runs = [];
  stopKept = M.startKeptMarks();
  await act(async () => { render(h(View, {}), root); });
});
afterEach(() => { stopKept(); render(null, root); root.remove(); });

describe("marks left up with changes unseen", () => {
  it("are drawn again quietly on the next look, and Next starts at the first change not seen yet", async () => {
    await changed();
    await showMarks();
    expect(runs).toEqual([{ tabId: "t1", passages: [P("Charlie"), P("Delta"), P("Echo")].map((s) => s.trim()), index: 0, quiet: false }]);
    const seenBefore = must(L.changeNotes.value.t1.seenIds).length;
    expect(seenBefore).toBe(1);

    // A reload: the old document and its marks go; the page is read again and still has unseen changes.
    t += 60_000;
    runs = [];
    await visit("t1", ...AFTER);
    expect(M.marksKeptFor(URL_)).toBe(true);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ tabId: "t1", quiet: true });
    expect(runs[0].passages).toHaveLength(3);
    // Quiet: none current, and nothing more counts as seen.
    expect(L.pageMarks.value).toMatchObject({ tabId: "t1", quiet: true });
    expect(L.changeNotes.value.t1.seenIds).toHaveLength(seenBefore);
    expect(steps()?.textContent).toContain("3 marked");
    expect(steps()?.querySelector("[aria-live]")?.textContent).toBe("3 changes are still marked in the page because you haven’t seen them all yet.");

    // Next goes to Delta, the first not seen (Charlie was seen on the last visit), and counts it as seen.
    await click(must(button("Next change", must(steps()))));
    expect(runs.at(-1)).toMatchObject({ index: 1, quiet: false });
    expect(steps()?.textContent).toContain("2 of 3");
    expect(L.changeNotes.value.t1.seenIds).toHaveLength(2);
  });

  it("stay until every change is seen, then are not drawn again", async () => {
    await changed();
    await showMarks();
    await click(must(button("Next change", must(steps()))));
    await click(must(button("Next change", must(steps()))));
    // Bravo was removed and Look again cannot mark it, so one change is still unseen: the marks come back.
    t += 60_000; runs = [];
    await visit("t1", ...AFTER);
    expect(runs.map((r) => r.quiet)).toEqual([true]);
    // Seeing the rest (the panel shows the removed paragraph) settles it.
    await click(must(root.querySelector<HTMLButtonElement>("button.la-chip")));
    expect(L.changeNotes.value.t1.seen).toBe(true);
    expect(M.marksKeptFor(URL_)).toBe(false);
    t += 60_000; runs = [];
    await visit("t1", ...AFTER);
    expect(runs).toEqual([]);
    expect(L.pageMarks.value).toBeNull();
  });

  it("move with the tab in front: marks shown in another tab, then back", async () => {
    await changed();
    await showMarks();
    // Another tab with changes of its own; the person marks them there.
    tabs.value = { ...tabs.value, activeId: "t2", rev: 2 };
    await visit("t2", P("One"), P("Two"));
    t += DAY;
    await visit("t2", P("One"), P("Three"), P("Four"));
    await showMarks();
    expect(L.pageMarks.value?.tabId).toBe("t2");
    // The first tab's page had its marks taken off; going back draws them again.
    expect(runs.some((r) => r.tabId === "t1" && r.passages === null)).toBe(true);
    runs = [];
    tabs.value = { ...tabs.value, activeId: "t1", rev: 3 };
    await settle();
    expect(runs.filter((r) => r.tabId === "t1").map((r) => r.quiet)).toEqual([true]);
    expect(L.pageMarks.value).toMatchObject({ tabId: "t1", quiet: true });
  });
});

describe("are never drawn again", () => {
  it("when the person cleared them", async () => {
    await changed();
    await showMarks();
    await click(must(button("Clear marks", must(steps()))));
    t += 60_000; runs = [];
    await visit("t1", ...AFTER);
    expect(root.querySelector("button.la-chip")).not.toBeNull();
    expect(runs).toEqual([]);
  });

  it("on a page where the person never put marks up", async () => {
    await changed();
    t += 60_000; runs = [];
    await visit("t1", ...AFTER);
    expect(root.querySelector("button.la-chip")).not.toBeNull();
    expect(runs).toEqual([]);
    expect(L.pageMarks.value).toBeNull();
  });

  it("after the page is forgotten", async () => {
    await changed();
    await showMarks();
    t += 60_000;
    await visit("t1", ...AFTER);
    expect(M.marksKeptFor(URL_)).toBe(true);
    await act(async () => { await L.snapshots().forgetPage(URL_); });
    expect(M.marksKeptFor(URL_)).toBe(false);
  });

  it("with the switch off", async () => {
    await changed();
    await showMarks();
    t += 60_000;
    await visit("t1", ...AFTER);
    expect(M.marksKeptFor(URL_)).toBe(true);
    await act(async () => { settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: false }; });
    await settle();
    expect(M.keptMarks.value.size).toBe(0);
  });

  it("when drawing them again finds nothing: quietly, with no problem line", async () => {
    await changed();
    await showMarks();
    t += 60_000; runs = [];
    // The page will not run scripts any more.
    pageHtml.t1 = html(...AFTER);
    const broken = pageOf("t1");
    L.noteLoaded("t1", async (s: string) => (s.includes("mini-look-again") ? Promise.reject(new Error("no")) : broken(s)), 0);
    await new Promise((r) => setTimeout(r, 5));
    await settle();
    expect(L.pageMarks.value).toBeNull();
    expect(root.querySelector(".la-steps-problem")).toBeNull();
    expect(M.marksKeptFor(URL_)).toBe(false);
  });
});
