// @vitest-environment happy-dom
// Look again (Labs), forget one page from the Bookmarks page, and every list dropping what it shows the moment kept text goes.
// A bookmark whose page Mini keeps text of, in the profile of the tab the list is shown in, gets the History row's button: the first
// press asks under the row (it can't be undone, unseen changes go too, the bookmark stays), Forget forgets, Cancel leaves it. When a
// page is forgotten anywhere else (the site panel, History, another Browser view), History's and Bookmarks' buttons and chips for it
// go at once, and an open question for it says it was forgotten. Nothing shows, and the index is not read, with the switch off or in
// a private or Agent tab.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type HistoryEntry, type Settings, type Tab, type TabsState } from "../core/types";
import { createSnapshotStore, type SnapshotKv } from "../core/lookAgain";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const tabs = signal<TabsState>({ tabs: [], groups: [], activeId: null, rev: 0 });
const ready = signal(true);
const history = signal<HistoryEntry[]>([]);
const allHistory = signal<HistoryEntry[]>([]);
const bookmarks = signal<{ items: { id: string; url: string; title: string; folder?: string }[]; folders: { id: string; name: string }[] }>({ items: [], folders: [] });
vi.mock("../state", () => ({
  settings, tabs, ready, history, allHistory, bookmarks, bm: () => bookmarks.value,
  clearHistory: async () => true, loadHostHistory: async () => {}, mutateBookmarks: async () => {}, uid: (p: string) => `${p}1`,
}));
vi.mock("../mini", () => ({ mini: { kv: { get: async () => true, set: async () => {} } } }));
vi.mock("./common", () => ({ SiteTile: () => null, SiteBadge: () => null }));

const { BookmarksPage, HistoryPage } = await import("./Pages");
const L = await import("../lookAgain");
const H = await import("../lookAgainHistory");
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
let kv: SnapshotKv;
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
const showBookmarks = async (viewer: Partial<Tab> = {}) => {
  await act(async () => render(h(BookmarksPage, { onOpen, onOpenAtChange, viewer: viewerOf(viewer) }), root));
  await settle();
};
const showHistory = async () => {
  await act(async () => render(h(HistoryPage, { onOpen, onOpenAtChange, viewer: { private: false, agent: false } }), root));
  await settle();
};
const chips = () => [...root.querySelectorAll<HTMLElement>(".hist-changes")];
const forgetButton = (title: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="Forget what Mini kept of ${title}"]`);
const asked = () => root.querySelector<HTMLElement>(".la-hist-ask");
const button = (label: string) => must([...root.querySelectorAll<HTMLButtonElement>(".la-hist-ask button")].find((b) => b.textContent === label), label);
const click = async (b: HTMLElement, init: MouseEventInit = {}) => { await act(async () => { b.dispatchEvent(new MouseEvent("click", { bubbles: true, ...init })); }); };

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  kv = memKv();
  L.resetSnapshotsForTests(kv, () => t);
  H.resetHistoryForTests();
  T.resetTilesForTests();
  L.neverHosts.value = [];
  settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
  tabs.value = { tabs: [], groups: [], activeId: "t1", rev: 1 };
  bookmarks.value = {
    items: [{ id: "b1", url: STORY, title: "Harbour story" }, { id: "b2", url: OTHER, title: "Other start" }, { id: "b3", url: "https://never.example/read", title: "Never read" }],
    folders: [],
  };
  allHistory.value = [
    { url: STORY, title: "Harbour story", visitedAt: Date.now() - 2000, by: "you" },
    { url: OTHER, title: "Other start", visitedAt: Date.now() - 1000, by: "you" },
  ];
  pageHtml = "";
  onOpen.mockClear(); onOpenAtChange.mockClear();
});
afterEach(() => { render(null, root); root.remove(); });

describe("forgetting a page from its Bookmarks row", () => {
  it("asks first, names the unseen changes, forgets only on Forget, and the bookmark stays", async () => {
    await unseenChanges();
    await showBookmarks();
    expect(chips()).toHaveLength(1);
    expect(forgetButton("Other start")).not.toBeNull();
    expect(forgetButton("Never read")).toBeNull();
    expect(must(forgetButton("Harbour story"), "button").title).toBe("Mini forgets the text it kept of this page. The bookmark stays.");

    await click(must(forgetButton("Harbour story"), "forget button"));
    expect(asked()?.textContent).toContain("Forget the text Mini kept of this page? The bookmark stays. The 2 changes you haven't looked at yet will go too. This can't be undone.");
    expect(asked()?.classList.contains("la-hist-ask-tile")).toBe(true);
    expect(document.activeElement?.textContent).toBe("Cancel");
    await click(button("Cancel"));
    expect(asked()).toBeNull();
    expect(await L.snapshots().read(STORY)).toBeDefined();

    await click(must(forgetButton("Harbour story"), "forget button"));
    await click(button("Forget"));
    await settle();
    expect(await L.snapshots().read(STORY)).toBeUndefined();
    expect(await L.snapshots().read(OTHER)).toBeDefined();
    expect(chips()).toEqual([]);
    expect(forgetButton("Harbour story")).toBeNull();
    expect(root.querySelector(".la-hist-ask [role=\"status\"]")?.textContent).toContain("Mini forgot the text it kept of this page.");
    expect(bookmarks.value.items.map((x) => x.title)).toContain("Harbour story");
    expect(onOpen).not.toHaveBeenCalled();
    expect(onOpenAtChange).not.toHaveBeenCalled();
  });

  it("forgets only in the profile of the tab the list is shown in", async () => {
    t = new Date(2026, 11, 8, 10, 0).getTime();
    await visit("t2", STORY, P("Alpha"), P("Bravo"), P("Charlie"));
    setTab("t3", { url: "", profile: "project-k" });
    await visit("t3", STORY, P("Alpha"), P("Bravo"), P("Charlie"));
    await showBookmarks({ profile: "project-k" });
    expect(forgetButton("Other start")).toBeNull();
    await click(must(forgetButton("Harbour story"), "forget button"));
    expect(asked()?.textContent).not.toContain("haven't looked at");
    await click(button("Forget"));
    await settle();
    expect(await L.snapshots().read(STORY, "project-k")).toBeUndefined();
    expect(await L.snapshots().read(STORY)).toBeDefined();
  });

  it("shows nothing and reads no index with the switch off, or in a private or Agent tab", async () => {
    await unseenChanges();
    const keys = vi.spyOn(L.snapshots(), "keptKeys");
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: false };
    await showBookmarks();
    expect(forgetButton("Harbour story")).toBeNull();
    render(null, root);
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
    await showBookmarks({ private: true });
    expect(forgetButton("Harbour story")).toBeNull();
    render(null, root);
    await showBookmarks({ agent: true });
    expect(forgetButton("Harbour story")).toBeNull();
    expect(keys).not.toHaveBeenCalled();
  });
});

describe("a page forgotten elsewhere leaves every list at once", () => {
  it("History drops the row's chip and button when the site panel forgets the page", async () => {
    await unseenChanges();
    await showHistory();
    expect(chips()).toHaveLength(1);
    expect(forgetButton("Harbour story")).not.toBeNull();
    await act(async () => { await L.snapshots().forgetPage(STORY); });
    await settle();
    expect(chips()).toEqual([]);
    expect(forgetButton("Harbour story")).toBeNull();
    expect(forgetButton("Other start")).not.toBeNull();
  });

  it("an open question for a page forgotten meanwhile says it was forgotten, and Forget all clears every button", async () => {
    await unseenChanges();
    await showHistory();
    await click(must(forgetButton("Harbour story"), "forget button"));
    expect(asked()?.textContent).toContain("Forget the text Mini kept of this page?");
    await act(async () => { await L.snapshots().forgetPage(STORY); });
    await settle();
    expect(root.querySelector(".la-hist-ask [role=\"status\"]")?.textContent).toContain("Mini forgot the text it kept of this page.");
    expect(root.querySelector(".la-hist-ask button")).toBeNull();
    await act(async () => { await L.snapshots().forgetAll(); });
    await settle();
    expect(forgetButton("Other start")).toBeNull();
  });

  it("Bookmarks drops the chip and button when another Browser view forgets the page", async () => {
    await unseenChanges();
    await L.syncKeptFromElsewhere();
    await showBookmarks();
    expect(chips()).toHaveLength(1);
    expect(forgetButton("Harbour story")).not.toBeNull();
    // The other view: its own store over the same storage. The host's word that storage changed runs the sync.
    const other = createSnapshotStore({ kv, enabled: () => true, now: () => t });
    await other.forgetPage(STORY);
    await act(async () => { await L.syncKeptFromElsewhere(); });
    await settle();
    expect(chips()).toEqual([]);
    expect(forgetButton("Harbour story")).toBeNull();
    expect(forgetButton("Other start")).not.toBeNull();
  });
});
