// Look again (Labs), "Forget this page": what Mini kept of the tab's page goes, in the tab's profile only, with its chip and the
// Look again offer; nothing more of this visit is kept (the reading after the load, one under way, the reading on leaving); the
// next load keeps it afresh. Never for a private or Agent tab, or with the switch off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import type { SnapshotKv } from "./core/lookAgain";
import { DEFAULT_SETTINGS, type Settings, type Tab, type TabsState } from "./core/types";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const tabs = signal<TabsState>({ tabs: [], groups: [], activeId: null, rev: 0 });
const ready = signal(false);
vi.mock("./state", () => ({ settings, tabs, ready }));
vi.mock("./mini", () => ({ mini: { kv: {} } }));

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

const URL1 = "https://news.example/story";
const tab = (over: Partial<Tab> = {}): Tab => ({ id: "t1", url: URL1, title: "Story", private: false, agent: false, ...over } as Tab);
const para = (i: number, w: string) => `<p>Paragraph ${i} ${w} ${"lorem ipsum dolor sit amet ".repeat(4)}</p>`;
const article = (w: string, n = 3) => `<!doctype html><html><body><article>${Array.from({ length: n }, (_, i) => para(i, w)).join("")}</article></body></html>`;
const page = (w = "first", n = 3) => vi.fn(async (_s: string) => ({ url: URL1, html: article(w, n) }));

let kv: ReturnType<typeof memKv>;
const flush = async () => { await vi.runAllTimersAsync(); };
const lab = (on: boolean) => { settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: on }; };

beforeEach(() => {
  vi.useFakeTimers();
  kv = memKv();
  L.resetSnapshotsForTests(kv);
  lab(true);
  tabs.value = { tabs: [tab()], groups: [], activeId: "t1", rev: 1 };
});
afterEach(() => { vi.useRealTimers(); });

describe("forgetting one page", () => {
  it("forgets the page in the tab's profile only, with its chip and the Look again offer", async () => {
    await L.snapshots().record({ url: URL1, text: "the personal copy" });
    await L.snapshots().record({ url: URL1, profile: "project-work", text: "the work copy" });
    await L.snapshots().record({ url: "https://news.example/other", text: "another page" });
    L.noteLoaded("t1", page("first"), 10);
    await flush();
    L.noteLoaded("t1", page("second"), 10);
    await flush();
    expect(L.changeNotes.value.t1).toBeDefined();
    expect(L.hasKeptReading(tabs.value.tabs[0])).toBe(true);

    expect(await L.forgetKeptPage("t1")).toBe(true);
    expect(await L.snapshots().read(URL1)).toBeUndefined();
    expect(L.changeNotes.value.t1).toBeUndefined();
    expect(L.hasKeptReading(tabs.value.tabs[0])).toBe(false);
    expect((await L.snapshots().read(URL1, "project-work"))?.latest.text).toBe("the work copy");
    expect(await L.snapshots().read("https://news.example/other")).toBeDefined();
    // Nothing was kept: false, and it still does no harm.
    expect(await L.forgetKeptPage("t1")).toBe(false);
  });

  it("keeps nothing more of this visit, then keeps the page afresh from its next load", async () => {
    const first = page("first");
    L.noteLoaded("t1", first, 10);
    await flush();
    expect(await L.forgetKeptPage("t1")).toBe(true);
    // Leaving the page reads nothing back in.
    expect(await L.readOnLeave("t1")).toBe(false);
    expect(await L.snapshots().read(URL1)).toBeUndefined();
    // The next load is kept as a new first reading: no change to show.
    L.noteLoaded("t1", page("second"), 10);
    await flush();
    const s = await L.snapshots().read(URL1);
    expect(s?.latest.text).toContain("second");
    expect(s?.prev).toBeUndefined();
    expect(L.changeNotes.value.t1).toBeUndefined();
  });

  it("cancels the reading that waits after the load", async () => {
    await L.snapshots().record({ url: URL1, text: "kept before" });
    const evaluate = page("now");
    L.noteLoaded("t1", evaluate, 2500);
    expect(await L.forgetKeptPage("t1")).toBe(true);
    await flush();
    expect(evaluate).not.toHaveBeenCalled();
    expect(await L.snapshots().read(URL1)).toBeUndefined();
  });

  it("drops a reading that was under way when the page was forgotten", async () => {
    await L.snapshots().record({ url: URL1, text: "kept before" });
    let answer: (v: { url: string; html: string }) => void = () => {};
    const evaluate = vi.fn((_s: string) => new Promise<{ url: string; html: string }>((r) => { answer = r; }));
    L.noteLoaded("t1", evaluate, 10);
    await vi.advanceTimersByTimeAsync(20);
    expect(evaluate).toHaveBeenCalledTimes(1);
    expect(await L.forgetKeptPage("t1")).toBe(true);
    answer({ url: URL1, html: article("late") });
    await flush();
    expect(await L.snapshots().read(URL1)).toBeUndefined();
    expect(L.changeNotes.value.t1).toBeUndefined();
  });

  it("stops a Look again that waits for this load's reading", async () => {
    L.noteLoaded("t1", page("first"), 10);
    await flush();
    const waiting = L.nextRead("t1");
    L.noteLoaded("t1", page("second"), 5000);
    L.lookingAgain.value = { tabId: "t1", url: URL1, since: 0, state: "reading", seq: 1 };
    await L.forgetKeptPage("t1");
    await expect(waiting).resolves.toEqual({ url: URL1, kept: false });
    expect(L.lookingAgain.value).toBeNull();
  });

  it("does nothing for a private or Agent tab, or with the switch off", async () => {
    await L.snapshots().record({ url: URL1, text: "kept" });
    tabs.value = { tabs: [tab({ private: true })], groups: [], activeId: "t1", rev: 2 };
    expect(await L.forgetKeptPage("t1")).toBe(false);
    tabs.value = { tabs: [tab({ agent: true })], groups: [], activeId: "t1", rev: 3 };
    expect(await L.forgetKeptPage("t1")).toBe(false);
    tabs.value = { tabs: [tab()], groups: [], activeId: "t1", rev: 4 };
    expect(await L.forgetKeptPage("gone")).toBe(false);
    expect(await L.snapshots().read(URL1)).toBeDefined();
    lab(false);
    expect(await L.forgetKeptPage("t1")).toBe(false);
  });
});
