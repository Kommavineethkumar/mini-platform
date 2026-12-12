// Look again, read again on leaving: when the person leaves a page (another tab to the front, the Browser behind), the page is read
// once more and that reading takes the place of the one its load kept, so what came in while they were there is not "added" next
// time. Never while changes are unseen, never for a private tab or with the switch off, never for a page that moved on or was
// forgotten meanwhile, and at most once every LEAVE_EVERY_MS per tab.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import type { SnapshotKv } from "./core/lookAgain";
import { DEFAULT_SETTINGS, type Settings, type Tab, type TabsState } from "./core/types";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const tabs = signal<TabsState>({ tabs: [], groups: [], activeId: null, rev: 0 });
const ready = signal(false);
const handlers: Record<string, ((v: unknown) => void) | undefined> = {};
vi.mock("./state", () => ({ settings, tabs, ready }));
vi.mock("./mini", () => ({ mini: { kv: {}, on: (type: string, fn: (v: unknown) => void) => { handlers[type] = fn; return () => { handlers[type] = undefined; }; } } }));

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
const para = (i: number) => `<p>Paragraph ${i} ${"lorem ipsum dolor sit amet ".repeat(4)}</p>`;
const article = (n: number) => `<!doctype html><html><head><title>Story</title></head><body><article>${Array.from({ length: n }, (_, i) => para(i)).join("")}</article></body></html>`;

/** A live page: its text can grow while it is open. */
function livePage(url = URL1) {
  const page = { paragraphs: 3, url };
  const evaluate = vi.fn(async (_s: string) => ({ url: page.url, html: article(page.paragraphs) }));
  return { page, evaluate };
}

let kv: ReturnType<typeof memKv>;
let stop: (() => void) | null = null;
const flush = async () => { await vi.runAllTimersAsync(); };
const front = (id: string) => { tabs.value = { ...tabs.value, activeId: id, rev: tabs.value.rev + 1 }; };
const kept = async (profile?: string) => (await L.snapshots().read(URL1, profile))?.latest.text.split("\n\n").length;

beforeEach(async () => {
  vi.useFakeTimers();
  kv = memKv();
  L.resetSnapshotsForTests(kv);
  settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
  tabs.value = { tabs: [tab(), tab({ id: "t2", url: "https://other.example/" })], groups: [], activeId: "t1", rev: 1 };
  ready.value = true;
  stop = L.startLookAgain();
  await flush();
});
afterEach(() => { stop?.(); stop = null; ready.value = false; vi.useRealTimers(); });

/** The page loads in t1 and its reading is kept. */
async function load(p = livePage()) {
  L.noteLoaded("t1", p.evaluate, 10);
  await flush();
  return p;
}

describe("reading again on leaving", () => {
  it("keeps what the page showed when the person left it, so the next visit shows no change for it", async () => {
    const p = await load();
    expect(await kept()).toBe(3);
    p.page.paragraphs = 5; // a live page grew while the person read it
    front("t2");
    await flush();
    expect(p.evaluate).toHaveBeenCalledTimes(2);
    expect(await kept()).toBe(5);
    // The next visit shows the same five paragraphs: nothing to show.
    front("t1");
    await vi.advanceTimersByTimeAsync(86_400_000);
    await load(p);
    expect(L.noteFor(tab())).toBeUndefined();
  });

  it("without leaving, the same growth would come back as added (the case it fixes)", async () => {
    const p = await load();
    p.page.paragraphs = 5;
    await vi.advanceTimersByTimeAsync(86_400_000);
    await load(p);
    expect(L.noteFor(tab())?.added).toBe(2);
  });

  it("reads the tab in front when the Browser goes behind", async () => {
    const p = await load();
    p.page.paragraphs = 4;
    handlers.visibility?.(false);
    await flush();
    expect(await kept()).toBe(4);
  });

  it("reads at most once every LEAVE_EVERY_MS for a tab, and again after it", async () => {
    const p = await load();
    p.page.paragraphs = 4;
    front("t2"); await flush();
    front("t1"); await flush();
    p.page.paragraphs = 5;
    front("t2"); await flush();
    expect(p.evaluate).toHaveBeenCalledTimes(2);
    expect(await kept()).toBe(4);
    await vi.advanceTimersByTimeAsync(L.LEAVE_EVERY_MS);
    front("t1"); await flush();
    front("t2"); await flush();
    expect(p.evaluate).toHaveBeenCalledTimes(3);
    expect(await kept()).toBe(5);
  });

  it("leaves the baseline alone while the page's changes are unseen", async () => {
    const p = await load();
    await vi.advanceTimersByTimeAsync(86_400_000);
    p.page.paragraphs = 4;
    await load(p);
    expect(L.noteFor(tab())?.added).toBe(1);
    p.page.paragraphs = 6;
    front("t2");
    await flush();
    expect(await kept()).toBe(4);
    // The next visit still compares against the text the person last looked at.
    await vi.advanceTimersByTimeAsync(86_400_000);
    front("t1");
    await load(p);
    expect(L.noteFor(tab())?.added).toBe(3);
  });

  it("does nothing for a private tab, with the switch off, or when the page moved on or was forgotten", async () => {
    // A page that moved on (another address in the same tab, no load heard yet).
    let p = await load();
    p.page.url = "https://news.example/elsewhere";
    p.page.paragraphs = 5;
    front("t2"); await flush();
    expect(await kept()).toBe(3);

    // Forgotten meanwhile ("Forget what Mini saw"): nothing comes back.
    await vi.advanceTimersByTimeAsync(L.LEAVE_EVERY_MS);
    front("t1");
    p = await load();
    await L.snapshots().forgetAll();
    p.page.paragraphs = 5;
    front("t2"); await flush();
    expect(await L.snapshots().read(URL1)).toBeUndefined();

    // The switch off: nothing read.
    front("t1");
    p = await load();
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: false };
    await flush();
    const calls = p.evaluate.mock.calls.length;
    front("t2"); await flush();
    expect(p.evaluate.mock.calls.length).toBe(calls);

    // A private tab is never read in the first place, so never on leaving either.
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
    await flush();
    tabs.value = { ...tabs.value, tabs: [tab({ private: true }), tab({ id: "t2", url: "https://other.example/" })], activeId: "t1" };
    p = livePage();
    L.noteLoaded("t1", p.evaluate, 10);
    await flush();
    front("t2"); await flush();
    expect(p.evaluate).not.toHaveBeenCalled();
    expect(await L.snapshots().read(URL1)).toBeUndefined();
  });

  it("keeps nothing new when the page asks not to be kept: its load kept nothing, so leaving reads nothing", async () => {
    const p = livePage();
    L.noteLoaded("t1", p.evaluate, 10, async () => ({ noStore: true, private: false }));
    await flush();
    front("t2"); await flush();
    expect(p.evaluate).not.toHaveBeenCalled();
    expect(await L.snapshots().read(URL1)).toBeUndefined();
  });

  it("reads nothing for a tab that closed", async () => {
    const p = await load();
    L.forgetTabRead("t1");
    tabs.value = { ...tabs.value, tabs: [tab({ id: "t2", url: "https://other.example/" })], activeId: "t2" };
    await flush();
    expect(p.evaluate).toHaveBeenCalledTimes(1);
  });
});

/** A live page whose readings carry its document's own mark (`doc`), as LOOK_FETCH_SCRIPT answers; `hold` keeps the next reading back. */
function docPage(url = URL1) {
  const page = { paragraphs: 3, url, doc: "1000.5" };
  let held: { go: () => void } | null = null;
  const evaluate = vi.fn(async (_s: string) => {
    if (held) await new Promise<void>((go) => { held = { go }; });
    return { url: page.url, html: article(page.paragraphs), doc: page.doc };
  });
  return { page, evaluate, hold: () => { held = { go: () => {} }; }, release: () => { const h = held; held = null; h?.go(); } };
}

describe("reading again on leaving for good (address bar, Back, Forward, Reload, a link, closing)", () => {
  const goTo = (url: string, tabsLeft?: Tab[]) => {
    tabs.value = { ...tabs.value, tabs: tabsLeft ?? tabs.value.tabs.map((t) => (t.id === "t1" ? { ...t, url } : t)), rev: tabs.value.rev + 1 };
  };

  it("keeps what the page showed as the person navigates away, even once the tab shows the new address", async () => {
    const p = docPage();
    await load(p as unknown as ReturnType<typeof livePage>);
    p.page.paragraphs = 5;
    p.hold();
    const going = L.readOnGoing("t1");
    goTo("https://news.example/next"); // the address bar already shows where the tab is going
    p.release();
    expect(await going).toBe(true);
    expect(await kept()).toBe(5);
  });

  it("is not held back by the 15 second limit on switching tabs", async () => {
    const p = docPage();
    await load(p as unknown as ReturnType<typeof livePage>);
    p.page.paragraphs = 4;
    front("t2"); await flush();
    front("t1"); await flush();
    expect(await kept()).toBe(4);
    await vi.advanceTimersByTimeAsync(L.GOING_EVERY_MS);
    p.page.paragraphs = 6;
    expect(await L.readOnGoing("t1")).toBe(true);
    expect(await kept()).toBe(6);
  });

  it("never takes a reading of another document: a reload's new page at the same address, or the next page", async () => {
    const p = docPage();
    await load(p as unknown as ReturnType<typeof livePage>);
    p.page.paragraphs = 5;
    p.page.doc = "2000.25"; // the reload's new document answered first
    expect(await L.readOnGoing("t1")).toBe(false);
    expect(await kept()).toBe(3);
    await vi.advanceTimersByTimeAsync(L.GOING_EVERY_MS);
    p.page.doc = "1000.5";
    p.page.url = "https://news.example/next";
    expect(await L.readOnGoing("t1")).toBe(false);
    expect(await kept()).toBe(3);
  });

  it("keeps nothing once another load was heard while it read", async () => {
    const p = docPage();
    await load(p as unknown as ReturnType<typeof livePage>);
    p.page.paragraphs = 5;
    p.hold();
    const going = L.readOnGoing("t1");
    L.noteLoaded("t1", docPage().evaluate, 10_000);
    p.release();
    expect(await going).toBe(false);
    expect(await kept()).toBe(3);
  });

  it("reads nothing for a tab behind, with the Browser behind, or from an engine that gives no document mark", async () => {
    const p = docPage();
    await load(p as unknown as ReturnType<typeof livePage>);
    p.page.paragraphs = 5;
    // A tab behind: it was read when it was left, and what came in since was never seen.
    tabs.value = { ...tabs.value, activeId: "t2", rev: tabs.value.rev + 1 };
    await flush();
    await vi.advanceTimersByTimeAsync(L.LEAVE_EVERY_MS);
    const calls = p.evaluate.mock.calls.length;
    expect(await L.readOnGoing("t1")).toBe(false);
    expect(p.evaluate.mock.calls.length).toBe(calls);
    // The Browser behind.
    tabs.value = { ...tabs.value, activeId: "t1", rev: tabs.value.rev + 1 };
    await flush();
    handlers.visibility?.(false);
    await flush();
    const before = p.evaluate.mock.calls.length;
    p.page.paragraphs = 7;
    await vi.advanceTimersByTimeAsync(L.LEAVE_EVERY_MS);
    expect(await L.readOnGoing("t1")).toBe(false);
    expect(p.evaluate.mock.calls.length).toBe(before);
    handlers.visibility?.(true);
    // An engine that gives no document mark: nothing is read on leaving for good.
    const plain = livePage();
    await load(plain);
    plain.page.paragraphs = 6;
    expect(await L.readOnGoing("t1")).toBe(false);
    expect(plain.evaluate).toHaveBeenCalledTimes(1);
  });

  it("reads a closing tab's page before it goes, and waits at most GOING_WAIT_MS for it", async () => {
    const p = docPage();
    await load(p as unknown as ReturnType<typeof livePage>);
    p.page.paragraphs = 5;
    p.hold();
    let done = false;
    const closing = L.readBeforeClose("t1").then(() => { done = true; });
    goTo("", [tab({ id: "t2", url: "https://other.example/" })]); // the tab leaves the strip while its page is read
    p.release();
    await closing;
    expect(done).toBe(true);
    expect(await kept()).toBe(5);

    // A page that never answers does not hold the close up.
    tabs.value = { ...tabs.value, tabs: [tab(), tab({ id: "t2", url: "https://other.example/" })], activeId: "t1", rev: tabs.value.rev + 1 };
    const q = docPage();
    await load(q as unknown as ReturnType<typeof livePage>);
    q.evaluate.mockImplementation(() => new Promise(() => {}));
    let over = false;
    void L.readBeforeClose("t1").then(() => { over = true; });
    await vi.advanceTimersByTimeAsync(L.GOING_WAIT_MS - 1);
    expect(over).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(over).toBe(true);
  });

  it("does nothing with the switch off or for a private tab", async () => {
    const p = docPage();
    await load(p as unknown as ReturnType<typeof livePage>);
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: false };
    await flush();
    expect(await L.readOnGoing("t1")).toBe(false);
    expect(p.evaluate).toHaveBeenCalledTimes(1);
    settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
    await flush();
    tabs.value = { ...tabs.value, tabs: [tab({ private: true }), tab({ id: "t2", url: "https://other.example/" })], activeId: "t1" };
    const q = docPage();
    L.noteLoaded("t1", q.evaluate, 10);
    await flush();
    expect(await L.readOnGoing("t1")).toBe(false);
    expect(q.evaluate).not.toHaveBeenCalled();
  });
});
