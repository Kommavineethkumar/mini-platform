// @vitest-environment happy-dom
// Look again (Labs): the shell's word that browsing data was deleted (Settings › Privacy, or Forget on the data receipt). The
// Browser runs its History check at once, without the 20 s limit, and a page last read inside the deleted range goes even when it
// was read moments ago or its visit is still on its way to the list. Pages read outside the range are judged as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import type { SnapshotKv } from "./core/lookAgain";
import { HISTORY_CLEARED_COMMAND, HISTORY_TIE_GRACE_MS } from "./core/lookAgainHistoryTie";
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
const keep = async (url: string, profile?: string) => { await L.snapshots().record({ url, text, ...(profile ? { profile } : {}) }); };
const word = (args: unknown) => handlers.get("command")?.({ name: HISTORY_CLEARED_COMMAND, args });

beforeEach(() => {
  vi.useFakeTimers();
  t = 10_000_000;
  vi.setSystemTime(t);
  kv = memKv();
  L.resetSnapshotsForTests(kv, () => t);
  handlers.clear();
  ready.value = false;
  lab(true);
  tabs.value = { tabs: [], groups: [], activeId: null, rev: 1 };
});
afterEach(() => { vi.useRealTimers(); });

/** Start Look again with the Browser ready, and let its start-up check finish. */
async function start() {
  const stop = L.startLookAgain();
  ready.value = true;
  await vi.advanceTimersByTimeAsync(0);
  return stop;
}

describe("the shell's word that browsing data was deleted", () => {
  it("forgets at once, without waiting for the Browser to come to the front or for the 20 s limit", async () => {
    await keep("https://a.example/");
    await kv.set(KV.history, [visit("https://a.example/", { visitedAt: t })]);
    t += HISTORY_TIE_GRACE_MS + 1;
    vi.setSystemTime(t);
    const stop = await start();
    expect(await kept("https://a.example/")).toBe(true);
    L.changeNotes.value = { t1: note("https://a.example/") };

    // Settings › Privacy › Delete browsing data, everything, a moment later: the host emptied the list.
    t += 1_000;
    vi.setSystemTime(t);
    await kv.set(KV.history, []);
    word({ until: t });
    await vi.advanceTimersByTimeAsync(0);
    expect(await kept("https://a.example/")).toBe(false);
    expect(L.changeNotes.value).toEqual({});
    stop();
  });

  it("forgets a page read inside the range even when it was read seconds ago or its visit is still being written", async () => {
    const stop = await start();
    await keep("https://just-read.example/");
    // Its visit has not reached the list yet; the ordinary check would wait a minute.
    await kv.set(KV.history, [visit("https://just-read.example/", { visitedAt: t })]);
    t += 2_000;
    vi.setSystemTime(t);
    word({ since: t - 3_600_000, until: t });
    await vi.advanceTimersByTimeAsync(0);
    expect(await kept("https://just-read.example/")).toBe(false);
    stop();
  });

  it("keeps a page last read before the range whose visit History still has, and one read after the clear was asked", async () => {
    await keep("https://old.example/");
    const oldAt = t;
    t += 3 * 3_600_000;
    vi.setSystemTime(t);
    const stop = await start();
    const until = t;
    t += 500;
    vi.setSystemTime(t);
    await keep("https://after.example/");
    await kv.set(KV.history, [visit("https://old.example/", { visitedAt: oldAt })]);
    word({ since: until - 3_600_000, until });
    await vi.advanceTimersByTimeAsync(0);
    expect(await kept("https://old.example/")).toBe(true);
    // Read after the shell asked, with no visit in the list yet: the ordinary minute's wait still applies.
    expect(await kept("https://after.example/")).toBe(true);
    stop();
  });

  it("covers every profile", async () => {
    await keep("https://docs.example/", "project-acme");
    await keep("https://docs.example/");
    const stop = await start();
    await kv.set(KV.history, []);
    word({ until: t });
    await vi.advanceTimersByTimeAsync(0);
    expect(await kept("https://docs.example/")).toBe(false);
    expect(await kept("https://docs.example/", "project-acme")).toBe(false);
    stop();
  });

  it("forgets pages read in the range even when the history list can't be read", async () => {
    await keep("https://a.example/");
    const stop = await start();
    kv.m.delete(KV.history);
    word({ until: t });
    await vi.advanceTimersByTimeAsync(0);
    expect(await kept("https://a.example/")).toBe(false);
    stop();
  });

  it("does nothing with the switch off, before the Browser is ready, or for a word that names no range", async () => {
    await keep("https://a.example/");
    await kv.set(KV.history, []);
    L.startLookAgain();
    word({ until: t });
    await vi.advanceTimersByTimeAsync(0);
    expect(await kept("https://a.example/")).toBe(true);

    ready.value = true;
    await vi.advanceTimersByTimeAsync(0);
    // The start-up check waits a minute for a page read just now; a malformed word adds nothing.
    for (const bad of [null, {}, { until: "now" }, { since: t + 5, until: t }]) word(bad);
    handlers.get("command")?.({ name: "labs.premended", args: { until: t } });
    await vi.advanceTimersByTimeAsync(0);
    expect(await kept("https://a.example/")).toBe(true);

    lab(false);
    await vi.advanceTimersByTimeAsync(0);
    const get = vi.spyOn(kv, "get");
    word({ until: t });
    await vi.advanceTimersByTimeAsync(0);
    expect(get).not.toHaveBeenCalledWith(KV.history);
  });

  it("runs once more after a check that was already under way, so a list read before the clear decides nothing", async () => {
    await keep("https://a.example/");
    await kv.set(KV.history, [visit("https://a.example/", { visitedAt: t })]);
    const stop = await start();
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const realGet = kv.get.bind(kv);
    const get = vi.spyOn(kv, "get").mockImplementationOnce(async <T,>(k: string) => { const v = await realGet<T>(k); await gate; return v; });
    const first = L.tieToHistory(() => t);
    await kv.set(KV.history, []);
    word({ until: t });
    release();
    await first;
    await vi.advanceTimersByTimeAsync(0);
    expect(get.mock.calls.filter(([k]) => k === KV.history).length).toBe(2);
    expect(await kept("https://a.example/")).toBe(false);
    stop();
  });
});
