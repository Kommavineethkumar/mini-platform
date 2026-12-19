// @vitest-environment happy-dom
// Look again (Labs), seen change by change: a row of the diff panel counts as seen once it has been on screen (when the panel
// opens, and as it scrolls); the page's baseline moves forward only once every change has been seen. What was seen stays seen on
// the next visit, those rows say "Seen", the chip counts what is "not seen yet", and "Mark all as seen" settles the rest.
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
const tab: Tab = { id: "t1", url: URL_, title: "Story", private: false, agent: false } as Tab;
const filler = "lorem ipsum dolor sit amet ".repeat(4);
const P = (name: string) => `${name} ${filler}`;
const html = (...ps: string[]) => `<!doctype html><html><head><title>Story</title></head><body><article>${ps.map((p) => `<p>${p}</p>`).join("")}</article></body></html>`;
const DAY = 86_400_000;
let pageHtml = "";
const page = async (script: string): Promise<{ url?: string; html?: string; shadow?: boolean; [k: string]: unknown }> => {
  if (!script.includes("mini-look-again")) return { url: tabs.value.tabs[0].url, html: pageHtml };
  return { ok: true, found: [], count: 0, index: 0, how: "none" };
};

// A laid-out panel: 100 pixels tall, its rows 60 each, scrolled by `scroll`.
let scroll = 0;
const rect = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 300, width: 300, height: bottom - top, x: 0, y: top, toJSON() { return this; } }) as DOMRect;

let root: HTMLElement;
let t = 0;
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const visit = async (...ps: string[]) => {
  pageHtml = html(...ps);
  L.noteLoaded("t1", page, 0);
  await new Promise((r) => setTimeout(r, 5));
  await settle();
};
const View = () => h("div", {}, h(LookAgainChip, { tab: tabs.value.tabs[0], now: () => t }), h(LookAgainPanel, { tab: tabs.value.tabs[0], now: () => t }));
const chip = () => root.querySelector<HTMLButtonElement>("button.la-chip");
const panel = () => root.querySelector<HTMLElement>("section.la-panel");
const button = (name: string, within: ParentNode = root) =>
  [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const click = async (el: HTMLElement) => { await act(async () => { el.click(); }); await settle(); };
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
const seenTags = () => [...must(panel()).querySelectorAll("li")].map((li) => li.querySelector(".la-seen-t")?.textContent ?? "");
const SAME = [P("Alpha"), P("Charlie"), `Day return €24, ${filler}`, P("Delta")];

/** A page seen on Tuesday whose Bravo paragraph went, with Charlie and Delta added and a fare that went up: four changes. */
const changed = async () => {
  await visit(P("Alpha"), P("Bravo"), `Day return €22, ${filler}`);
  t += DAY * 2;
  await visit(...SAME);
};

beforeEach(async () => {
  root = document.createElement("div"); document.body.appendChild(root);
  t = new Date(2026, 11, 8, 10, 0).getTime(); // a Tuesday
  L.resetSnapshotsForTests(memKv(), () => t);
  settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
  tabs.value = { tabs: [tab], groups: [], activeId: "t1", rev: 1 };
  scroll = 0;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains("la-panel")) return rect(0, 100);
    const i = this.dataset.change;
    if (i !== undefined) { const top = Number(i) * 60 - scroll; return rect(top, top + 60); }
    return rect(0, 0);
  });
  await act(async () => { render(h(View, {}), root); });
});
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); });

describe("seen change by change", () => {
  it("a row counts as seen once it has been on screen, and the baseline moves only when every row has been", async () => {
    await changed();
    expect(chip()?.textContent).toBe("Changed since Tue: 1 paragraph changed, 2 added, 1 removed");
    await click(must(chip()));
    // The first row and most of the second are in view.
    expect(L.changeNotes.value.t1.seenIds).toHaveLength(2);
    expect(L.changeNotes.value.t1.seen).toBe(false);
    expect(chip()?.textContent).toMatch(/\(2 not seen yet\)$/);
    expect(button("Mark all as seen", must(panel()))).toBeDefined();

    scroll = 130;
    await act(async () => { must(panel()).dispatchEvent(new Event("scroll")); });
    await settle();
    expect(L.changeNotes.value.t1.seen).toBe(true);
    expect(chip()?.textContent).toBe("Changed since Tue: 1 paragraph changed, 2 added, 1 removed");
    expect(button("Mark all as seen", must(panel()))).toBeUndefined();

    t += 60_000;
    await visit(...SAME);
    expect(chip()).toBeNull();
  });

  it("does not count the new tab's rows as seen in an old tab's queued scroll frame", async () => {
    const denied = vi.fn((): never => { throw new Error("No snapshot storage for this viewport fixture."); });
    L.resetSnapshotsForTests({ get: denied, set: denied, delete: denied, list: denied }, () => t);
    const seen = vi.spyOn(L, "markChangesSeen").mockReturnValue(false);
    const { changeIds } = await import("../core/lookAgainSeen");
    const first = { ...tab, id: "view-a", url: "https://look-again.fixture.invalid/a", title: "First fixture view" };
    const second = { ...tab, id: "view-b", url: "https://look-again.fixture.invalid/b", title: "Second fixture view" };
    const record = (view: Tab) => ({
      url: view.url, at: t, since: t - DAY, added: 4, removed: 0, changed: 0, seen: false,
      entries: ["first", "second", "third", "fourth"].map(part => ({ kind: "added" as const, text: `${view.title} ${part}` })),
    } satisfies import("../lookAgain").ChangeNote);
    const a = record(first), b = record(second);
    const aIds = changeIds(a.entries), bIds = changeIds(b.entries);
    const notes = { [first.id]: a, [second.id]: b };
    const frames = new Map<number, FrameRequestCallback>();
    let frame = 0;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.set(++frame, callback);
      return frame;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
    const showView = async (view: Tab, offset: number) => {
      scroll = offset;
      await act(() => {
        tabs.value = { ...tabs.peek(), tabs: [first, second], activeId: view.id };
        // Project the panel the Browser is currently showing, with no click or open/read action.
        L.changePanel.value = view.id;
        render(h(LookAgainPanel, { tab: view, now: () => t }), root);
      });
      await settle();
    };
    const scheduleScroll = async (offset: number) => {
      scroll = offset;
      const before = frame;
      await act(() => { must(panel()).dispatchEvent(new Event("scroll")); });
      expect(frame).toBe(before + 1);
      return frame;
    };
    const runFrame = (id: number) => act(() => {
      const callback = frames.get(id);
      frames.delete(id);
      callback?.(0);
    });

    try {
      L.changeNotes.value = notes;
      await showView(first, 0);
      expect(seen.mock.calls).toEqual([[first.id, aIds.slice(0, 2)]]);
      await runFrame(await scheduleScroll(60));
      expect(seen.mock.calls.at(-1)).toEqual([first.id, aIds.slice(1, 3)]);
      expect(seen.mock.calls.flatMap(([, ids]) => ids)).not.toContain(aIds[3]);

      const retired = await scheduleScroll(60);
      await showView(second, 170);
      expect(must(panel()).querySelector('li[data-change="3"]')?.textContent).toContain("Second fixture view fourth");
      expect(seen.mock.calls.at(-1)).toEqual([second.id, [bIds[3]]]);
      const beforeRetired = seen.mock.calls.length;
      // A valid fix may cancel the original frame or retire it owner-side before it publishes anything.
      await runFrame(retired);
      const retiredCalls = seen.mock.calls.slice(beforeRetired);

      await runFrame(await scheduleScroll(0));
      expect(seen.mock.calls.at(-1)).toEqual([second.id, bIds.slice(0, 2)]);
      expect(L.changeNotes.peek()).toBe(notes);
      expect(denied).not.toHaveBeenCalled();
      expect(retiredCalls).toEqual([]);
    } finally {
      seen.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("what was seen stays seen on the next visit: the chip counts the rest and those rows say Seen", async () => {
    await changed();
    await click(must(chip()));
    // Nothing is marked "Seen" while it is being seen for the first time.
    expect(seenTags()).toEqual(["", "", "", ""]);
    await click(must(button("Close changes", must(panel()))));

    t += 60_000;
    await visit(...SAME);
    expect(chip()?.textContent).toBe("Changed since Tue: 1 paragraph changed, 2 added, 1 removed (2 not seen yet)");
    await click(must(chip()));
    expect(seenTags()).toEqual(["Seen", "Seen", "", ""]);
    expect(must(panel()).querySelectorAll("li.la-seen")).toHaveLength(2);
    // The last two are still unseen; the baseline has not moved.
    expect(L.changeNotes.value.t1.seen).toBe(false);
    t += 60_000;
    await visit(...SAME);
    expect(chip()?.textContent).toMatch(/\(2 not seen yet\)$/);
  });

  it("Mark all as seen settles the rest: the baseline moves and the next visit has no chip", async () => {
    await changed();
    await click(must(chip()));
    await click(must(button("Mark all as seen", must(panel()))));
    expect(L.changeNotes.value.t1.seen).toBe(true);
    expect(button("Mark all as seen", must(panel()))).toBeUndefined();
    expect(document.activeElement).toBe(panel());
    t += 60_000;
    await visit(...SAME);
    expect(chip()).toBeNull();
  });

  it.each([0, 1])("Mark all refuses a replaced rendered diff (timestamp delta %i)", async (delta) => {
    await changed();
    await click(must(chip()));
    const stale = must(button("Mark all as seen", must(panel())));
    const acknowledge = vi.spyOn(L.snapshots(), "acknowledge");
    const old = L.changeNotes.peek().t1;
    const replacement = { ...old, at: old.at + delta, seenIds: [], unseen: old.entries.length,
      entries: [...old.entries.slice(0, -1), { kind: "added" as const, text: P("New closing paragraph") }] };

    await act(async () => {
      L.changeNotes.value = { ...L.changeNotes.peek(), t1: replacement };
      stale.click(); // The previous button is still rendered in this turn.
    });
    await settle();
    expect(L.changeNotes.peek().t1.seen).toBe(false);
    expect(acknowledge).not.toHaveBeenCalled();
    expect(must(panel()).textContent).toContain("New closing paragraph");

    await click(must(button("Mark all as seen", must(panel()))));
    expect(L.changeNotes.peek().t1.seen).toBe(true);
    expect(acknowledge).toHaveBeenCalledExactlyOnceWith(replacement.url, replacement.profile, replacement.at);
  });

  it.each(["tab", "profile", "panel"])("Mark all ignores an old button after the current %s changes", async (changedSurface) => {
    await changed();
    await click(must(chip()));
    const stale = must(button("Mark all as seen", must(panel())));
    const acknowledge = vi.spyOn(L.snapshots(), "acknowledge");
    await act(async () => {
      if (changedSurface === "tab") tabs.value = { ...tabs.peek(), tabs: [tab, { ...tab, id: "t2" }], activeId: "t2" };
      if (changedSurface === "profile") tabs.value = { ...tabs.peek(), tabs: [{ ...tab, profile: "project" }] };
      if (changedSurface === "panel") L.closeChanges();
      stale.click();
    });
    expect(L.changeNotes.peek().t1.seen).toBe(false);
    expect(acknowledge).not.toHaveBeenCalled();
  });

  it("a change the page drops while unseen is not waited for", async () => {
    await changed();
    await click(must(chip()));
    await click(must(button("Close changes", must(panel()))));
    // The two rows not seen (the fare and Delta) went back to what the person saw before; only seen changes are left.
    t += 60_000;
    await visit(P("Alpha"), P("Charlie"), `Day return €22, ${filler}`);
    expect(chip()).toBeNull();
    t += 60_000;
    await visit(P("Alpha"), P("Charlie"), `Day return €22, ${filler}`);
    expect(chip()).toBeNull();
  });

  it("with the switch off there is nothing to see or mark", async () => {
    await changed();
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: false };
    await settle();
    expect(chip()).toBeNull();
    expect(L.markChangesSeen("t1", ["0123456789abcdef"])).toBe(false);
    expect(panel()).toBeNull();
  });
});
