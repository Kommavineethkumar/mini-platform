// @vitest-environment happy-dom
// Consolidated Browser Look Again UI suite (before, gaps, kept, marks, restart) using lookAgainHarness.
import type { SnapshotKv } from "../core/lookAgain";
import { MARK_NAME } from "../core/lookAgainMarks";
import { DEFAULT_SETTINGS, type Settings, type Tab, type TabsState } from "../core/types";
import { signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLookAgainEnv, memKv, settle, must, DAY, lookParagraph as P, lookHtml as html, LOOK_FILLER as filler } from "./lookAgainHarness";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const tabs = signal<TabsState>({ tabs: [], groups: [], activeId: null, rev: 0 });
const ready = signal(true);
const mini = { kv: {}, context: { workspace: "first" } };
vi.mock("../state", () => ({ settings, tabs, ready }));
vi.mock("../mini", () => ({ mini }));

const { LookAgainChip, LookAgainPanel } = await import("./LookAgain");
const L = await import("../lookAgain");
const M = await import("../lookAgainMarks");
const B = await import("../lookAgainBefore");

const env = useLookAgainEnv();
beforeEach(() => { mini.context.workspace = "first"; });
describe("LookAgain · before", () => {
  const URL_ = "https://news.example/story";
  const OTHER = "https://news.example/other";
  const tab1: Tab = { id: "t1", url: URL_, title: "Story", private: false, agent: false } as Tab;
  const tab2: Tab = { id: "t2", url: OTHER, title: "Other", private: false, agent: false } as Tab;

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

  let t = 0;
  let stopKept: () => void = () => {};
  const visit = async (tabId: string, ...ps: string[]) => {
    pageHtml[tabId] = html(...ps);
    L.noteLoaded(tabId, pageOf(tabId), 0);
    await new Promise((r) => setTimeout(r, 5));
    await settle();
  };
  const front = () => tabs.value.tabs.find((x) => x.id === tabs.value.activeId);
  const View = () => h("div", {}, h(LookAgainChip, { tab: front(), now: () => t }), h(LookAgainPanel, { tab: front(), now: () => t }));
  const steps = () => env.root.querySelector<HTMLElement>(".la-steps[role=group]");
  const button = (name: string, within: ParentNode = env.root) =>
    [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
  const click = async (el: HTMLElement) => { await act(async () => { el.click(); }); await settle(); };

  const showMarks = async () => { await click(must(button("Show changes in the page"))); };
  const toggle = () => must(button("Show what it said before", must(steps())));
  const strip = () => env.root.querySelector<HTMLElement>(".la-before-band");
  const live = () => steps()?.querySelector("[aria-live]")?.textContent ?? "";
  /** Seen on Tuesday, then two days later with Bravo rewritten as Charlie and two new paragraphs after it. */
  const rewritten = async () => {
    await visit("t1", P("Alpha"), P("Bravo"));
    t += DAY * 2;
    await visit("t1", P("Alpha"), P("Charlie"), P("Delta"), P("Echo"));
  };

  beforeEach(async () => {
    t = new Date(2026, 11, 8, 10, 0).getTime(); // a Tuesday
    L.resetSnapshotsForTests(memKv(), () => t);
    M.resetKeptMarksForTests();
    B.resetBeforeForTests();
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
    tabs.value = { tabs: [tab1, tab2], groups: [], activeId: "t1", rev: 1 };
    runs = [];
    stopKept = M.startKeptMarks();
    await act(async () => { render(h(View, {}), env.root); });
  });
  afterEach(() => { stopKept(); });

  describe("Show what it said before", () => {
    it("is off to start, and the page is never sent the old text", async () => {
      await rewritten();
      await showMarks();
      expect(toggle().getAttribute("aria-pressed")).toBe("false");
      expect(strip()).toBeNull();
      await click(toggle());
      await click(must(button("Next change", must(steps()))));
      expect(runs.length).toBeGreaterThan(0);
      for (const r of runs) expect((r.passages ?? []).join(" ")).not.toContain("Bravo");
    });

    it.each(["held Escape", "composing Escape"] as const)("keeps the Changes panel open through %s", async (kind) => {
      await rewritten();
      await click(must(env.root.querySelector<HTMLButtonElement>("button.la-chip")));
      const panel = must(env.root.querySelector<HTMLElement>(".la-panel"));
      await click(must(button("Show in page", panel)));
      const press = async (target: HTMLElement, init: KeyboardEventInit) => {
        const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...init });
        await act(() => { target.dispatchEvent(event); });
        await settle();
        return event.defaultPrevented;
      };
      const marks = must(steps());
      if (kind === "composing Escape") {
        expect(await press(marks, { isComposing: true })).toBe(false);
        expect(steps()).toBe(marks);
      }
      await press(marks, {});
      expect(steps()).toBeNull();
      expect(panel.isConnected).toBe(true);
      expect(await press(panel, { repeat: true })).toBe(true);
      expect(panel.isConnected).toBe(true);
      await press(panel, {});
      expect(panel.isConnected).toBe(false);
    });

    it("says what a rewritten paragraph said, under the address bar, and counts that as seeing it", async () => {
      await rewritten();
      await showMarks();
      expect(L.changeNotes.value.t1.replaces).toEqual({ 1: 0 });
      expect(L.changeNotes.value.t1.seenIds).toHaveLength(1);
      await click(toggle());
      expect(toggle().getAttribute("aria-pressed")).toBe("true");
      expect(must(strip()).textContent).toContain("Before, in its place:");
      expect(must(strip()).textContent).toContain("Bravo lorem ipsum");
      expect(live()).toContain("Change 1 of 3, added: Charlie");
      expect(live()).toContain("Before: Bravo lorem ipsum");
      // Bravo has been on screen: Charlie and Bravo are both seen now.
      expect(L.changeNotes.value.t1.seenIds).toHaveLength(2);

      // Delta is new.
      await click(must(button("Next change", must(steps()))));
      expect(must(strip()).textContent).toContain("New: this wasn’t on the page when you last looked.");
      expect(live()).toContain("It is new.");

      // Hide: the strip goes and the toggle is off again.
      await click(must(button("Hide what it said before", must(strip()))));
      expect(strip()).toBeNull();
      expect(toggle().getAttribute("aria-pressed")).toBe("false");
    });

    it("with it off, a rewritten paragraph is not counted as seen", async () => {
      await rewritten();
      await showMarks();
      await click(must(button("Next change", must(steps()))));
      expect(L.changeNotes.value.t1.seenIds).toHaveLength(2);
      expect(L.changeNotes.value.t1.unseen).toBe(2);
    });

    it("lets stepping alone settle a page whose only change is a rewrite", async () => {
      await visit("t1", P("Alpha"), P("Bravo"));
      t += DAY;
      await visit("t1", P("Alpha"), P("Charlie"));
      await act(async () => { B.toggleBefore(); });
      await showMarks();
      expect(L.changeNotes.value.t1.seen).toBe(true);
    });

    it("gives the paragraph before a figure changed", async () => {
      const fare = (v: string) => `Day return fare ${v} for adults, children under twelve travel free on every sailing.`;
      await visit("t1", P("Alpha"), fare("€22"), P("Golf"));
      t += DAY;
      await visit("t1", P("Alpha"), fare("€24"), P("Golf"));
      await showMarks();
      await click(toggle());
      expect(must(strip()).textContent).toContain(`Before:${" "}${fare("€22")}`);
    });

    it("sits under the controls in the open panel, and asks for a step while marks are kept quietly", async () => {
      await rewritten();
      await showMarks();
      await click(toggle());
      await click(must(env.root.querySelector<HTMLButtonElement>("button.la-chip")));
      const panel = must(env.root.querySelector<HTMLElement>(".la-panel"));
      expect(strip()).toBeNull();
      expect(panel.querySelector(".la-before")?.textContent).toContain("Bravo lorem ipsum");
      await act(async () => { L.pageMarks.value = { ...must(L.pageMarks.value), quiet: true }; });
      expect(panel.querySelector(".la-before")?.textContent).toBe("Step to a change to see what it said before.");
    });

    it("shows nothing with the switch off", async () => {
      await rewritten();
      await showMarks();
      await click(toggle());
      await act(async () => { settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: false }; });
      await settle();
      expect(strip()).toBeNull();
      expect(env.root.querySelector(".la-before")).toBeNull();
    });
  });
});

describe("LookAgain · gaps", () => {
  const URL_ = "https://news.example/story";
  const OTHER = "https://news.example/other";
  const tab1: Tab = { id: "t1", url: URL_, title: "Story", private: false, agent: false } as Tab;
  const tab2: Tab = { id: "t2", url: OTHER, title: "Other", private: false, agent: false } as Tab;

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

  let t = 0;
  let stopKept: () => void = () => {};
  const visit = async (tabId: string, ...ps: string[]) => {
    pageHtml[tabId] = html(...ps);
    L.noteLoaded(tabId, pageOf(tabId), 0);
    await new Promise((r) => setTimeout(r, 5));
    await settle();
  };
  const front = () => tabs.value.tabs.find((x) => x.id === tabs.value.activeId);
  const View = () => h("div", {}, h(LookAgainChip, { tab: front(), now: () => t }), h(LookAgainPanel, { tab: front(), now: () => t }));
  const steps = () => env.root.querySelector<HTMLElement>(".la-steps[role=group]");
  const button = (name: string, within: ParentNode = env.root) =>
    [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
  const click = async (el: HTMLElement) => { await act(async () => { el.click(); }); await settle(); };

  const showMarks = async () => { await click(must(button("Show changes in the page"))); };
  const strip = () => env.root.querySelector<HTMLElement>(".la-before-band");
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
    t = new Date(2026, 11, 8, 10, 0).getTime(); // a Tuesday
    L.resetSnapshotsForTests(memKv(), () => t);
    M.resetKeptMarksForTests();
    B.resetBeforeForTests();
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
    tabs.value = { tabs: [tab1, tab2], groups: [], activeId: "t1", rev: 1 };
    runs = [];
    findNone = false;
    stopKept = M.startKeptMarks();
    await act(async () => { render(h(View, {}), env.root); });
  });
  afterEach(() => { stopKept(); });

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
      await click(must(env.root.querySelector<HTMLButtonElement>("button.la-chip")));
      const panel = must(env.root.querySelector<HTMLElement>(".la-panel"));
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
      expect(env.root.querySelector(".la-before-gap")).toBeNull();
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
      expect(env.root.querySelector(".la-steps-miss")).toBeNull();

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
      await click(must(env.root.querySelector<HTMLButtonElement>("button.la-chip")));
      const show = must(env.root.querySelector<HTMLButtonElement>(".la-panel button.la-show"));
      expect(show.title).toContain("what was removed");
      await click(show);
      expect(env.root.querySelector(".la-panel .la-before-gap")?.textContent).toContain("Removed here:");
      expect(env.root.querySelector(".la-panel li.la-cur")?.classList.contains("la-removed")).toBe(true);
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
});

describe("LookAgain · kept", () => {
  const URL_ = "https://news.example/story";
  const OTHER = "https://news.example/other";
  const tab1: Tab = { id: "t1", url: URL_, title: "Story", private: false, agent: false } as Tab;
  const tab2: Tab = { id: "t2", url: OTHER, title: "Other", private: false, agent: false } as Tab;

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

  let t = 0;
  let stopKept: () => void = () => {};
  const visit = async (tabId: string, ...ps: string[]) => {
    pageHtml[tabId] = html(...ps);
    L.noteLoaded(tabId, pageOf(tabId), 0);
    await new Promise((r) => setTimeout(r, 5));
    await settle();
  };
  const front = () => tabs.value.tabs.find((x) => x.id === tabs.value.activeId);
  const View = () => h("div", {}, h(LookAgainChip, { tab: front(), now: () => t }), h(LookAgainPanel, { tab: front(), now: () => t }));
  const steps = () => env.root.querySelector<HTMLElement>(".la-steps[role=group]");
  const button = (name: string, within: ParentNode = env.root) =>
    [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
  const click = async (el: HTMLElement) => { await act(async () => { el.click(); }); await settle(); };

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
    t = new Date(2026, 11, 8, 10, 0).getTime(); // a Tuesday
    L.resetSnapshotsForTests(memKv(), () => t);
    M.resetKeptMarksForTests();
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
    tabs.value = { tabs: [tab1, tab2], groups: [], activeId: "t1", rev: 1 };
    runs = [];
    stopKept = M.startKeptMarks();
    await act(async () => { render(h(View, {}), env.root); });
  });
  afterEach(() => { stopKept(); });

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
      await click(must(env.root.querySelector<HTMLButtonElement>("button.la-chip")));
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
      expect(env.root.querySelector("button.la-chip")).not.toBeNull();
      expect(runs).toEqual([]);
    });

    it("on a page where the person never put marks up", async () => {
      await changed();
      t += 60_000; runs = [];
      await visit("t1", ...AFTER);
      expect(env.root.querySelector("button.la-chip")).not.toBeNull();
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
      expect(env.root.querySelector(".la-steps-problem")).toBeNull();
      expect(M.marksKeptFor(URL_)).toBe(false);
    });
  });
});

describe("LookAgain · marks", () => {
  const URL_ = "https://news.example/story";
  const tab: Tab = { id: "t1", url: URL_, title: "Story", private: false, agent: false } as Tab;

  /** What the page answers to the marks script: which of the sent passages are on it. */
  let onPage: (text: string) => boolean = () => true;
  let pageThrows = false;
  let waitForMark: Promise<void> | undefined;
  /** Every marks script the page was asked to run: the passages (null = clear) and the index. */
  let runs: { passages: string[] | null; index: number }[] = [];
  let pageHtml = "";

  /** The tab's page: gives up its HTML to the reader, and answers the marks script as a page would. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const page = async (script: string): Promise<any> => {
    if (!script.includes("mini-look-again")) return { url: tabs.value.tabs[0].url, html: pageHtml };
    const m = /var P=(.*?),I=(\d+);/.exec(script)!;
    const passages = JSON.parse(m[1]) as string[] | null;
    const index = Number(m[2]);
    runs.push({ passages, index });
    if (waitForMark) await waitForMark;
    if (pageThrows) throw Object.assign(new Error("no"), { code: "unsupported" });
    if (!passages) return { ok: true, found: [], count: 0, index: 0, how: "none" };
    const found = passages.map(onPage);
    const count = found.filter(Boolean).length;
    return { ok: true, found, count, index: index < count ? index : 0, how: "highlight" };
  };

  let t = 0;
  const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const visit = async (...ps: string[]) => {
    pageHtml = html(...ps);
    L.noteLoaded("t1", page, 0);
    await new Promise((r) => setTimeout(r, 5));
    await settle();
  };
  const View = () => h("div", {}, h(LookAgainChip, { tab: tabs.value.tabs[0], now: () => t }), h(LookAgainPanel, { tab: tabs.value.tabs[0], now: () => t }));
  const chip = () => env.root.querySelector<HTMLButtonElement>("button.la-chip");
  const panel = () => env.root.querySelector<HTMLElement>("section.la-panel");
  const button = (name: string, within: ParentNode = env.root) =>
    [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
  const steps = () => env.root.querySelector<HTMLElement>(".la-steps[role=group]");
  const live = () => steps()?.querySelector("[aria-live]")?.textContent ?? "";
  const press = async (el: Element, key: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); }); await settle(); };
  const click = async (el: HTMLElement) => { await act(async () => { el.click(); }); await settle(); };

  /** A page seen on Tuesday whose Bravo paragraph went, with Charlie and Delta added and a fare that went up. */
  const changed = async () => {
    await visit(P("Alpha"), P("Bravo"), `Day return €22, ${filler}`);
    t += DAY * 2;
    await visit(P("Alpha"), P("Charlie"), `Day return €24, ${filler}`, P("Delta"));
  };
  const openPanel = async () => { await click(chip()!); };

  beforeEach(async () => {
    t = new Date(2026, 11, 8, 10, 0).getTime(); // a Tuesday
    L.resetSnapshotsForTests(memKv(), () => t);
    settings.value = { ...DEFAULT_SETTINGS };
    tabs.value = { tabs: [tab], groups: [], activeId: "t1", rev: 1 };
    onPage = () => true; pageThrows = false; waitForMark = undefined; runs = [];
    await act(async () => { render(h(View, {}), env.root); });
  });

  it("with the switch off there is nothing to mark", async () => {
    await changed();
    expect(env.root.textContent).toBe("");
    expect(button("Show changes in the page")).toBeUndefined();
    expect(runs).toEqual([]);
  });

  describe("with the switch on", () => {
    beforeEach(() => { settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true }; });

    it("marks only text that is on the page now, steps through it, and says each step", async () => {
      await changed();
      await openPanel();
      const show = button("Show in page", panel()!)!;
      expect(show).toBeDefined();
      await click(show);

      // Only added and changed text went to the page; the removed paragraph never did.
      expect(runs).toHaveLength(1);
      expect(runs[0].passages).toEqual([P("Charlie").trim(), `Day return €24, ${filler}`.trim(), P("Delta").trim()]);
      expect(JSON.stringify(runs)).not.toContain("Bravo");
      expect(runs[0].index).toBe(0);

      expect(steps()?.getAttribute("aria-label")).toBe("Changes marked in the page");
      expect(steps()?.textContent).toContain("1 of 3");
      expect(live()).toMatch(/^Change 1 of 3, added: Charlie lorem/);
      expect(document.activeElement).toBe(button("Next change", steps()!));
      expect(button("Show in page", panel()!)).toBeUndefined();
      // The current change is marked in the list too.
      const items = [...panel()!.querySelectorAll("li")];
      expect(items.map((li) => li.getAttribute("aria-current"))).toEqual([null, "true", null, null]);

      await click(button("Next change", steps()!)!);
      expect(runs.at(-1)).toEqual({ passages: runs[0].passages, index: 1 });
      expect(steps()?.textContent).toContain("2 of 3");
      expect(live()).toMatch(/^Change 2 of 3, changed: Day return €24/);
      expect([...panel()!.querySelectorAll("li")][2].getAttribute("aria-current")).toBe("true");

      // ] and [ step too, wrapping round.
      await press(steps()!, "]");
      expect(steps()?.textContent).toContain("3 of 3");
      await press(steps()!, "]");
      expect(steps()?.textContent).toContain("1 of 3");
      await press(steps()!, "[");
      expect(steps()?.textContent).toContain("3 of 3");
      await click(button("Previous change", steps()!)!);
      expect(steps()?.textContent).toContain("2 of 3");
    });

    it.each(["panel", "chip"] as const)("keeps newer keyboard focus when marks appear from the %s", async where => {
      await changed();
      if (where === "panel") await openPanel();
      const show = where === "panel" ? must(button("Show in page", must(panel())))
        : must(button("Show changes in the page"));
      const address = env.root.appendChild(document.createElement("input"));
      show.focus();
      await act(() => { show.click(); address.focus(); });
      await settle();

      expect(runs).toHaveLength(1);
      expect(button("Next change", must(steps()))).toBeDefined();
      expect(document.activeElement).toBe(address);
    });

    it("each mark counts as seen once stepped to; the removed text waits for the panel, then the next visit has no chip", async () => {
      await changed();
      await click(env.root.querySelector<HTMLButtonElement>(".la-show button")!);
      expect(L.changeNotes.value.t1.seenIds).toHaveLength(1);
      await click(must(button("Next change", must(steps()))));
      await click(must(button("Next change", must(steps()))));
      expect(L.changeNotes.value.t1.seenIds).toHaveLength(3);
      // Bravo went from the page, so no mark can show it: the baseline stays and the chip says what is left.
      expect(L.changeNotes.value.t1.seen).toBe(false);
      expect(chip()?.textContent).toMatch(/\(1 not seen yet\)$/);
      expect(panel()).toBeNull();
      t += 60_000;
      await visit(P("Alpha"), P("Charlie"), `Day return €24, ${filler}`, P("Delta"));
      expect(chip()?.textContent).toMatch(/^Changed since Tue: .*\(1 not seen yet\)$/);
      // The panel shows the removed paragraph; the three seen on the last visit say so.
      await openPanel();
      expect([...must(panel()).querySelectorAll("li")].map((li) => li.querySelector(".la-seen-t")?.textContent ?? "")).toEqual(["", "Seen", "Seen", "Seen"]);
      expect(L.changeNotes.value.t1.seen).toBe(true);
      t += 60_000;
      await visit(P("Alpha"), P("Charlie"), `Day return €24, ${filler}`, P("Delta"));
      expect(chip()).toBeNull();
    });

    it("Escape clears the marks from the page, then a second Escape closes the panel", async () => {
      await changed();
      await openPanel();
      await click(button("Show in page", panel()!)!);
      await press(button("Next change", steps()!)!, "Escape");
      expect(runs.at(-1)).toEqual({ passages: null, index: 0 });
      expect(steps()).toBeNull();
      expect(L.pageMarks.value).toBeNull();
      expect(panel()).not.toBeNull();
      expect(document.activeElement).toBe(button("Show in page", panel()!));
      await press(panel()!, "Escape");
      expect(panel()).toBeNull();
      expect(document.activeElement).toBe(chip());
    });

    it("Clear marks takes them off the page", async () => {
      await changed();
      await openPanel();
      await click(button("Show in page", panel()!)!);
      await click(button("Clear marks", steps()!)!);
      expect(runs.at(-1)?.passages).toBeNull();
      expect(steps()).toBeNull();
    });

    it.each(["panel", "chip"] as const)("keeps newer keyboard focus after clearing marks from the %s", async where => {
      await changed();
      if (where === "panel") await openPanel();
      await click(where === "panel" ? must(button("Show in page", must(panel()))) : must(button("Show changes in the page")));
      const clear = must(button("Clear marks", must(steps())));
      const address = env.root.appendChild(document.createElement("input"));
      clear.focus();
      await act(() => { clear.click(); address.focus(); });
      await settle();
      expect(steps()).toBeNull();
      expect(runs.at(-1)?.passages).toBeNull();
      expect(document.activeElement).toBe(address);
    });

    it("from the chip, with the panel closed: the controls sit beside the chip and Escape clears", async () => {
      await changed();
      const pin = button("Show changes in the page")!;
      expect(pin).toBeDefined();
      await click(pin);
      expect(panel()).toBeNull();
      expect(env.root.querySelector(".la-chip-wrap .la-steps")).not.toBeNull();
      expect(document.activeElement).toBe(button("Next change", steps()!));
      // Opening the panel moves the controls into it.
      await openPanel();
      expect(env.root.querySelector(".la-chip-wrap .la-steps")).toBeNull();
      expect(panel()!.querySelector(".la-steps")).not.toBeNull();
      await click(button("Close changes")!);
      expect(env.root.querySelector(".la-chip-wrap .la-steps")).not.toBeNull();
      await press(chip()!, "Escape");
      expect(steps()).toBeNull();
      expect(runs.at(-1)?.passages).toBeNull();
      expect(document.activeElement).toBe(chip());
    });

    it("passages no longer on the page are left out and counted", async () => {
      await changed();
      onPage = (text) => !text.startsWith("Delta");
      await openPanel();
      await click(button("Show in page", panel()!)!);
      expect(steps()?.textContent).toContain("1 of 2");
      expect(steps()?.textContent).toContain("1 change isn’t on the page any more.");
      await click(button("Next change", steps()!)!);
      expect(runs.at(-1)?.passages).toHaveLength(2);
    });

    it("nothing found on the page: says so, and the button stays to try again", async () => {
      await changed();
      onPage = () => false;
      await openPanel();
      await click(button("Show in page", panel()!)!);
      expect(steps()).toBeNull();
      expect(panel()!.querySelector("[role=status]")?.textContent).toBe("These changes aren’t on the page any more.");
      expect(document.activeElement).toBe(button("Show in page", panel()!));
    });

    it("does not take keyboard focus when delayed marking fails after the reader moved on", async () => {
      await changed();
      let finish = () => {};
      waitForMark = new Promise<void>(resolve => { finish = resolve; });
      pageThrows = true;
      const outside = document.body.appendChild(document.createElement("input"));
      try {
        await click(must(button("Show changes in the page")));
        expect(runs.at(-1)?.passages).toBeTruthy();
        outside.focus();
        await act(async () => finish());
        await settle();
        expect(env.root.querySelector(".la-chip-wrap [role=status]")?.textContent).toContain("Mini couldn’t mark changes on this page.");
        expect(document.activeElement).toBe(outside);
      } finally { finish(); outside.remove(); }
    });

    it("a page that won't run the script: says Mini couldn't mark it", async () => {
      await changed();
      pageThrows = true;
      await click(button("Show changes in the page")!);
      expect(env.root.querySelector(".la-chip-wrap [role=status]")?.textContent).toContain("Mini couldn’t mark changes on this page.");
      await click(button("Dismiss")!);
      expect(env.root.querySelector("[role=status]")).toBeNull();
    });

    it("only removed paragraphs: nothing to mark, but Show in page steps to where it was removed", async () => {
      await visit(P("Alpha"), P("Bravo"), P("Echo"));
      t += DAY;
      await visit(P("Alpha"), P("Echo"));
      expect(chip()).not.toBeNull();
      expect(button("Show changes in the page")).toBeUndefined();
      expect(button("Show where text was removed")).not.toBeUndefined();
      await openPanel();
      expect(button("Show in page", must(panel()))).not.toBeUndefined();
    });

    it("a load drops the marks; so does the address changing without a load, which also clears the page", async () => {
      const stop = L.startLookAgain();
      await changed();
      await click(button("Show changes in the page")!);
      expect(steps()).not.toBeNull();
      // A reload: a new document, so no clearing script is needed, and the marks are gone.
      const before = runs.length;
      await visit(P("Alpha"), P("Charlie"), `Day return €24, ${filler}`, P("Delta"));
      expect(L.pageMarks.value).toBeNull();
      expect(steps()).toBeNull();
      expect(runs.length).toBe(before);

      // Marks again (the note is seen, so open the panel from the chip's note)… then the page changes its own address.
      L.changeNotes.value = { t1: { url: "https://news.example/story", since: t - DAY, at: t, added: 1, removed: 0, changed: 0, entries: [{ kind: "added", text: P("Charlie") }], seen: true } };
      await settle();
      await click(button("Show changes in the page")!);
      expect(L.pageMarks.value).not.toBeNull();
      await act(async () => { tabs.value = { ...tabs.value, tabs: [{ ...tab, url: "https://news.example/other" }], rev: 2 }; });
      await settle();
      expect(L.pageMarks.value).toBeNull();
      expect(runs.at(-1)?.passages).toBeNull();
      stop();
    });

    it("turning the switch off drops the marks and clears the page", async () => {
      const stop = L.startLookAgain();
      await changed();
      await click(button("Show changes in the page")!);
      await act(async () => { settings.value = { ...DEFAULT_SETTINGS }; });
      await settle();
      expect(L.pageMarks.value).toBeNull();
      expect(runs.at(-1)?.passages).toBeNull();
      expect(env.root.textContent).toBe("");
      stop();
    });

    it("the marks script uses Mini's own highlight names", async () => {
      await changed();
      let seen = "";
      expect(L.evaluatorFor("t1")).toBeDefined();
      L.noteLoaded("t1", async (s) => { seen = s; return page(s); }, 60_000);
      // A fresh load dropped the note; put it back to mark.
      L.changeNotes.value = { t1: { url: URL_, since: t - DAY, at: t, added: 1, removed: 0, changed: 0, entries: [{ kind: "added", text: P("Charlie") }], seen: true } };
      await settle();
      await click(button("Show changes in the page")!);
      expect(seen).toContain(MARK_NAME);
      L.forgetTabRead("t1");
    });
  });
});

describe("LookAgain · restart", () => {
  const URL_ = "https://news.example/story";
  const OTHER = "https://news.example/other";
  const tab1: Tab = { id: "t1", url: URL_, title: "Story", private: false, agent: false } as Tab;
  const tab2: Tab = { id: "t2", url: OTHER, title: "Other", private: false, agent: false } as Tab;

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

  let t = 0;
  let stopKept: () => void = () => {};
  let kv: SnapshotKv;
  const visit = async (tabId: string, ...ps: string[]) => {
    pageHtml[tabId] = html(...ps);
    L.noteLoaded(tabId, pageOf(tabId), 0);
    await new Promise((r) => setTimeout(r, 5));
    await settle();
  };
  const front = () => tabs.value.tabs.find((x) => x.id === tabs.value.activeId);
  const View = () => h("div", {}, h(LookAgainChip, { tab: front(), now: () => t }), h(LookAgainPanel, { tab: front(), now: () => t }));
  const steps = () => env.root.querySelector<HTMLElement>(".la-steps[role=group]");
  const button = (name: string, within: ParentNode = env.root) =>
    [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
  const click = async (el: HTMLElement) => { await act(async () => { el.click(); }); await settle(); };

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
    t = new Date(2026, 11, 8, 10, 0).getTime(); // a Tuesday
    kv = memKv();
    L.resetSnapshotsForTests(kv, () => t);
    M.resetKeptMarksForTests();
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
    tabs.value = { tabs: [tab1, tab2], groups: [], activeId: "t1", rev: 1 };
    runs = [];
    stopKept = M.startKeptMarks();
    await act(async () => { render(h(View, {}), env.root); });
  });
  afterEach(() => { stopKept(); });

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
      await click(must(env.root.querySelector<HTMLButtonElement>("button.la-chip")));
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
      expect(env.root.querySelector("button.la-chip")).not.toBeNull();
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
      expect(env.root.querySelector("button.la-chip")).not.toBeNull();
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
});
