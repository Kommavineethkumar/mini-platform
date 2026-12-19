// @vitest-environment happy-dom
// Look again (Labs), "Show what it said before" (browse.html#look-again): a toggle in the marks controls says, in Mini and never in
// the page, what the current mark's passage said when the person last looked: the paragraph it rewrote, the paragraph before its
// figure changed, or that it is new. A rewritten paragraph shown this way counts as seen, so stepping alone can settle a page.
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

const showMarks = async () => { await click(must(button("Show changes in the page"))); };
const toggle = () => must(button("Show what it said before", must(steps())));
const strip = () => root.querySelector<HTMLElement>(".la-before-band");
const live = () => steps()?.querySelector("[aria-live]")?.textContent ?? "";
/** Seen on Tuesday, then two days later with Bravo rewritten as Charlie and two new paragraphs after it. */
const rewritten = async () => {
  await visit("t1", P("Alpha"), P("Bravo"));
  t += DAY * 2;
  await visit("t1", P("Alpha"), P("Charlie"), P("Delta"), P("Echo"));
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
  stopKept = M.startKeptMarks();
  await act(async () => { render(h(View, {}), root); });
});
afterEach(() => { stopKept(); render(null, root); root.remove(); });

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
    await click(must(root.querySelector<HTMLButtonElement>("button.la-chip")));
    const panel = must(root.querySelector<HTMLElement>(".la-panel"));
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

  it.each(["Hide", "Escape", "newer outside focus", "another tab"] as const)("scopes Before-strip focus after %s", async (way) => {
    const added = { kind: "added", text: "Inert new passage" } as const;
    const next = { kind: "added", text: "Other inert passage" } as const;
    await act(() => {
      L.changeNotes.value = {
        t1: { url: URL_, since: t - DAY, at: t, added: 1, removed: 0, changed: 0, seen: false, entries: [added] },
        t2: { url: OTHER, since: t - 2 * DAY, at: t, added: 1, removed: 0, changed: 0, seen: false, entries: [next] },
      };
      L.pageMarks.value = {
        tabId: "t1", url: URL_, index: 0, total: 1, busy: false, seq: 1, passages: [{ ...added, entry: 0 }],
      };
      B.showBefore.value = true;
    });
    const ownToggle = toggle();
    expect(ownToggle.getAttribute("aria-pressed")).toBe("true");
    const before = must(strip());
    expect(before.textContent).toContain("New: this wasn’t on the page when you last looked.");
    const hide = must(button("Hide what it said before", before));
    const outside = document.createElement("button");
    outside.textContent = "Outside control";
    document.body.appendChild(outside);
    try {
      hide.focus();
      expect(document.activeElement).toBe(hide);
      const escapeEvent = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      await act(() => {
        if (way === "Escape") hide.dispatchEvent(escapeEvent);
        else hide.click();
        if (way === "newer outside focus") outside.focus();
        if (way === "another tab") tabs.value = { ...tabs.value, activeId: "t2" };
      });
      await settle();
      expect(strip()).toBeNull();
      expect(B.showBefore.value).toBe(false);
      expect(runs).toEqual([]);
      if (way === "another tab") {
        expect(front()?.id).toBe("t2");
        const currentChip = must(root.querySelector<HTMLElement>(".la-chip-wrap .la-chip"));
        expect(document.activeElement).not.toBe(currentChip);
      } else {
        expect(toggle()).toBe(ownToggle);
        expect(ownToggle.getAttribute("aria-pressed")).toBe("false");
        if (way === "Escape") expect(escapeEvent.defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(way === "newer outside focus" ? outside : ownToggle);
      }
    } finally { outside.remove(); }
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
    await click(must(root.querySelector<HTMLButtonElement>("button.la-chip")));
    const panel = must(root.querySelector<HTMLElement>(".la-panel"));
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
    expect(root.querySelector(".la-before")).toBeNull();
  });
});
