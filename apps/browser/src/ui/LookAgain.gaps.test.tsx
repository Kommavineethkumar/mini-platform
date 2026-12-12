// @vitest-environment happy-dom
// Look again (Labs), a step for removed paragraphs (browse.html#look-again, "the baseline moves forward only once you have seen every
// change (stepping to it …)"): a removed paragraph that replaced nothing is a stop among the marks. Stepping to it scrolls the page to
// where it stood and says, in Mini only, what was removed there, so stepping alone can settle a page.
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
const B = await import("../lookAgainBefore");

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
let runs: { tabId: string; passages: string[] | null; index: number; quiet: boolean; place: { t: string; e: boolean } | null; script: string }[] = [];
const pageHtml: Record<string, string> = {};
/** The page no longer has any of the passages to mark (they changed again since the reading). */
let findNone = false;

/** What the Browser hands Look again to run a script in a tab's page. */
type Evaluator = Parameters<typeof L.noteLoaded>[1];
/** A tab's page: gives up its HTML to the reader, and answers the marks script as a page would (every passage found). */
const pageOf = (tabId: string): Evaluator => (async (script: string): Promise<unknown> => {
  if (!script.includes("mini-look-again")) return { url: tabs.value.tabs.find((t) => t.id === tabId)?.url, html: pageHtml[tabId] };
  const m = /var P=(.*?),I=(\d+);\nvar Q=(\d);\nvar G=(.*?);\n/.exec(script);
  if (!m) throw new Error("not a marks script");
  const passages = JSON.parse(m[1]) as string[] | null;
  const index = Number(m[2]);
  runs.push({ tabId, passages, index, quiet: m[3] === "1", place: JSON.parse(m[4]) as { t: string; e: boolean } | null, script });
  if (!passages) return { ok: true, found: [], count: 0, index: 0, how: "none" };
  if (findNone) return { ok: true, found: passages.map(() => false), count: 0, index: 0, how: "highlight" };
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

const showMarks = async () => { await click(must(button("Show changes in the page"))); };
const strip = () => root.querySelector<HTMLElement>(".la-before-band");
const live = () => steps()?.querySelector("[aria-live]")?.textContent ?? "";
const count = () => steps()?.querySelector(".la-steps-n")?.textContent ?? "";
const next = async () => { await click(must(button("Next change", must(steps())))); };
/** Seen on Tuesday, then two days later with Bravo gone (nothing in its place) and Delta new further down. */
const removed = async () => {
  await visit("t1", P("Alpha"), P("Bravo"), P("Charlie"));
  t += DAY * 2;
  await visit("t1", P("Alpha"), P("Charlie"), P("Delta"));
};

beforeEach(async () => {
  root = document.createElement("div"); document.body.appendChild(root);
  t = new Date(2026, 11, 8, 10, 0).getTime(); // a Tuesday
  L.resetSnapshotsForTests(memKv(), () => t);
  M.resetKeptMarksForTests();
  B.resetBeforeForTests();
  settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
  tabs.value = { tabs: [tab1, tab2], groups: [], activeId: "t1", rev: 1 };
  runs = [];
  findNone = false;
  stopKept = M.startKeptMarks();
  await act(async () => { render(h(View, {}), root); });
});
afterEach(() => { stopKept(); render(null, root); root.remove(); });

describe("A step for removed paragraphs", () => {
  it("counts a removed paragraph among the stops and settles the page by stepping alone", async () => {
    await removed();
    const note = L.changeNotes.value.t1;
    expect(note.entries.map((e) => e.kind)).toEqual(["removed", "added"]);
    expect(note.gaps).toEqual([{ entry: 0, near: { text: P("Alpha").trim(), end: true } }]);
    await showMarks();
    // Delta is marked and current; Bravo stands before it in reading order.
    expect(count()).toBe("2 of 2");
    expect(live()).toContain("Change 2 of 2, added: Delta");
    expect(L.changeNotes.value.t1.seen).toBe(false);
    expect(strip()).toBeNull();

    await next();
    expect(count()).toBe("1 of 2");
    expect(live()).toContain("Change 1 of 2, removed: Bravo");
    expect(live()).toContain("It came after “Alpha");
    // Shown in Mini, with "Show what it said before" off, and with no button to hide it.
    expect(must(strip()).textContent).toContain("Removed here:");
    expect(must(strip()).textContent).toContain("Bravo lorem ipsum");
    expect(button("Hide what it said before", must(strip()))).toBeUndefined();
    // Every change has been seen now: the baseline moved.
    expect(L.changeNotes.value.t1.seen).toBe(true);

    const last = runs[runs.length - 1];
    expect(last.quiet).toBe(true);
    expect(last.place).toEqual({ t: P("Alpha").trim(), e: true });
    expect(last.passages).toEqual([P("Delta").trim()]);
    for (const r of runs) expect(r.script).not.toContain("Bravo");

    // On to Delta again: the strip goes.
    await next();
    expect(count()).toBe("2 of 2");
    expect(strip()).toBeNull();
  });

  it("marks the removed row current in the open panel and says what was removed under the controls", async () => {
    await removed();
    await showMarks();
    await next();
    await click(must(root.querySelector<HTMLButtonElement>("button.la-chip")));
    const panel = must(root.querySelector<HTMLElement>(".la-panel"));
    expect(strip()).toBeNull();
    expect(panel.querySelector(".la-before-gap")?.textContent).toContain("Removed here:");
    expect(panel.querySelector("li.la-cur")?.classList.contains("la-removed")).toBe(true);
  });

  it("goes from quietly kept marks to the removed paragraph when it is the change not seen yet", async () => {
    await removed();
    await showMarks();
    expect(L.changeNotes.value.t1.unseen).toBe(1);
    await act(async () => { L.pageMarks.value = { ...must(L.pageMarks.value), quiet: true }; });
    expect(count()).toBe("1 marked, 1 removed");
    await next();
    expect(count()).toBe("1 of 2");
    expect(L.changeNotes.value.t1.seen).toBe(true);
  });

  it("is not a stop when a new paragraph took its place (that is what it said before)", async () => {
    await visit("t1", P("Alpha"), P("Bravo"));
    t += DAY;
    await visit("t1", P("Alpha"), P("Charlie"));
    expect(L.changeNotes.value.t1.gaps).toBeUndefined();
    await showMarks();
    expect(count()).toBe("1 of 1");
  });

  it("shows nothing with the switch off", async () => {
    await removed();
    await showMarks();
    await next();
    await act(async () => { settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: false }; });
    await settle();
    expect(strip()).toBeNull();
    expect(root.querySelector(".la-before-gap")).toBeNull();
  });

  it("offers Show in page on a page whose only changes are removals, and settles it by stepping", async () => {
    await visit("t1", P("Alpha"), P("Bravo"), P("Charlie"), P("Echo"));
    t += DAY * 2;
    await visit("t1", P("Alpha"), P("Charlie"));
    const note = L.changeNotes.value.t1;
    expect(note.entries.map((e) => e.kind)).toEqual(["removed", "removed"]);
    expect(note.gaps?.length).toBe(2);
    expect(button("Show changes in the page")).toBeUndefined();
    await click(must(button("Show where text was removed")));
    // The first removed paragraph is the current stop: the page scrolled to where it stood, nothing marked.
    expect(count()).toBe("1 of 2");
    expect(live()).toContain("Change 1 of 2, removed: Bravo");
    expect(live()).toContain("It came after “Alpha");
    expect(must(strip()).textContent).toContain("Bravo lorem ipsum");
    const first = runs[runs.length - 1];
    expect(first).toMatchObject({ passages: [], quiet: true, place: { t: P("Alpha").trim(), e: true } });
    expect(L.changeNotes.value.t1.seen).toBe(false);
    expect(root.querySelector(".la-steps-miss")).toBeNull();

    await next();
    expect(count()).toBe("2 of 2");
    expect(live()).toContain("removed: Echo");
    expect(live()).toContain("It came after “Charlie");
    expect(L.changeNotes.value.t1.seen).toBe(true);
    for (const r of runs) { expect(r.script).not.toContain("Bravo"); expect(r.script).not.toContain("Echo"); }
  });

  it("offers Show in page in the panel for removals only", async () => {
    await visit("t1", P("Alpha"), P("Bravo"), P("Charlie"), P("Echo"));
    t += DAY * 2;
    await visit("t1", P("Alpha"), P("Charlie"));
    await click(must(root.querySelector<HTMLButtonElement>("button.la-chip")));
    const show = must(root.querySelector<HTMLButtonElement>(".la-panel button.la-show"));
    expect(show.title).toContain("what was removed");
    await click(show);
    expect(root.querySelector(".la-panel .la-before-gap")?.textContent).toContain("Removed here:");
    expect(root.querySelector(".la-panel li.la-cur")?.classList.contains("la-removed")).toBe(true);
  });
});

describe("Removal stops kept until every one is seen", () => {
  const ONLY = [P("Alpha"), P("Charlie")];
  /** A page whose only changes are two removed paragraphs; the person steps to the first (Bravo) and leaves. */
  const leftOneUnseen = async () => {
    await visit("t1", P("Alpha"), P("Bravo"), P("Charlie"), P("Echo"));
    t += DAY * 2;
    await visit("t1", ...ONLY);
    await click(must(button("Show where text was removed")));
    expect(count()).toBe("1 of 2");
    expect(L.changeNotes.value.t1.unseen).toBe(1);
  };

  it("come back as controls only on the next look, with the page asked nothing, and Next settles the page", async () => {
    await leftOneUnseen();
    // A reload: the page is read again and still has the removal not seen.
    t += 60_000; runs = [];
    await visit("t1", ...ONLY);
    expect(M.marksKeptFor(URL_)).toBe(true);
    // Nothing to draw, so no marks script ran in the page at all.
    expect(runs).toEqual([]);
    expect(L.pageMarks.value).toMatchObject({ tabId: "t1", quiet: true, passages: [] });
    expect(L.pageMarks.value?.gap).toBeUndefined();
    expect(count()).toBe("1 not seen");
    expect(live()).toBe("1 removed paragraph hasn’t been seen yet. Next change shows where it was.");
    // Quiet: no strip, nothing more counted as seen.
    expect(strip()).toBeNull();
    expect(L.changeNotes.value.t1.unseen).toBe(1);

    // Next goes to Echo, the removal not seen yet, scrolls to where it stood, and settles the page.
    await next();
    expect(count()).toBe("2 of 2");
    expect(live()).toContain("removed: Echo");
    expect(runs.at(-1)).toMatchObject({ passages: [], place: { t: P("Charlie").trim(), e: true } });
    for (const r of runs) { expect(r.script).not.toContain("Bravo"); expect(r.script).not.toContain("Echo"); }
    expect(L.changeNotes.value.t1.seen).toBe(true);
    expect(M.marksKeptFor(URL_)).toBe(false);

    // Settled: the next look brings nothing back.
    t += 60_000;
    await visit("t1", ...ONLY);
    expect(L.pageMarks.value).toBeNull();
  });

  it("come back after a restart from the flag on the saved copy", async () => {
    await leftOneUnseen();
    await act(async () => { tabs.value = { ...tabs.value, activeId: "t2", rev: 2 }; });
    await act(async () => { L.dropMarks("t1", true, true); });
    expect(M.keptMarks.value.size).toBe(1);
    await settle();
    // Mini restarts: what this view held in memory is gone; the device still has the flag with the page's reading.
    M.resetKeptMarksForTests();
    await act(async () => { tabs.value = { ...tabs.value, activeId: "t1", rev: 3 }; });
    t += 60_000; runs = [];
    await visit("t1", ...ONLY);
    expect(L.changeNotes.value.t1.marksKept).toBe(true);
    expect(runs).toEqual([]);
    expect(count()).toBe("1 not seen");
  });

  it("go on Clear marks and are not brought back", async () => {
    await leftOneUnseen();
    t += 60_000;
    await visit("t1", ...ONLY);
    expect(count()).toBe("1 not seen");
    await click(must(button("Clear marks", must(steps()))));
    expect(L.pageMarks.value).toBeNull();
    expect(M.marksKeptFor(URL_)).toBe(false);
    t += 60_000;
    await visit("t1", ...ONLY);
    expect(L.pageMarks.value).toBeNull();
  });

  it("are not kept when every removal was seen, or with the switch off", async () => {
    await leftOneUnseen();
    await next();
    expect(L.changeNotes.value.t1.seen).toBe(true);
    t += 60_000;
    await visit("t1", ...ONLY);
    expect(L.pageMarks.value).toBeNull();

    await act(async () => { settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: false }; });
    await settle();
    expect(M.keptMarks.value.size).toBe(0);
    expect(steps()).toBeNull();
  });
});

describe("A mixed page's kept marks count its unseen removed paragraphs", () => {
  /** Bravo removed (nothing in its place) and Delta added; the person sees Delta in the page, not Bravo, and the page loads again. */
  const leftRemovalUnseen = async () => {
    await removed();
    await showMarks();
    expect(count()).toBe("2 of 2");
    expect(L.changeNotes.value.t1.unseen).toBe(1);
    t += 60_000; runs = [];
    await visit("t1", P("Alpha"), P("Charlie"), P("Delta"));
  };

  it("says how many removed paragraphs are not seen beside the marks, and Next goes to the first one", async () => {
    await leftRemovalUnseen();
    expect(M.marksKeptFor(URL_)).toBe(true);
    expect(L.pageMarks.value).toMatchObject({ tabId: "t1", quiet: true });
    expect(count()).toBe("1 marked, 1 removed");
    expect(live()).toBe("1 change is still marked in the page, and 1 removed paragraph hasn’t been seen yet. Next change goes to the first one you haven’t seen.");
    expect(steps()?.querySelector(".la-steps-n")?.getAttribute("title")).toBe(live());
    // Quiet: nothing more counted as seen, and the removed text never went to the page.
    expect(L.changeNotes.value.t1.unseen).toBe(1);
    for (const r of runs) expect(r.script).not.toContain("Bravo");

    await next();
    expect(count()).toBe("1 of 2");
    expect(live()).toContain("removed: Bravo");
    expect(L.changeNotes.value.t1.seen).toBe(true);
    expect(M.marksKeptFor(URL_)).toBe(false);
  });

  it("keeps the unseen removals as controls only when the marked passages are no longer on the page", async () => {
    await removed();
    await showMarks();
    expect(L.changeNotes.value.t1.unseen).toBe(1);
    findNone = true;
    t += 60_000; runs = [];
    await visit("t1", P("Alpha"), P("Charlie"), P("Delta"));
    expect(L.pageMarks.value).toMatchObject({ tabId: "t1", quiet: true, passages: [] });
    expect(count()).toBe("1 not seen");
    expect(live()).toBe("1 removed paragraph hasn’t been seen yet. Next change shows where it was.");
    expect(M.marksKeptFor(URL_)).toBe(true);

    await next();
    expect(live()).toContain("removed: Bravo");
    expect(L.changeNotes.value.t1.seen).toBe(true);
    expect(M.marksKeptFor(URL_)).toBe(false);
  });

  it("still ends quietly when the only unseen changes are marks that cannot be found", async () => {
    await visit("t1", P("Alpha"), P("Charlie"));
    t += DAY * 2;
    await visit("t1", P("Alpha"), P("Charlie"), P("Delta"), P("Echo"));
    await showMarks();
    expect(L.changeNotes.value.t1.unseen).toBe(1);
    findNone = true;
    t += 60_000;
    await visit("t1", P("Alpha"), P("Charlie"), P("Delta"), P("Echo"));
    expect(L.pageMarks.value).toBeNull();
    expect(M.marksKeptFor(URL_)).toBe(false);
  });
});
