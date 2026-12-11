// @vitest-environment happy-dom
// Look again (Labs): kept page text goes with its history. When the Browser's history list no longer has a visit to a kept page
// (deleted in Settings, aged out by the host's retention), the text and the chips built on it go at start-up, when the switch goes
// on and when the Browser comes back to the front; a page read in the last minute is asked about again a minute later.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import type { SnapshotKv } from "./core/lookAgain";
import { HISTORY_TIE_GRACE_MS } from "./core/lookAgainHistoryTie";
import { DEFAULT_SETTINGS, KV, type HistoryEntry, type Settings, type TabsState } from "./core/types";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const tabs = signal<TabsState>({ tabs: [], groups: [], activeId: null, rev: 0 });
const ready = signal(false);
vi.mock("./state", () => ({ settings, tabs, ready }));
const handlers = new Map<string, (v: unknown) => void>();
vi.mock("./mini", () => ({ mini: { kv: {}, on: (type: string, cb: (v: unknown) => void) => { handlers.set(type, cb); return () => handlers.delete(type); } } }));

const L = await import("./lookAgain");

function memKv() {
  const m = new Map<string, unknown>();
  const kv: SnapshotKv & { m: Map<string, unknown> } = {
    m,
    async get<T>(k: string) { return (m.has(k) ? JSON.parse(JSON.stringify(m.get(k))) : undefined) as T | undefined; },
    async set(k, v) { m.set(k, JSON.parse(JSON.stringify(v))); },
    async delete(k) { m.delete(k); },
    async list(prefix = "") { return [...m.keys()].filter((k) => k.startsWith(prefix)); },
  };
  return kv;
}

const text = "One two three four five six seven eight nine ten. ".repeat(6);
const visit = (url: string, over: Partial<HistoryEntry> = {}): HistoryEntry => ({ url, title: "", visitedAt: 1, by: "you", ...over });
const note = (url: string) => ({ url, since: 1, at: 2, added: 1, removed: 0, changed: 0, entries: [], seen: false });

let kv: ReturnType<typeof memKv>;
let t = 0;
const lab = (on: boolean) => { settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: on }; };
const kept = async (url: string, profile?: string) => !!(await L.snapshots().read(url, profile));

beforeEach(() => {
  vi.useFakeTimers();
  t = 10_000_000;
  kv = memKv();
  L.resetSnapshotsForTests(kv, () => t);
  handlers.clear();
  ready.value = false;
  lab(true);
  tabs.value = { tabs: [], groups: [], activeId: null, rev: 1 };
});
afterEach(() => { vi.useRealTimers(); });

async function keep(...pages: [string, string?][]) {
  for (const [url, profile] of pages) await L.snapshots().record({ url, text, ...(profile ? { profile } : {}) });
}

describe("tieToHistory", () => {
  it("forgets a kept page whose visits were deleted, and keeps one History still has", async () => {
    await keep(["https://kept.example/"], ["https://gone.example/"]);
    await kv.set(KV.history, [visit("https://kept.example/#top")]);
    t += HISTORY_TIE_GRACE_MS + 1;
    expect(await L.tieToHistory(() => t)).toBe(1);
    expect(await kept("https://kept.example/")).toBe(true);
    expect(await kept("https://gone.example/")).toBe(false);
  });

  it("goes by profile: a visit in another profile does not keep the page", async () => {
    await keep(["https://docs.example/", "project-acme"], ["https://docs.example/"]);
    await kv.set(KV.history, [visit("https://docs.example/")]);
    t += HISTORY_TIE_GRACE_MS + 1;
    await L.tieToHistory(() => t);
    expect(await kept("https://docs.example/")).toBe(true);
    expect(await kept("https://docs.example/", "project-acme")).toBe(false);
  });

  it("forgets nothing while the history list can't be read", async () => {
    await keep(["https://a.example/"]);
    t += HISTORY_TIE_GRACE_MS + 1;
    expect(await L.tieToHistory(() => t)).toBe(0);
    expect(await kept("https://a.example/")).toBe(true);
  });

  it("takes the page's chip and Look again offer with it", async () => {
    await keep(["https://gone.example/"]);
    L.changeNotes.value = { t1: note("https://gone.example/"), t2: note("https://kept.example/") };
    await kv.set(KV.history, []);
    t += HISTORY_TIE_GRACE_MS + 1;
    await L.tieToHistory(() => t);
    expect(Object.keys(L.changeNotes.value)).toEqual(["t2"]);
  });

  it("asks again a minute later about a page read just now", async () => {
    await keep(["https://new.example/"]);
    await kv.set(KV.history, []);
    expect(await L.tieToHistory(() => t)).toBe(0);
    expect(await kept("https://new.example/")).toBe(true);
    t += HISTORY_TIE_GRACE_MS + 1;
    await vi.advanceTimersByTimeAsync(HISTORY_TIE_GRACE_MS);
    expect(await kept("https://new.example/")).toBe(false);
  });
});

describe("a partial clear in Settings", () => {
  const url = "https://news.example/story";
  const day = 24 * 3_600_000;
  const article = `<!doctype html><html><body><article>${Array.from({ length: 3 }, (_, i) => `<p>Paragraph ${i} ${"lorem ipsum dolor sit amet ".repeat(4)}</p>`).join("")}</article></body></html>`;
  const evaluate = async () => ({ url, html: article });
  const open = () => { tabs.value = { tabs: [{ id: "t1", url, title: "Story", private: false, agent: false } as TabsState["tabs"][number]], groups: [], activeId: "t1", rev: 2 }; };

  it("forgets a page read during the deleted time, though History keeps an older visit to it", async () => {
    open();
    vi.setSystemTime(t);
    await kv.set(KV.history, [visit(url, { visitedAt: t - day }), visit("https://other.example/", { visitedAt: t - 5_000 }), visit(url, { visitedAt: t - 3_000 })]);
    expect(await L.readAndKeep("t1", url, evaluate)).toBe(true);
    // Delete browsing data, last hour: the recent visits go, yesterday's stays.
    await kv.set(KV.history, [visit(url, { visitedAt: t - day })]);
    expect(await L.tieToHistory(() => t)).toBe(1);
    expect(await kept(url)).toBe(false);
  });

  it("keeps a page whose reading's visit is still there", async () => {
    open();
    vi.setSystemTime(t);
    await kv.set(KV.history, [visit(url, { visitedAt: t - day }), visit(url, { visitedAt: t - 3_000 })]);
    expect(await L.readAndKeep("t1", url, evaluate)).toBe(true);
    t += HISTORY_TIE_GRACE_MS + 1;
    expect(await L.tieToHistory(() => t)).toBe(0);
    expect(await kept(url)).toBe(true);
  });

  it("keeps a page reloaded without a new visit when the clear leaves the visit it belongs to", async () => {
    open();
    vi.setSystemTime(t);
    await kv.set(KV.history, [visit(url, { visitedAt: t - day })]);
    expect(await L.readAndKeep("t1", url, evaluate)).toBe(true);
    t += HISTORY_TIE_GRACE_MS + 1;
    expect(await L.tieToHistory(() => t)).toBe(0);
    expect(await kept(url)).toBe(true);
  });
});

describe("when it runs", () => {
  it("runs once the Browser is ready with the switch on, and again when it comes back to the front", async () => {
    await keep(["https://a.example/"], ["https://b.example/"]);
    await kv.set(KV.history, [visit("https://a.example/"), visit("https://b.example/")]);
    t += HISTORY_TIE_GRACE_MS + 1;
    vi.setSystemTime(t);
    const stop = L.startLookAgain();
    ready.value = true;
    await vi.advanceTimersByTimeAsync(0);
    expect(await kept("https://a.example/")).toBe(true);

    // History deleted in Settings while the Browser was behind.
    await kv.set(KV.history, [visit("https://a.example/")]);
    t += L.TIE_EVERY_MS + 1;
    vi.setSystemTime(t);
    handlers.get("visibility")?.(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(await kept("https://b.example/")).toBe(false);
    expect(await kept("https://a.example/")).toBe(true);

    // Focus also counts, but not more often than every TIE_EVERY_MS.
    await kv.set(KV.history, []);
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(0);
    expect(await kept("https://a.example/")).toBe(true);
    t += L.TIE_EVERY_MS + 1;
    vi.setSystemTime(t);
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(0);
    expect(await kept("https://a.example/")).toBe(false);
    stop();
  });

  it("does not run with the switch off", async () => {
    lab(false);
    const stop = L.startLookAgain();
    ready.value = true;
    await vi.advanceTimersByTimeAsync(0);
    const get = vi.spyOn(kv, "get");
    handlers.get("visibility")?.(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(get).not.toHaveBeenCalledWith(KV.history);
    stop();
  });
});
