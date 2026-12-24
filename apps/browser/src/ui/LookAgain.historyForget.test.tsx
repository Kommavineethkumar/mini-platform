// @vitest-environment happy-dom
// Look again (Labs), forget one page from History: a row whose page Mini keeps text of has a button that forgets that text in the
// profile it was visited in, without opening the page. The first press asks under the row (it can't be undone, and unseen changes
// go too); Forget forgets, Cancel leaves it. The visit stays in History. Nothing shows, and the index is not read, with the switch
// off, in a private tab or for an Agent visit.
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

const forgetButton = (title: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="Forget what Mini kept of ${title}"]`);
const asked = () => root.querySelector<HTMLElement>(".la-hist-ask");
const askedCount = () => root.querySelectorAll(".la-hist-ask").length;
const button = (label: string) => must([...root.querySelectorAll<HTMLButtonElement>(".la-hist-ask button")].find((b) => b.textContent === label), label);
const rows = () => [...root.querySelectorAll<HTMLElement>(".hist-row .lnk .ti")].map((x) => x.textContent);

describe("forgetting a page from its History row", () => {
  it("asks first, names the unseen changes, and forgets only on Forget; the visit stays", async () => {
    await unseenChanges();
    await show();
    expect(chips()).toHaveLength(1);
    expect(forgetButton("Other start")).not.toBeNull();
    await click(must(forgetButton("Harbour story"), "forget button"));
    expect(asked()?.textContent).toContain("Forget the text Mini kept of this page? The visit stays in History. The 2 changes you haven't looked at yet will go too. This can't be undone.");
    expect(document.activeElement?.textContent).toBe("Cancel");
    expect(askedCount()).toBe(1);
    expect(forgetButton("Harbour story")).toBeNull();

    await click(button("Cancel"));
    expect(asked()).toBeNull();
    await settle();
    expect(document.activeElement).toBe(forgetButton("Harbour story"));
    expect(await L.snapshots().read(STORY)).toBeDefined();

    await click(must(forgetButton("Harbour story"), "forget button"));
    await click(button("Forget"));
    await settle();
    expect(await L.snapshots().read(STORY)).toBeUndefined();
    expect(await L.snapshots().read(OTHER)).toBeDefined();
    expect(chips()).toEqual([]);
    expect(forgetButton("Harbour story")).toBeNull();
    expect(root.querySelector('.la-hist-ask [role="status"]')?.textContent).toContain("Mini forgot the text it kept of this page.");
    expect(rows()).toEqual(expect.arrayContaining(["Harbour story", "Other start"]));
    expect(onOpen).not.toHaveBeenCalled();
    expect(onOpenAtChange).not.toHaveBeenCalled();
  });

  it("does not forget a newly reviewed page from the previous row’s confirmation", async () => {
    await unseenChanges();
    await show();
    await click(must(forgetButton("Harbour story")));
    const oldConfirm = button("Forget");
    const nextReview = must(forgetButton("Other start"));
    await act(() => {
      nextReview.click();
      oldConfirm.click();
    });
    await settle();
    expect(await L.snapshots().read(STORY)).toBeDefined();
    expect(await L.snapshots().read(OTHER)).toBeDefined();
    expect(H.historyForget.peek()).toMatchObject({ url: OTHER, state: "ask" });

    await click(button("Forget"));
    await settle();
    expect(await L.snapshots().read(OTHER)).toBeUndefined();
    expect(await L.snapshots().read(STORY)).toBeDefined();
  });

  it("does not move focus back into a Forget review after the user moves to another row", async () => {
    await unseenChanges();
    await show();
    const opener = must(forgetButton("Harbour story"));
    const other = must(forgetButton("Other start"));
    opener.focus();
    await act(async () => {
      opener.click();
      other.focus();
    });
    expect(asked()?.textContent).toContain("Forget the text Mini kept");
    expect(document.activeElement).toBe(other);
    expect(await L.snapshots().read(STORY)).toBeDefined();
    expect(await L.snapshots().read(OTHER)).toBeDefined();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("Escape leaves the question", async () => {
    await unseenChanges();
    await show();
    await click(must(forgetButton("Harbour story"), "forget button"));
    await act(async () => { button("Cancel").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(asked()).toBeNull();
    await settle();
    expect(document.activeElement).toBe(forgetButton("Harbour story"));
    expect(await L.snapshots().read(STORY)).toBeDefined();
  });

  it("a page visited twice asks under the row pressed only", async () => {
    await unseenChanges();
    allHistory.value = [
      { id: "v1", url: STORY, title: "Harbour story", visitedAt: Date.now() - 3000, by: "you" },
      { id: "v2", url: STORY, title: "Harbour story", visitedAt: Date.now() - 2000, by: "you" },
    ];
    await show();
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('button[aria-label="Forget what Mini kept of Harbour story"]')];
    expect(buttons).toHaveLength(2);
    await click(must(buttons[1], "second row's button"));
    expect(askedCount()).toBe(1);
    expect(forgetButton("Harbour story")).toBeNull();
    const second = must(root.querySelectorAll(".hist-row")[1], "second row");
    expect(second.nextElementSibling?.classList.contains("la-hist-ask")).toBe(true);
  });

  it("a page with nothing kept has no button", async () => {
    await unseenChanges();
    allHistory.value = [...allHistory.value, { url: "https://never.example/read", title: "Never read", visitedAt: Date.now(), by: "you" }];
    await show();
    expect(forgetButton("Never read")).toBeNull();
    expect(forgetButton("Harbour story")).not.toBeNull();
  });

  it("shows nothing and reads no index with the switch off, in a private tab, or for an Agent visit", async () => {
    await unseenChanges();
    const keys = vi.spyOn(L.snapshots(), "keptKeys");
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: false };
    await show();
    expect(forgetButton("Harbour story")).toBeNull();
    render(null, root);
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
    H.resetHistoryForTests();
    await show({ private: true });
    expect(forgetButton("Harbour story")).toBeNull();
    expect(keys).not.toHaveBeenCalled();
    render(null, root);
    H.resetHistoryForTests();
    allHistory.value = [{ url: STORY, title: "Harbour story", visitedAt: Date.now(), by: "agent" }];
    await show();
    expect(forgetButton("Harbour story")).toBeNull();
  });

  it("forgets nothing when the switch goes off between the question and Forget", async () => {
    await unseenChanges();
    await show();
    await click(must(forgetButton("Harbour story"), "forget button"));
    const f = H.historyForget.value;
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: false };
    await settle();
    H.historyForget.value = f;
    expect(await H.forgetHistoryRow(must(f), { private: false, agent: false })).toBe(false);
    expect(await L.snapshots().read(STORY)).toBeDefined();
  });

  it("forgets only the profile the row was visited in, and drops an open tab's chip for that page", async () => {
    t = new Date(2026, 11, 8, 10, 0).getTime();
    await visit("t2", STORY, P("Alpha"), P("Bravo"), P("Charlie"));
    setTab("t3", { url: "", profile: "project-k" });
    await visit("t3", STORY, P("Alpha"), P("Bravo"), P("Charlie"));
    t += DAY;
    await visit("t3", STORY, P("Alpha"), P("Delta"), P("Charlie"));
    expect(L.changeNotes.value.t3?.seen).toBe(false);
    allHistory.value = [
      { url: STORY, title: "Harbour story", visitedAt: Date.now() - 2000, by: "you" },
      { url: STORY, title: "Harbour in project", visitedAt: Date.now() - 1000, by: "you", profile: "project-k" },
    ];
    expect(await L.snapshots().read(STORY, "project-k")).toBeDefined();
    await show();
    await click(must(forgetButton("Harbour in project"), "forget button"));
    await click(button("Forget"));
    await settle();
    expect(await L.snapshots().read(STORY, "project-k")).toBeUndefined();
    expect(await L.snapshots().read(STORY)).toBeDefined();
    expect(L.changeNotes.value.t3).toBeUndefined();
    expect(forgetButton("Harbour story")).not.toBeNull();
  });
});
