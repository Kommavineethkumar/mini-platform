// @vitest-environment happy-dom
// Look again (Labs) in the address bar: a suggestion for a page whose kept reading holds changes not looked at yet wears
// "2 changes since Tue", and Enter or a click on it opens the page at the change (the diff and the marks). Nothing shows with the
// switch off, in a private tab, for a page with nothing unseen, or for a page on the never-store list; ⌥↵ still opens beside, plain.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { computed, signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type HistoryEntry, type Settings, type Tab, type TabsState } from "../core/types";
import type { SnapshotKv } from "../core/lookAgain";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const tabs = signal<TabsState>({ tabs: [], groups: [], activeId: null, rev: 0 });
const ready = signal(true);
const history = signal<HistoryEntry[]>([]);
const bookmarks = signal<unknown>({ items: [], folders: [] });
const searchChoice = computed(() => settings.value.customSearch ?? settings.value.searchEngine);
vi.mock("../state", () => ({ settings, searchChoice, tabs, ready, history, bookmarks }));
vi.mock("../mini", () => ({ mini: { kv: {} }, standalone: false, isVisible: () => true, viewInstance: () => "pane", viewId: () => "main", viewParams: () => ({}) }));
vi.mock("../tabActions", () => ({ useOcclusion: vi.fn() }));
vi.mock("./common", () => ({ SiteTile: () => null }));
vi.mock("./AskMarks", () => ({ TaskMarks: () => null }));

const { Omnibox } = await import("./Omnibox");
const L = await import("../lookAgain");
const R = await import("../lookAgainReload");
const B = await import("../lookAgainBar");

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
let marks: (string[] | null)[] = [];
const tabOf = (id: string) => must(tabs.value.tabs.find((x) => x.id === id), `tab ${id}`);
// The page answers two kinds of script (the reading and the marks); noteLoaded's type names only the reading's answer.
const pageOf = (id: string) => (async (script: string): Promise<unknown> => {
  if (!script.includes("mini-look-again")) return { url: tabOf(id).url, html: pageHtml, shadow: false };
  const passages = JSON.parse(must(/var P=(.*?),I=(\d+);/.exec(script), "passages")[1]) as string[] | null;
  marks.push(passages);
  return passages ? { ok: true, found: passages.map(() => true), count: passages.length, index: 0, how: "highlight" } : { ok: true, found: [], count: 0, index: 0, how: "none" };
}) as Parameters<typeof L.noteLoaded>[1];

let t = 0;
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
const setTab = (id: string, patch: Partial<Tab>) => {
  const cur = tabs.value.tabs;
  const has = cur.some((x) => x.id === id);
  const next = has ? cur.map((x) => (x.id === id ? { ...x, ...patch } : x)) : [...cur, { id, url: "", title: "Tab", private: false, agent: false, ...patch } as Tab];
  tabs.value = { ...tabs.value, tabs: next, rev: tabs.value.rev + 1 };
};
/** The tab loads `url` with these paragraphs and Look again reads it. */
const visit = async (id: string, url: string, ...ps: string[]) => {
  setTab(id, { url });
  pageHtml = html(...ps);
  L.noteLoaded(id, pageOf(id), 0);
  await settle();
};
/** Story read on Tuesday, then read again on Wednesday with two changes the person has not looked at. */
const unseenChanges = async (id = "t1") => {
  t = new Date(2026, 11, 8, 10, 0).getTime();
  await visit(id, STORY, P("Alpha"), P("Bravo"), P("Charlie"));
  t += DAY;
  await visit(id, STORY, P("Alpha"), P("Delta"), P("Charlie"));
  expect(L.changeNotes.value[id]?.seen).toBe(false);
};

let root: HTMLDivElement;
const onGo = vi.fn();
const onBeside = vi.fn();
const onSwitch = vi.fn();
const show = async (tabId = "t1") => {
  await act(async () => render(h(Omnibox, { tab: tabOf(tabId), onGo, onBeside, onAsk: () => {}, onSwitch, onSite: () => {} }), root));
};
const input = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Address and search"]'), "address field");
const type = async (text: string) => {
  await act(async () => { input().focus(); });
  await act(async () => { input().value = text; input().dispatchEvent(new Event("input", { bubbles: true })); });
  // The list follows the field at most every 80 ms (ui/Omnibox.tsx): wait it out, then for the local reads.
  await act(async () => { await new Promise((r) => setTimeout(r, 100)); });
  await settle();
};
const key = async (k: string, init: KeyboardEventInit = {}) => { await act(async () => { input().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, ...init })); }); };
const chips = () => [...root.querySelectorAll<HTMLElement>(".omni-changes")];
const foot = () => root.querySelector(".sug-foot")?.textContent ?? "";

beforeEach(async () => {
  root = document.createElement("div"); document.body.append(root);
  L.resetSnapshotsForTests(memKv(), () => t);
  B.resetBarForTests();
  settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
  tabs.value = { tabs: [], groups: [], activeId: "t1", rev: 1 };
  setTab("t1", { url: OTHER });
  history.value = [{ url: STORY, title: "Harbour story", visitedAt: Date.now() - 1000, by: "you" } as HistoryEntry];
  pageHtml = ""; marks = [];
  onGo.mockClear(); onBeside.mockClear(); onSwitch.mockClear();
});
afterEach(() => { render(null, root); root.remove(); });

describe("the address bar's change counts", () => {
  it("a history row whose page holds unseen changes wears the count, and Enter opens it at the change", async () => {
    await unseenChanges();
    await visit("t1", OTHER, P("Somewhere"), P("Else"));
    await show();
    await type("harbour");
    expect(chips().map((c) => c.textContent)).toEqual([expect.stringMatching(/^2 changes since /)]);
    expect(must(chips()[0], "chip").title).toMatch(/^Changed since .*: 1 paragraph added, 1 removed\. Enter opens the page at the change\.$/);
    expect(foot()).toContain("open at the change");
    await key("Enter");
    expect(onGo).toHaveBeenCalledWith(STORY, true);
  });

  it("words the top row does not start with search on Enter, so the footer does not promise the change until the row is picked", async () => {
    await unseenChanges();
    await visit("t1", OTHER, P("Somewhere"), P("Else"));
    await show();
    await type("story");
    expect(chips().map((c) => c.textContent)).toEqual([expect.stringMatching(/^2 changes since /)]);
    expect(foot()).not.toContain("open at the change");
    await key("Enter");
    expect(onGo).not.toHaveBeenCalledWith(STORY, true);
    expect(onGo).toHaveBeenCalledTimes(1);
  });

  it("⌥↵ opens the page beside, plain", async () => {
    await unseenChanges();
    await visit("t1", OTHER, P("Somewhere"), P("Else"));
    await show();
    await type("harbour");
    await key("Enter", { altKey: true });
    expect(onBeside).toHaveBeenCalledWith(STORY);
    expect(onGo).not.toHaveBeenCalled();
  });

  it("a page whose changes were looked at wears nothing, and Enter only goes", async () => {
    await unseenChanges();
    L.acknowledgeChanges("t1");
    await settle();
    await visit("t1", OTHER, P("Somewhere"), P("Else"));
    await show();
    await type("harbour");
    expect(chips()).toEqual([]);
    expect(foot()).not.toContain("open at the change");
    await key("Enter");
    expect(onGo).toHaveBeenCalledWith(STORY);
  });

  it("shows nothing with the switch off or from a private tab", async () => {
    await unseenChanges();
    await visit("t1", OTHER, P("Somewhere"), P("Else"));
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: false };
    await show();
    await type("harbour");
    expect(chips()).toEqual([]);
  });

  it("a private tab's field never looks anything up", async () => {
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
    await unseenChanges();
    const read = vi.spyOn(L.snapshots(), "read");
    setTab("p1", { url: OTHER, private: true });
    await show("p1");
    await type("harbour");
    expect(chips()).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });

  it("an open tab's row wears its own unseen note, and Enter switches to it at the change", async () => {
    await unseenChanges("t2");
    setTab("t2", { title: "Harbour story" });
    await show("t1");
    await type("harbour");
    expect(chips().map((c) => c.textContent)).toEqual([expect.stringMatching(/^2 changes since /)]);
    await key("Enter");
    expect(onSwitch).toHaveBeenCalledWith("t2", true);
    expect(B.showTabChanges("t2")).toBe(true);
    expect(L.changePanel.value).toBe("t2");
    // Once every change has been seen there is nothing left to show.
    L.acknowledgeChanges("t2");
    expect(B.showTabChanges("t2")).toBe(false);
  });
});

describe("the same counts for the shell's top band", () => {
  const ROWS = [
    { kind: "history", url: STORY },
    { kind: "search", url: `${STORY}?q=harbour` },
    { kind: "history", url: OTHER },
  ];

  it("gives the rows whose page holds unseen changes their count, by index", async () => {
    await unseenChanges();
    const out = await B.bandRowChanges(ROWS, tabOf("t1"));
    expect([...out.keys()]).toEqual([0]);
    expect(out.get(0)).toEqual({ since: expect.any(Number), added: 1, removed: 1, changed: 0, unseen: 2 });
  });

  it("gives nothing with the switch off, and reads nothing", async () => {
    await unseenChanges();
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: false };
    const read = vi.spyOn(L.snapshots(), "read");
    expect((await B.bandRowChanges(ROWS, tabOf("t1"))).size).toBe(0);
    expect(read).not.toHaveBeenCalled();
  });

  it("gives nothing from a private tab or the Agent's, and reads nothing", async () => {
    await unseenChanges();
    const read = vi.spyOn(L.snapshots(), "read");
    setTab("p1", { url: OTHER, private: true });
    setTab("a1", { url: OTHER, agent: true });
    expect((await B.bandRowChanges(ROWS, tabOf("p1"))).size).toBe(0);
    expect((await B.bandRowChanges(ROWS, tabOf("a1"))).size).toBe(0);
    expect((await B.bandRowChanges(ROWS, null)).size).toBe(0);
    expect(read).not.toHaveBeenCalled();
  });

  it("an open tab's row wears that tab's own unseen note", async () => {
    await unseenChanges("t2");
    setTab("t1", { url: OTHER });
    const out = await B.bandRowChanges([{ kind: "tab", url: STORY, tabId: "t2" }], tabOf("t1"));
    expect(out.get(0)).toEqual({ since: expect.any(Number), added: 1, removed: 1, changed: 0, unseen: 2 });
  });

  it("a read that fails leaves the row plain instead of failing the rows", async () => {
    await unseenChanges();
    vi.spyOn(L.snapshots(), "read").mockRejectedValue(new Error("storage is gone"));
    expect((await B.bandRowChanges(ROWS, tabOf("t1"))).size).toBe(0);
  });
});

describe("opening at the change", () => {
  const go = (id: string, ...ps: string[]) => vi.fn(async () => {
    setTab(id, { url: STORY });
    pageHtml = html(...ps);
    setTimeout(() => L.noteLoaded(id, pageOf(id), 0), 1);
  });

  it("loads the page, then opens the diff and marks the changes", async () => {
    await unseenChanges();
    await visit("t1", OTHER, P("Somewhere"), P("Else"));
    t += 1000;
    const g = go("t1", P("Alpha"), P("Delta"), P("Charlie"));
    await act(async () => { await R.openAtChange("t1", STORY, g); });
    await settle();
    expect(g).toHaveBeenCalledTimes(1);
    expect(L.changePanel.value).toBe("t1");
    // The first mark is seen; the rest wait for the panel's rows or the next steps.
    expect(L.changeNotes.value.t1?.seenIds).toHaveLength(1);
    expect(marks.some((m) => !!m?.some((p) => p.includes("Delta")))).toBe(true);
    expect(L.lookingAgain.value).toBeNull();
  });

  it("says nothing changed when the page went back to what the person saw", async () => {
    await unseenChanges();
    await visit("t1", OTHER, P("Somewhere"), P("Else"));
    const g = go("t1", P("Alpha"), P("Bravo"), P("Charlie"));
    await act(async () => { await R.openAtChange("t1", STORY, g); });
    await settle();
    expect(L.changePanel.value).toBeNull();
    expect(L.lookingAgain.value?.state).toBe("same");
  });

  it("is only the navigation with the switch off or nothing kept", async () => {
    const g = go("t1", P("Alpha"));
    await act(async () => { await R.openAtChange("t1", STORY, g); });
    expect(g).toHaveBeenCalledTimes(1);
    expect(L.lookingAgain.value).toBeNull();
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: false };
    const g2 = go("t1", P("Alpha"));
    await act(async () => { await R.openAtChange("t1", STORY, g2); });
    expect(g2).toHaveBeenCalledTimes(1);
    expect(L.lookingAgain.value).toBeNull();
  });

  it.each([true, false])("keeps a newer navigation when the old suggestion's baseline returns (found: %s)", async found => {
    await unseenChanges();
    await visit("t1", OTHER, P("Somewhere"), P("Else"));
    const store = L.snapshots();
    const readCurrent = store.read.bind(store);
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    const read = vi.spyOn(store, "read").mockImplementationOnce(async (...args) => {
      await hold;
      return found ? readCurrent(...args) : undefined;
    });
    const g = go("t1", P("Alpha"), P("Delta"), P("Charlie"));
    const newer = "https://other.example/replacement";
    try {
      const pending = R.openAtChange("t1", STORY, g);
      await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
      setTab("t1", { url: newer });
      release();
      await pending;
      expect(g).not.toHaveBeenCalled();
      expect(tabOf("t1").url).toBe(newer);
      expect(L.lookingAgain.value).toBeNull();
    } finally { release(); read.mockRestore(); }
  });

  it("honors the newer reviewed destination when both Look Again reads are pending", async () => {
    await unseenChanges();
    await visit("t1", OTHER, P("Somewhere"), P("Else"));
    const newer = "https://elsewhere.fixture.invalid/newer";
    const navigateOld = vi.fn(async () => { setTab("t1", { url: STORY }); });
    const navigateNew = vi.fn(async () => { setTab("t1", { url: newer }); });
    let releaseOld!: () => void, releaseNew!: () => void;
    const a = new Promise<void>(resolve => { releaseOld = resolve; });
    const b = new Promise<void>(resolve => { releaseNew = resolve; });
    const read = vi.spyOn(L.snapshots(), "read")
      .mockImplementationOnce(async () => { await a; return undefined; })
      .mockImplementationOnce(async () => { await b; return undefined; });
    try {
      const old = R.openAtChange("t1", STORY, navigateOld);
      const latest = R.openAtChange("t1", newer, navigateNew);
      expect(read.mock.calls.map(([url]) => url)).toEqual([STORY, newer]);

      releaseOld();
      await old;
      expect(navigateOld).not.toHaveBeenCalled();
      expect(tabOf("t1").url).toBe(OTHER);

      releaseNew();
      await latest;
      expect(navigateNew).toHaveBeenCalledExactlyOnceWith();
      expect(tabOf("t1").url).toBe(newer);
      expect(L.lookingAgain.value).toBeNull();
    } finally { releaseOld(); releaseNew(); read.mockRestore(); }
  });

  it("a navigation that fails rejects and leaves nothing behind", async () => {
    await unseenChanges();
    await visit("t1", OTHER, P("Somewhere"), P("Else"));
    await expect(R.openAtChange("t1", STORY, async () => { throw new Error("no"); })).rejects.toThrow("no");
    expect(L.lookingAgain.value).toBeNull();
  });
});
