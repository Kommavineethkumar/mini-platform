import { effect } from "@preact/signals";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KV, type TabsState } from "./core/types";
import { asHostRead } from "./test-support/hostJson";

const storage = new Map<string, unknown>();
let beforeWrite: ((view: string, key: string) => Promise<void>) | undefined;

type Value = { present: false } | { present: true; value: unknown };
const serialize = (value: unknown) => JSON.stringify(asHostRead(value));

/** Isolated copies of the state module, as in two view documents sharing one app KV. */
async function frame(view: string, cas = true) {
  vi.resetModules();
  vi.doMock("./mini", () => ({
    viewInstance: () => view,
    mini: {
      on: () => () => {},
      kv: {
        get: async (key: string) => asHostRead(structuredClone(storage.get(key))),
        set: async (key: string, value: unknown) => {
          await beforeWrite?.(view, key);
          storage.set(key, structuredClone(value));
        },
      },
      cap: async (cap: string, op: string, { key, expected, replacement }: { key: string; expected: Value; replacement: Value }) => {
        expect([cap, op]).toEqual(["storage.kv", "compareExchange"]);
        if (!cas) throw Object.assign(new Error("storage.kv has no operation `compareExchange`"), { code: "invalid_input" });
        await beforeWrite?.(view, key);
        if (serialize(storage.get(key)) !== serialize(expected.present ? expected.value : undefined)) return { swapped: false };
        if (replacement.present) storage.set(key, structuredClone(replacement.value));
        else storage.delete(key);
        return { swapped: true };
      },
    },
  }));
  return import("./state");
}

type View = Awaited<ReturnType<typeof frame>>;
const ids = (view: View) => view.tabs.value.tabs.map((t) => t.id).sort();
const open = (view: View, id: string, now: number, isPrivate = false) => view.dispatch({ type: "open", id, url: `https://${id}.example/`, private: isPrivate, now });

beforeEach(() => { storage.clear(); beforeWrite = undefined; });
afterEach(() => { vi.doUnmock("./mini"); vi.restoreAllMocks(); });

it("keeps both opens when two views write from the same snapshot", async () => {
  const source = await frame("source");
  const destination = await frame("destination");
  beforeWrite = async (view, key) => {
    if (view !== "source" || key !== KV.tabs) return;
    beforeWrite = undefined;
    await open(destination, "b", 2);
  };
  await open(source, "a", 1);
  await destination.refreshTabs();
  expect(ids(source)).toEqual(["a", "b"]);
  expect(ids(destination)).toEqual(["a", "b"]);
  expect(source.tabs.value.activeId).toBe("a");
  expect(destination.tabs.value.activeId).toBe("b");
  await destination.dispatch({ type: "activate", id: "b", now: 3 });
  expect(storage.get(KV.tabs)).toMatchObject({ activeId: "b" });
});

it.each([true, false])("persists a second view closing the last private tab (CAS: %s)", async (cas) => {
  const source = await frame("source", cas);
  await open(source, "secret", 1, true);
  const destination = await frame("destination", cas);
  await destination.refreshTabs();
  expect(ids(destination)).toEqual(["secret"]);
  await destination.dispatch({ type: "close", id: "secret" });
  await source.refreshTabs();
  await destination.refreshTabs();
  expect(ids(source)).toEqual([]);
  expect(ids(destination)).toEqual([]);
  expect(storage.has(KV.tabs)).toBe(false);
});

it("retries the private part of a mixed batch without restoring a closed tab or repeating the public toggle", async () => {
  const source = await frame("source");
  await open(source, "public", 1);
  await source.dispatch({ type: "createGroup", id: "group", name: "Group", tabId: "public" });
  await open(source, "secret", 2, true);
  const destination = await frame("destination");
  await destination.refreshTabs();
  let publicWrites = 0;
  beforeWrite = async (view, key) => {
    if (view !== "source") return;
    if (key === KV.tabs) publicWrites++;
    if (key === KV.private) await destination.dispatch({ type: "closePrivate" });
  };
  await source.dispatch({ type: "toggleGroup", id: "group" }, { type: "update", id: "secret", patch: { title: "Late title" } });
  await destination.refreshTabs();
  expect(ids(source)).toEqual(["public"]);
  expect(ids(destination)).toEqual(["public"]);
  expect(destination.tabs.value.groups).toEqual([expect.objectContaining({ id: "group", collapsed: true })]);
  expect(publicWrites).toBe(1);
});

it("saves a close and the replacement open a synchronous effect dispatches, in order, in one write", async () => {
  const source = await frame("source");
  await open(source, "a", 1);
  const snapshots: string[][] = [];
  beforeWrite = async (_view, key) => {
    if (key === KV.tabs) snapshots.push((storage.get(key) as TabsState).tabs.map((t) => t.id));
  };
  let replacement: Promise<TabsState> | undefined;
  const stop = effect(() => {
    if (source.tabs.value.tabs.length === 0 && !replacement) replacement = open(source, "home", 2);
  });
  try {
    const closed = source.dispatch({ type: "close", id: "a" });
    expect(ids(source)).toEqual(["home"]);
    await closed;
    expect(ids(source)).toEqual(["home"]);
    await replacement;
    // The open joined the close's batch (its save had not started): one write, from ["a"] straight to ["home"].
    expect(snapshots).toEqual([["a"]]);
    expect((storage.get(KV.tabs) as TabsState).tabs.map((t) => t.id)).toEqual(["home"]);
    expect(source.tabs.value.activeId).toBe("home");
  } finally { stop(); }
});

it("keeps CAS enabled after a transient save failure", async () => {
  const source = await frame("source");
  const destination = await frame("destination");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  beforeWrite = async (view) => {
    if (view !== "source") return;
    beforeWrite = undefined;
    throw new Error("storage unavailable");
  };
  await open(source, "unsaved", 1);
  expect(warn).toHaveBeenCalledTimes(1);
  expect(storage.has(KV.tabs)).toBe(false);
  beforeWrite = async (view, key) => {
    if (view !== "source" || key !== KV.tabs) return;
    beforeWrite = undefined;
    await open(destination, "b", 2);
  };
  await open(source, "a", 3);
  expect(ids(source)).toEqual(["a", "b"]);
});

describe("debounced cosmetic saves (perf #9)", () => {
  let writes = 0;
  const title = (view: View, id: string, t: string) => view.dispatch({ type: "update", id, patch: { title: t } });
  const storedTitle = (id: string) => (storage.get(KV.tabs) as TabsState).tabs.find((t) => t.id === id)?.title;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    writes = 0;
  });
  afterEach(() => { vi.useRealTimers(); });
  const counting = () => { beforeWrite = async (_view, key) => { if (key === KV.tabs) writes++; }; };

  it("a burst of title patches nobody waits on is one write, after the debounce", async () => {
    const source = await frame("source");
    await open(source, "a", 1);
    counting();
    for (let i = 0; i < 20; i++) void title(source, "a", `Title ${i}`);
    expect(source.tabs.value.tabs[0]?.title).toBe("Title 19");
    await vi.advanceTimersByTimeAsync(source.TAB_SAVE_DEBOUNCE_MS - 1);
    expect(writes).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    await source.flushTabs();
    expect(writes).toBe(1);
    expect(storedTitle("a")).toBe("Title 19");
  });

  it("awaiting a cosmetic dispatch stores it at once", async () => {
    const source = await frame("source");
    await open(source, "a", 1);
    await title(source, "a", "Now");
    expect(storedTitle("a")).toBe("Now");
  });

  it("an urgent dispatch carries the waiting cosmetic ones in the same write", async () => {
    const source = await frame("source");
    await open(source, "a", 1);
    counting();
    void title(source, "a", "Late");
    void source.dispatch({ type: "activate", id: "a", now: 2 });
    await open(source, "b", 3);
    expect(writes).toBe(1);
    expect(storedTitle("a")).toBe("Late");
  });

  it("pagehide, a hidden page and flushTabs store what still waits", async () => {
    const source = await frame("source");
    await open(source, "a", 1);
    void title(source, "a", "Before quit");
    window.dispatchEvent(new Event("pagehide"));
    await source.flushTabs();
    expect(storedTitle("a")).toBe("Before quit");

    void title(source, "a", "Hidden");
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await source.flushTabs();
    expect(storedTitle("a")).toBe("Hidden");
  });

  it("a deferred change survives another view's write in between", async () => {
    const source = await frame("source");
    const destination = await frame("destination");
    await open(source, "a", 1);
    void title(source, "a", "Mine");
    await open(destination, "b", 2);
    await source.flushTabs();
    expect((storage.get(KV.tabs) as TabsState).tabs.map((t) => t.id).sort()).toEqual(["a", "b"]);
    expect(storedTitle("a")).toBe("Mine");
  });
});
