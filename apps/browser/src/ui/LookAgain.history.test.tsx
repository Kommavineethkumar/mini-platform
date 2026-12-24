// @vitest-environment happy-dom
// Look again (Labs) on the History page (BRW-18): a row whose page holds changes not looked at yet wears the address bar's chip,
// "2 changes since Tue", and a plain click opens it at the change in a new tab (the diff and the marks); Option-click opens it as
// it is now. Nothing shows, and nothing is read, with the switch off or in a private tab; Agent visits, pages already looked at and
// never-store sites wear nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isApplePlatform } from "@mini/kit";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type HistoryEntry, type Settings, type Tab, type TabsState } from "../core/types";
import type { SnapshotKv } from "../core/lookAgain";

// The keys a tooltip names, as this platform calls them.
const ALT = isApplePlatform() ? "Option" : "Alt";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const tabs = signal<TabsState>({ tabs: [], groups: [], activeId: null, rev: 0 });
const ready = signal(true);
const history = signal<HistoryEntry[]>([]);
const allHistory = signal<HistoryEntry[]>([]);
const bookmarks = signal<unknown>({ items: [], folders: [] });
vi.mock("../state", () => ({
  settings, tabs, ready, history, allHistory, bookmarks, bm: () => bookmarks.value,
  clearHistory: async () => true, loadHostHistory: async () => {}, hostHistoryStatus: signal(undefined), mutateBookmarks: async () => {}, uid: (p: string) => `${p}1`,
}));
vi.mock("../mini", () => ({ standalone: false, isVisible: () => true, mini: { kv: {} } }));
vi.mock("../peekLink", () => ({ peekFromIntent: async () => false }));
vi.mock("./common", async (original) => ({ ...await original<typeof import("./common")>(), SiteTile: () => null, SiteBadge: () => null }));

const { HistoryPage } = await import("./Pages");
const L = await import("../lookAgain");
const R = await import("../lookAgainReload");
const H = await import("../lookAgainHistory");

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

const STORY = "https://news.example/harbour-story";
const OTHER = "https://other.example/start";
const filler = "lorem ipsum dolor sit amet ".repeat(4);
const P = (name: string) => `${name} ${filler}`;
const html = (...ps: string[]) => `<!doctype html><html><head><title>Story</title></head><body><article>${ps.map((p) => `<p>${p}</p>`).join("")}</article></body></html>`;
const DAY = 86_400_000;

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

let pageHtml = "";
const tabOf = (id: string) => must(tabs.value.tabs.find((x) => x.id === id), `tab ${id}`);
const pageOf = (id: string) => (async (script: string): Promise<unknown> => {
  if (!script.includes("mini-look-again")) return { url: tabOf(id).url, html: pageHtml, shadow: false };
  return { ok: true, found: [true], count: 1, index: 0, how: "highlight" };
}) as Parameters<typeof L.noteLoaded>[1];

let t = 0;
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
const setTab = (id: string, patch: Partial<Tab>) => {
  const cur = tabs.value.tabs;
  const has = cur.some((x) => x.id === id);
  const next = has ? cur.map((x) => (x.id === id ? { ...x, ...patch } : x)) : [...cur, { id, url: "", title: "Tab", private: false, agent: false, ...patch } as Tab];
  tabs.value = { ...tabs.value, tabs: next, rev: tabs.value.rev + 1 };
};
const visit = async (id: string, url: string, ...ps: string[]) => {
  setTab(id, { url });
  pageHtml = html(...ps);
  L.noteLoaded(id, pageOf(id), 0);
  await settle();
};
/** Story read on Tuesday, then again on Wednesday with two changes the person has not looked at; then the tab moves on. */
const unseenChanges = async () => {
  t = new Date(2026, 11, 8, 10, 0).getTime();
  await visit("t1", STORY, P("Alpha"), P("Bravo"), P("Charlie"));
  t += DAY;
  await visit("t1", STORY, P("Alpha"), P("Delta"), P("Charlie"));
  expect(L.changeNotes.value.t1?.seen).toBe(false);
  await visit("t1", OTHER, P("Somewhere"), P("Else"));
};

let root: HTMLDivElement;
const onOpen = vi.fn();
const onOpenAtChange = vi.fn();
const show = async (viewer: Partial<Tab> = {}) => {
  await act(async () => render(h(HistoryPage, { onOpen, onOpenAtChange, viewer: { private: false, agent: false, ...viewer } }), root));
  await settle();
};
const chips = () => [...root.querySelectorAll<HTMLElement>(".hist-changes")];
const row = (title: string) => must([...root.querySelectorAll<HTMLButtonElement>(".hist-row .lnk")].find((b) => b.textContent?.includes(title)), title);
const click = async (b: HTMLElement, init: MouseEventInit = {}) => { await act(async () => { b.dispatchEvent(new MouseEvent("click", { bubbles: true, ...init })); }); };

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  L.resetSnapshotsForTests(memKv(), () => t);
  H.resetHistoryForTests();
  L.neverHosts.value = [];
  settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
  tabs.value = { tabs: [], groups: [], activeId: "t1", rev: 1 };
  allHistory.value = [
    { url: STORY, title: "Harbour story", visitedAt: Date.now() - 2000, by: "you" },
    { url: OTHER, title: "Other start", visitedAt: Date.now() - 1000, by: "you" },
  ];
  pageHtml = "";
  onOpen.mockClear(); onOpenAtChange.mockClear();
});
afterEach(() => { render(null, root); root.remove(); });

describe("History's change chips", () => {
  it("a row whose page holds unseen changes wears the count, and a click opens it at the change", async () => {
    await unseenChanges();
    await show();
    expect(chips().map((c) => c.textContent)).toEqual([expect.stringMatching(/^2 changes since /)]);
    expect(row("Harbour story").title).toMatch(new RegExp(`Click opens the page at the change; ${ALT}-click opens it as it is now\\.$`));
    expect(row("Other start").title).toBe(OTHER);
    await click(row("Harbour story"));
    expect(onOpenAtChange).toHaveBeenCalledWith(STORY, undefined);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("Option-click opens the page as it is now, and a row without a chip only opens", async () => {
    await unseenChanges();
    await show();
    await click(row("Harbour story"), { altKey: true });
    await click(row("Other start"));
    expect(onOpen.mock.calls).toEqual([[STORY, undefined], [OTHER, undefined]]);
    expect(onOpenAtChange).not.toHaveBeenCalled();
  });

  it("Enter in the search opens the top match the way a click does, and Option-Enter opens it as it is now", async () => {
    await unseenChanges();
    await show();
    const search = must(root.querySelector<HTMLInputElement>('input[placeholder="Search history"]'), "search");
    await act(async () => { search.value = "harbour"; search.dispatchEvent(new Event("input", { bubbles: true })); });
    const enter = async (init: KeyboardEventInit = {}) => { await act(async () => { search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init })); }); };
    await enter({ altKey: true });
    expect(onOpen.mock.calls).toEqual([[STORY, undefined]]);
    expect(onOpenAtChange).not.toHaveBeenCalled();
    await enter();
    expect(onOpenAtChange.mock.calls).toEqual([[STORY, undefined]]);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("shows nothing and reads nothing with the switch off", async () => {
    await unseenChanges();
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: false };
    const read = vi.spyOn(L.snapshots(), "read");
    await show();
    expect(chips()).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });

  it("shows nothing and reads nothing when History is open in a private tab", async () => {
    await unseenChanges();
    const read = vi.spyOn(L.snapshots(), "read");
    await show({ private: true });
    expect(chips()).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });

  it("an Agent visit, a page already looked at and a never-store site wear nothing", async () => {
    await unseenChanges();
    allHistory.value = [{ url: STORY, title: "Harbour story", visitedAt: Date.now(), by: "agent" }];
    await show();
    expect(chips()).toEqual([]);

    allHistory.value = [{ url: STORY, title: "Harbour story", visitedAt: Date.now(), by: "you" }];
    H.resetHistoryChanges();
    await show();
    expect(chips()).toHaveLength(1);
    L.neverHosts.value = ["news.example"];
    await settle();
    expect(chips()).toEqual([]);
  });

  it("changes the person has looked at leave no chip", async () => {
    t = new Date(2026, 11, 8, 10, 0).getTime();
    await visit("t1", STORY, P("Alpha"), P("Bravo"), P("Charlie"));
    t += DAY;
    await visit("t1", STORY, P("Alpha"), P("Delta"), P("Charlie"));
    L.acknowledgeChanges("t1");
    await settle();
    await show();
    expect(chips()).toEqual([]);
  });
});

describe("opening at the change in a new tab", () => {
  it("opens the tab, waits for its reading and opens the diff there", async () => {
    await unseenChanges();
    const id = await R.openNewTabAtChange(STORY, undefined, async () => {
      // The new tab's load begins before the wait does; its reading still counts.
      setTab("t9", { url: STORY });
      pageHtml = html(P("Alpha"), P("Delta"), P("Charlie"));
      L.noteLoaded("t9", pageOf("t9"), 0);
      return "t9";
    });
    expect(id).toBe("t9");
    expect(L.changePanel.value).toBe("t9");
    expect(L.changeNotes.value.t9?.added).toBe(1);
  });

  it("a tab whose page was read before the wait began opens its diff at once", async () => {
    await unseenChanges();
    await R.openNewTabAtChange(STORY, undefined, async () => {
      await visit("t9", STORY, P("Alpha"), P("Delta"), P("Charlie"));
      return "t9";
    });
    expect(L.changePanel.value).toBe("t9");
  });

  it("only opens with the switch off, for a page with nothing kept, or when the tab came up in another profile", async () => {
    await unseenChanges();
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: false };
    const open = vi.fn(async () => "t9");
    expect(await R.openNewTabAtChange(STORY, undefined, open)).toBe("t9");
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
    expect(await R.openNewTabAtChange("https://never.example/seen", undefined, open)).toBe("t9");
    setTab("t8", { url: STORY, profile: "project-k" });
    expect(await R.openNewTabAtChange(STORY, undefined, async () => "t8")).toBe("t8");
    expect(open).toHaveBeenCalledTimes(2);
    expect(L.lookingAgain.value).toBeNull();
    expect(L.changePanel.value).toBeNull();
  });
});
