// @vitest-environment happy-dom
// Look again (Labs) on Mini's own lists of pages: the new tab's Bookmarks and Recently visited tiles, and the Bookmarks page. A page
// whose kept reading holds changes not looked at yet, in the profile of the tab the list is shown in, wears "2 changes since Tue";
// a plain click opens it at the change, Option-click as it is now. Nothing shows, and nothing is read, with the switch off or in a
// private or Agent tab; pages already looked at, pages kept only in another profile and never-store sites wear nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type HistoryEntry, type Settings, type Tab, type TabsState } from "../core/types";
import type { SnapshotKv } from "../core/lookAgain";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const tabs = signal<TabsState>({ tabs: [], groups: [], activeId: null, rev: 0 });
const ready = signal(true);
const history = signal<HistoryEntry[]>([]);
const allHistory = signal<HistoryEntry[]>([]);
const bookmarks = signal<{ items: { id: string; url: string; title: string; folder?: string }[]; folders: { id: string; name: string }[] }>({ items: [], folders: [] });
vi.mock("../state", () => ({
  settings, tabs, ready, history, allHistory, bookmarks, bm: () => bookmarks.value,
  clearHistory: async () => true, loadHostHistory: async () => {}, hostHistoryStatus: signal(undefined), loadBookmarks: async () => {}, bookmarksRead: signal(undefined), mutateBookmarks: async () => {}, uid: (p: string) => `${p}1`,
}));
vi.mock("../mini", () => ({ mini: { on: () => () => {}, kv: { get: async () => true, set: async () => {} } } }));
vi.mock("../peekLink", () => ({ peekFromIntent: async () => false }));
vi.mock("./common", () => ({ SiteTile: () => null, SiteBadge: () => null }));

const { StartPage, BookmarksPage } = await import("./Pages");
const L = await import("../lookAgain");
const T = await import("../lookAgainTiles");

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
const unseenChanges = async (profile?: string) => {
  if (profile) setTab("t1", { profile });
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
const viewerOf = (v: Partial<Tab> = {}) => ({ id: "t5", private: false, agent: false, ...v });
const showStart = async (viewer: Partial<Tab> = {}) => {
  await act(async () => render(h(StartPage, { onOpen, onOpenAtChange, privateTab: !!viewer.private, viewer: viewerOf(viewer) }), root));
  await settle();
};
const showBookmarks = async (viewer: Partial<Tab> = {}) => {
  await act(async () => render(h(BookmarksPage, { onOpen, onOpenAtChange, viewer: viewerOf(viewer) }), root));
  await settle();
};
const chips = () => [...root.querySelectorAll<HTMLElement>(".qtile-changes, .hist-changes")];
const tile = (title: string) => must([...root.querySelectorAll<HTMLButtonElement>(".qtile")].find((b) => b.textContent?.includes(title)), title);
const bookmarkRow = (title: string) => must([...root.querySelectorAll<HTMLButtonElement>(".hist-row .lnk")].find((b) => b.textContent?.includes(title)), title);
const click = async (b: HTMLElement, init: MouseEventInit = {}) => { await act(async () => { b.dispatchEvent(new MouseEvent("click", { bubbles: true, ...init })); }); };

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  L.resetSnapshotsForTests(memKv(), () => t);
  T.resetTilesForTests();
  L.neverHosts.value = [];
  settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
  tabs.value = { tabs: [], groups: [], activeId: "t1", rev: 1 };
  history.value = [
    { url: STORY, title: "Harbour story", visitedAt: Date.now() - 2000, by: "you" },
    { url: OTHER, title: "Other start", visitedAt: Date.now() - 1000, by: "you" },
  ];
  bookmarks.value = { items: [{ id: "b1", url: STORY, title: "Harbour story" }, { id: "b2", url: OTHER, title: "Other start" }], folders: [] };
  pageHtml = "";
  onOpen.mockClear(); onOpenAtChange.mockClear();
});
afterEach(() => { render(null, root); root.remove(); });

describe("the new tab's tiles", () => {
  it("a tile whose page holds unseen changes wears the count in place of its host, and a click opens it at the change", async () => {
    await unseenChanges();
    await showStart();
    // The row shows one list at a time, so the page wears its chip once.
    expect(chips().map((c) => c.textContent)).toEqual([expect.stringMatching(/^2 changes since /)]);
    expect(tile("Harbour story").title).toMatch(/Click opens the page at the change; Option-click opens it as it is now\.$/);
    expect(tile("Harbour story").querySelector(".d")).toBeNull();
    expect(tile("Other start").title).toBe(OTHER);
    expect(tile("Other start").querySelector(".d")?.textContent).toBe("other.example");
    await click(tile("Harbour story"));
    expect(onOpenAtChange).toHaveBeenCalledWith(STORY);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("Option-click opens the page as it is now, and a tile without a chip only opens", async () => {
    await unseenChanges();
    await showStart();
    await click(tile("Harbour story"), { altKey: true });
    await click(tile("Other start"));
    expect(onOpen.mock.calls).toEqual([[STORY], [OTHER]]);
    expect(onOpenAtChange).not.toHaveBeenCalled();
  });

  it("Cmd-click opens a tile in a new tab and Option-click beside this tab, except Option-click on a tile with a chip", async () => {
    await unseenChanges();
    const onOpenBackground = vi.fn();
    const onOpenBeside = vi.fn();
    await act(async () => render(h(StartPage, { onOpen, onOpenAtChange, onOpenBackground, onOpenBeside, privateTab: false, viewer: viewerOf() }), root));
    await settle();
    await click(tile("Harbour story"), { metaKey: true });
    await click(tile("Harbour story"), { altKey: true });
    await click(tile("Other start"), { altKey: true });
    expect(onOpenBackground.mock.calls).toEqual([[STORY]]);
    expect(onOpenBeside.mock.calls).toEqual([[OTHER]]);
    expect(onOpen.mock.calls).toEqual([[STORY]]);
  });

  it("shows nothing and reads nothing with the switch off, in a private tab or in an Agent tab", async () => {
    await unseenChanges();
    const read = vi.spyOn(L.snapshots(), "read");
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: false };
    await showStart();
    expect(chips()).toEqual([]);
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
    render(null, root);
    await showStart({ private: true });
    expect(chips()).toEqual([]);
    render(null, root);
    await showStart({ agent: true });
    expect(chips()).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });

  it("reads in the profile of the tab it is shown in", async () => {
    await unseenChanges("project-k");
    await showStart();
    expect(chips()).toEqual([]);
    render(null, root);
    await showStart({ id: "t6", profile: "project-k" });
    expect(chips()).toHaveLength(1);
  });

  it("a site put on the never-store list loses its chip at once", async () => {
    await unseenChanges();
    await showStart();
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
    await showStart();
    expect(chips()).toEqual([]);
  });
});

describe("the Bookmarks page", () => {
  it("a bookmark whose page holds unseen changes wears the count, and a click opens it at the change", async () => {
    await unseenChanges();
    await showBookmarks();
    expect(chips().map((c) => c.textContent)).toEqual([expect.stringMatching(/^2 changes since /)]);
    expect(bookmarkRow("Harbour story").title).toMatch(/Click opens the page at the change/);
    await click(bookmarkRow("Harbour story"));
    expect(onOpenAtChange).toHaveBeenCalledWith(STORY);
    await click(bookmarkRow("Harbour story"), { altKey: true });
    await click(bookmarkRow("Other start"));
    expect(onOpen.mock.calls).toEqual([[STORY], [OTHER]]);
  });

  it("Cmd-click opens a row in a new tab as it is now, and Option-click keeps its meaning on a row with a chip but opens the others beside", async () => {
    await unseenChanges();
    const onOpenBackground = vi.fn(async (u: string) => u);
    const onOpenBeside = vi.fn();
    await act(async () => render(h(BookmarksPage, { onOpen, onOpenAtChange, onOpenBackground, onOpenBeside, viewer: viewerOf() }), root));
    await settle();
    expect(bookmarkRow("Harbour story").title).toMatch(/Option-click opens it as it is now\.\nCmd- or Ctrl-click opens it in a new tab behind this one\.$/);
    expect(bookmarkRow("Other start").title).toBe(`${OTHER}\nCmd- or Ctrl-click opens it in a new tab behind this one. Option-click opens it beside this tab.`);
    await click(bookmarkRow("Harbour story"), { altKey: true });
    expect(onOpen.mock.calls).toEqual([[STORY]]);
    expect(onOpenBeside).not.toHaveBeenCalled();
    await click(bookmarkRow("Other start"), { altKey: true });
    expect(onOpenBeside.mock.calls).toEqual([[OTHER]]);
    await click(bookmarkRow("Harbour story"), { metaKey: true });
    expect(onOpenBackground.mock.calls).toEqual([[STORY]]);
    expect(onOpenAtChange).not.toHaveBeenCalled();
    expect(onOpen.mock.calls).toEqual([[STORY]]);
  });

  it("retires only the displayed badge named by a confirmed reading-removal notification", async () => {
    t = new Date(2026, 11, 8, 10, 0).getTime();
    const scope = "project-badges";
    const reading = (url: string, before: string[], after: string[]) => ({
      url, profile: scope, pending: true as const,
      prev: { text: before.map(P).join("\n\n"), at: t - DAY, seen: t - DAY },
      latest: { text: after.map(P).join("\n\n"), at: t, seen: t },
    });
    const store = L.snapshots();
    const records = new Map([
      [STORY, reading(STORY, ["Alpha", "Bravo", "Charlie"], ["Alpha", "Delta", "Charlie"])],
      [OTHER, reading(OTHER, ["Mica", "Nacre"], ["Mica", "Nacre", "Onyx"])],
    ]);
    const read = vi.spyOn(store, "read").mockImplementation(async (url, profile) =>
      profile === scope ? records.get(url) : undefined);
    const deliver = async (profile: string | undefined) => {
      await act(() => {
        for (const listener of L.lookAgainListeners) listener.forgot?.((url, p) => url === STORY && p === profile);
      });
      await settle();
    };
    const badge = (row: HTMLElement) => row.querySelector(".hist-changes")?.textContent;
    try {
      await showBookmarks({ profile: scope });
      const story = bookmarkRow("Harbour story");
      const other = bookmarkRow("Other start");
      const storyCount = badge(story);
      const otherCount = badge(other);
      expect(storyCount).toMatch(/^2 changes since /);
      expect(otherCount).toMatch(/^1 change since /);
      expect(read.mock.calls).toHaveLength(2);
      expect(read.mock.calls).toContainEqual([STORY, scope]);
      expect(read.mock.calls).toContainEqual([OTHER, scope]);

      await deliver(undefined); // Same address in the Personal viewer, not this project's confirmed count.
      expect(badge(story)).toBe(storyCount);
      expect(badge(other)).toBe(otherCount);
      await deliver(scope);
      expect(bookmarkRow("Harbour story")).toBe(story);
      expect(bookmarkRow("Other start")).toBe(other);
      expect(badge(other)).toBe(otherCount);
      expect(read.mock.calls).toHaveLength(2);
      expect(onOpen).not.toHaveBeenCalled();
      expect(onOpenAtChange).not.toHaveBeenCalled();
      expect(badge(story)).toBeUndefined();
    } finally { read.mockRestore(); }
  });

  it("does not revive a tile badge from a read pending when its reading was removed", async () => {
    t = new Date(2026, 11, 8, 10, 0).getTime();
    const profile = "project-pending-badge";
    const viewer = viewerOf({ profile });
    const late = {
      url: STORY, profile, pending: true as const,
      prev: { text: [P("Alpha"), P("Bravo")].join("\n\n"), at: t - DAY, seen: t - DAY },
      latest: { text: [P("Alpha"), P("Delta")].join("\n\n"), at: t, seen: t },
    };
    let finish!: (value: typeof late) => void;
    const pending = new Promise<typeof late>((resolve) => { finish = resolve; });
    const read = vi.spyOn(L.snapshots(), "read").mockReturnValue(pending);
    try {
      const lookup = T.lookUpTileChanges([STORY], viewer);
      expect(read.mock.calls).toEqual([[STORY, profile]]);
      for (const listener of L.lookAgainListeners) listener.forgot?.((url, scope) => url === STORY && scope === profile);
      finish(late);
      await lookup;
      expect(T.tileChangeFor(STORY, viewer)).toBeUndefined();
      await T.lookUpTileChanges([STORY], viewer);
      expect(read.mock.calls).toEqual([[STORY, profile]]);
    } finally { read.mockRestore(); }
  });

  it("shows nothing and reads nothing in a private tab or with no way to open at the change", async () => {
    await unseenChanges();
    const read = vi.spyOn(L.snapshots(), "read");
    await showBookmarks({ private: true });
    expect(chips()).toEqual([]);
    render(null, root);
    await act(async () => render(h(BookmarksPage, { onOpen, viewer: viewerOf() }), root));
    await settle();
    expect(chips()).toEqual([]);
    expect(read).not.toHaveBeenCalled();
    await click(bookmarkRow("Harbour story"));
    expect(onOpen).toHaveBeenCalledWith(STORY);
  });
});

it("shares a pending local change lookup when the visible list updates", async () => {
  await unseenChanges();
  const store = L.snapshots();
  const originalRead = store.read.bind(store);
  let resume!: () => void;
  const hold = new Promise<void>(resolve => { resume = resolve; });
  const read = vi.spyOn(store, "read").mockImplementationOnce(async (...args) => {
    await hold;
    return originalRead(...args);
  });
  try {
    const first = T.lookUpTileChanges([STORY], viewerOf());
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    const second = T.lookUpTileChanges([STORY, OTHER], viewerOf());
    resume();
    await Promise.all([first, second]);
    expect(read.mock.calls.filter(([url]) => url === STORY)).toHaveLength(1);
    expect(T.tileChangeFor(STORY, viewerOf())).toBeTruthy();
  } finally { resume(); read.mockRestore(); }
});
