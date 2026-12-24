// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const COUNT = 20;
const notes = Array.from({ length: COUNT }, (_, i) => {
  const id = `n_${i + 1}`, text = `Note ${i + 1}\nbody of ${i + 1}`;
  return { id, text, title: `Note ${i + 1}`, pinned: false, createdAt: 1, updatedAt: 10_000 - i };
});

const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]),
  search: vi.fn(async () => [] as unknown[]),
  create: vi.fn(),
  update: vi.fn(async (_id: string, _patch: { text?: string }) => ({}) as unknown),
  remove: vi.fn(),
  restore: vi.fn(),
  trash: vi.fn(async () => [] as unknown[]),
  revisions: vi.fn(async () => [] as unknown[]),
  restoreRevision: vi.fn(),
}));
/** Per-row work the list does while it renders: the preview text and the relative time. */
const rowWork = vi.hoisted(() => ({ previewOf: vi.fn(), ago: vi.fn() }));
const sdk = vi.hoisted(() => ({ listeners: new Map<string, (a: unknown) => void>() }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("../src/core", async (original) => {
  const core = await original<typeof import("../src/core")>();
  rowWork.previewOf.mockImplementation(core.previewOf);
  return { ...core, previewOf: rowWork.previewOf };
});
vi.mock("@mini/kit", async (original) => {
  const kit = await original<typeof import("@mini/kit")>();
  rowWork.ago.mockImplementation(kit.ago);
  return { ...kit, ago: rowWork.ago };
});
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { params: { noteId: "n_1" }, slot: "pane" },
    on: (name: string, cb: (a: unknown) => void) => { sdk.listeners.set(name, cb); return () => {}; }, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as never;
const host = document.createElement("div");
document.body.append(host);
beforeEach(() => {
  vi.clearAllMocks(); sdk.listeners.clear();
  apiMocks.list.mockResolvedValue(notes); apiMocks.trash.mockResolvedValue([]); apiMocks.search.mockResolvedValue([]);
  apiMocks.update.mockImplementation(async (id, patch) => ({ ...notes.find((n) => n.id === id)!, text: patch.text ?? "", title: (patch.text ?? "").split("\n")[0], updatedAt: 20_000 }));
});
afterEach(() => render(null, host));
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, host); }); await tick(); };
const type = async (text: string) => {
  const ta = host.querySelector("textarea")!;
  await act(async () => { ta.value = text; ta.dispatchEvent(new Event("input", { bubbles: true })); });
};
const save = async () => { await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true })); }); await tick(); };
const rows = () => [...host.querySelectorAll<HTMLElement>(".list .item")];
const rowWorkSince = (mark: [number, number]) => [rowWork.previewOf.mock.calls.length - mark[0], rowWork.ago.mock.calls.length - mark[1]];
const mark = (): [number, number] => [rowWork.previewOf.mock.calls.length, rowWork.ago.mock.calls.length];

it("exposes a named pin in the control for a pinned note only", async () => {
  const [first, second] = notes;
  if (!first || !second) throw new Error("Expected two notes for the pin comparison");
  apiMocks.list.mockResolvedValue([{ ...first, pinned: true }, second]);
  await mount();
  const find = (name: string) => rows().find((row) => row.querySelector(".title")?.textContent === name);
  expect(find("Note 1")?.querySelector('[role="img"][aria-label="Pinned"]')).toBeInstanceOf(HTMLElement);
  expect(find("Note 2")?.querySelector('[role="img"][aria-label="Pinned"]')).toBeNull();
});

describe("the note list while the open note is typed in", () => {
  it("does no per-row work for a keystroke, and no list, search or trash requests", async () => {
    await mount();
    expect(rows()).toHaveLength(COUNT);
    expect(rows().filter((r) => r.getAttribute("aria-current") === "true").map((r) => r.querySelector(".title")?.textContent)).toEqual(["Note 1"]);
    const before = mark(), requests = [apiMocks.list, apiMocks.search, apiMocks.trash].map((f) => f.mock.calls.length);
    for (let i = 1; i <= 10; i++) await type(`Note 1\nbody of 1, ${"x".repeat(i)}`);
    // only the editor footer's "Last edited · ago" is still computed per keystroke; no row is
    expect(rowWorkSince(before)).toEqual([0, 10]);
    expect([apiMocks.list, apiMocks.search, apiMocks.trash].map((f) => f.mock.calls.length)).toEqual(requests);
    expect(host.querySelector("textarea")!.value).toBe("Note 1\nbody of 1, xxxxxxxxxx");
  });

  it("a save refreshes only the saved note's row, with its freshest preview", async () => {
    await mount();
    const before = mark();
    await type("Note 1\nfreshest words");
    await save();
    expect(apiMocks.update).toHaveBeenCalledTimes(1);
    expect(apiMocks.update).toHaveBeenCalledWith("n_1", { text: "Note 1\nfreshest words" }, "local:ws_1", expect.any(Number));
    const row = (id: string) => rows().find((r) => r.querySelector(".title")?.textContent === id)!;
    expect(row("Note 1").querySelector(".sub")?.textContent).toBe("freshest words");
    expect(row("Note 2").querySelector(".sub")?.textContent).toBe("body of 2");
    // one row preview, and two relative times: that row's, and the editor footer's for the one keystroke
    expect(rowWorkSince(before)).toEqual([1, 2]);
  });

  it("selecting a note refreshes only the row it leaves and the row it opens", async () => {
    await mount();
    const before = mark();
    await act(async () => { rows()[4].click(); });
    await tick();
    expect(rows().filter((r) => r.getAttribute("aria-current") === "true").map((r) => r.querySelector(".title")?.textContent)).toEqual(["Note 5"]);
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("Note 5\nbody of 5");
    // the row that was open and the row that is open now: nothing else is touched
    expect(rowWorkSince(before)[0]).toBe(2);
  });

  it("an open search is re-run once per save (so its hits stay fresh), never per keystroke", async () => {
    await mount();
    const input = host.querySelector<HTMLInputElement>(".list-head input")!;
    vi.useFakeTimers();
    try {
      await act(async () => { input.value = "body"; input.dispatchEvent(new Event("input", { bubbles: true })); });
      await act(async () => { vi.advanceTimersByTime(200); });
      expect(apiMocks.search).toHaveBeenCalledTimes(1);
      for (let i = 1; i <= 5; i++) await type(`Note 1\nbody of 1 ${"y".repeat(i)}`);
      await act(async () => { vi.advanceTimersByTime(200); });
      expect(apiMocks.search).toHaveBeenCalledTimes(1);
      await save();
      await act(async () => { vi.advanceTimersByTime(200); });
      expect(apiMocks.search).toHaveBeenCalledTimes(2);
      expect(apiMocks.search).toHaveBeenLastCalledWith("body");
    } finally { vi.useRealTimers(); }
  });
});

const deferred = <T,>() => {
  let resolve!: (value: T) => void, reject!: (reason: unknown) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
};
const hit = (n: number, snippet = `body of ${n}`) => ({ ...notes[n - 1], snippet });
const titles = () => rows().map((r) => r.querySelector(".title")?.textContent);
const skeleton = () => host.querySelector(".skel");
const advance = (ms = 200) => act(async () => { vi.advanceTimersByTime(ms); });
/** Type `q` in the search box and let the debounce fire. Needs fake timers. */
const searchFor = async (q: string) => {
  const input = host.querySelector<HTMLInputElement>(".list-head input")!;
  await act(async () => { input.value = q; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await advance();
  await tick();
};
const settle = async (d: { resolve: (v: unknown[]) => void }, value: unknown[]) => { await act(async () => { d.resolve(value); }); await tick(); };

describe("an open search while notes are saved", () => {
  beforeEach(() => { apiMocks.search.mockReset(); apiMocks.search.mockResolvedValue([]); });
  afterEach(() => { vi.useRealTimers(); });

  it("keeps the same query's results on screen while a save refreshes them, then reconciles", async () => {
    await mount();
    vi.useFakeTimers();
    apiMocks.search.mockResolvedValueOnce([hit(2), hit(3)]);
    await searchFor("body");
    expect(titles()).toEqual(["Note 2", "Note 3"]);

    const refresh = deferred<unknown[]>();
    apiMocks.search.mockReturnValueOnce(refresh.promise);
    await type("Note 1\nbody saved");
    await save();
    // the save changed the list, but the search has not been re-run yet: nothing flashes
    expect(skeleton()).toBeNull();
    expect(titles()).toEqual(["Note 2", "Note 3"]);
    await advance();
    expect(apiMocks.search).toHaveBeenCalledTimes(2);
    expect(skeleton()).toBeNull();
    expect(titles()).toEqual(["Note 2", "Note 3"]);

    // Note 2 stopped matching (deleted elsewhere), Note 1 now matches: both show once the refresh answers
    await settle(refresh, [hit(1, "body saved"), hit(3)]);
    expect(titles()).toEqual(["Note 1", "Note 3"]);
    expect(skeleton()).toBeNull();
  });

  it("never shows another query's results: a changed query waits on a skeleton, and going back does not resurface old hits", async () => {
    await mount();
    vi.useFakeTimers();
    apiMocks.search.mockResolvedValueOnce([hit(2), hit(3)]);
    await searchFor("body");

    // every DOM state between the keystroke and the new answer, not just the settled one
    const seen: (string | null | undefined)[][] = [];
    const watch = new MutationObserver(() => seen.push(titles()));
    watch.observe(host, { childList: true, subtree: true, characterData: true });
    const zzz = deferred<unknown[]>();
    apiMocks.search.mockReturnValueOnce(zzz.promise);
    await searchFor("zzz");
    watch.disconnect();
    expect(seen.flat()).not.toContain("Note 2");
    expect(skeleton()).not.toBeNull();
    expect(titles()).toEqual([]);

    const again = deferred<unknown[]>();
    apiMocks.search.mockReturnValueOnce(again.promise);
    await searchFor("body");
    expect(skeleton()).not.toBeNull();
    expect(titles()).toEqual([]);

    // the answer for the abandoned query arrives late and is dropped
    await settle(zzz, [hit(9)]);
    expect(titles()).toEqual([]);
    await settle(again, [hit(4)]);
    expect(titles()).toEqual(["Note 4"]);
  });

  it("shows the latest refresh even when an earlier one answers last", async () => {
    await mount();
    vi.useFakeTimers();
    apiMocks.search.mockResolvedValueOnce([hit(2)]);
    await searchFor("body");

    const first = deferred<unknown[]>(), second = deferred<unknown[]>();
    apiMocks.search.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await type("Note 1\nbody one"); await save(); await advance();
    await type("Note 1\nbody two"); await save(); await advance();
    expect(apiMocks.search).toHaveBeenCalledTimes(3);
    expect(titles()).toEqual(["Note 2"]);

    await settle(second, [hit(4)]);
    expect(titles()).toEqual(["Note 4"]);
    await settle(first, [hit(2), hit(3)]);
    expect(titles()).toEqual(["Note 4"]);
  });

  it("makes a failed refresh visible and does not keep the results it could not confirm", async () => {
    await mount();
    vi.useFakeTimers();
    apiMocks.search.mockResolvedValueOnce([hit(2)]);
    await searchFor("body");
    expect(titles()).toEqual(["Note 2"]);

    apiMocks.search.mockRejectedValueOnce(new Error("search exploded"));
    await type("Note 1\nbody saved"); await save(); await advance(); await tick();
    expect(host.textContent).toContain("search exploded");
    expect(titles()).toEqual([]);
  });

  it.each([false, true])("retries the same failed search without refreshing notes or Trash (missing result: %s)", async (missing) => {
    await mount();
    vi.useFakeTimers();
    const message = missing ? "Notes could not read these search results." : "Search temporarily unavailable";
    if (missing) apiMocks.search.mockResolvedValueOnce(undefined as unknown as Awaited<ReturnType<typeof apiMocks.search>>);
    else apiMocks.search.mockRejectedValueOnce(new Error(message));
    await searchFor("body");
    expect(host.textContent).toContain(message);
    expect(host.textContent).not.toContain("No matches");
    const before = [apiMocks.list.mock.calls.length, apiMocks.trash.mock.calls.length];
    const retry = [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry search");
    expect(retry).toBeDefined();
    apiMocks.search.mockResolvedValueOnce([hit(3)]);
    await act(() => { retry?.click(); });
    await advance(); await tick();
    expect(apiMocks.search.mock.calls).toEqual([["body"], ["body"]]);
    expect([apiMocks.list.mock.calls.length, apiMocks.trash.mock.calls.length]).toEqual(before);
    expect(titles()).toEqual(["Note 3"]);
    expect(host.textContent).not.toContain(message);
    await act(() => { retry?.click(); });
    await advance(); await tick();
    expect(apiMocks.search.mock.calls).toEqual([["body"], ["body"]]);
    expect(titles()).toEqual(["Note 3"]);
  });

  it("drops a late answer that belongs to the workspace the person has left", async () => {
    const shell = (await import("@mini/sdk")).mini as unknown as { context: { workspace: string } };
    try {
      await mount();
      vi.useFakeTimers();
      apiMocks.search.mockResolvedValueOnce([hit(2)]);
      await searchFor("body");
      expect(titles()).toEqual(["Note 2"]);

      const late = deferred<unknown[]>();
      apiMocks.search.mockReturnValueOnce(late.promise);
      await type("Note 1\nbody saved"); await save(); await advance();

      const other = { id: "o_1", text: "Elsewhere", title: "Elsewhere", pinned: false, createdAt: 1, updatedAt: 1 };
      apiMocks.list.mockResolvedValue([other]);
      shell.context = { workspace: "local:ws_2" };
      await act(async () => { sdk.listeners.get("context")!({ workspace: "local:ws_2" }); });
      await tick();
      expect(titles()).toEqual(["Elsewhere"]);

      await settle(late, [hit(2)]);
      expect(titles()).toEqual(["Elsewhere"]);
      expect(host.querySelector<HTMLInputElement>(".list-head input")!.value).toBe("");
    } finally { shell.context = { workspace: "local:ws_1" }; }
  });
});

describe("an open search while the shell moves to another workspace", () => {
  beforeEach(() => { apiMocks.search.mockReset(); apiMocks.search.mockResolvedValue([]); });
  afterEach(() => { vi.useRealTimers(); });

  it("does not show the other workspace's search results over the list of the one still held for unsaved typing", async () => {
    const shell = (await import("@mini/sdk")).mini as unknown as { context: { workspace: string } };
    try {
      await mount();
      vi.useFakeTimers();
      await type("Note 1\nunsaved words");
      // the shell moves on while that typing is unsaved: the list stays on the first workspace, with a visible reason
      shell.context = { workspace: "local:ws_2" };
      await act(async () => { sdk.listeners.get("context")!({ workspace: "local:ws_2" }); });
      expect(host.textContent).toContain("Workspace changed");
      apiMocks.search.mockResolvedValueOnce([hit(9)]);
      await searchFor("body");
      expect(apiMocks.search).toHaveBeenCalledTimes(1);
      expect(titles()).toEqual([]);
      expect(skeleton()).not.toBeNull();
    } finally { shell.context = { workspace: "local:ws_1" }; }
  });
});

describe("returning to the app", () => {
  it("a new return can refresh past a stalled request without an old completion unlocking it", async () => {
    await mount();
    const first = deferred<unknown[]>(), second = deferred<unknown[]>();
    apiMocks.list.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const base = apiMocks.list.mock.calls.length;
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(apiMocks.list.mock.calls.length).toBe(base + 1);
    await act(async () => { sdk.listeners.get("visibility")!(false); sdk.listeners.get("visibility")!(true); });
    expect(apiMocks.list.mock.calls.length).toBe(base + 2);
    await settle(first, notes);
    await act(async () => { sdk.listeners.get("visibility")!(true); });
    expect(apiMocks.list.mock.calls.length).toBe(base + 2);
    await settle(second, notes);
    await act(async () => { sdk.listeners.get("visibility")!(true); });
    expect(apiMocks.list.mock.calls.length).toBe(base + 3);
  });
  it("one return (focus and visibility together) reads the list and Trash once; the next return reads them again", async () => {
    await mount();
    const calls = () => [apiMocks.list.mock.calls.length, apiMocks.trash.mock.calls.length];
    const base = calls();
    const list = deferred<unknown[]>();
    apiMocks.list.mockReturnValueOnce(list.promise);
    await act(async () => { window.dispatchEvent(new Event("focus")); sdk.listeners.get("visibility")!(true); });
    expect(calls()).toEqual([base[0] + 1, base[1] + 1]);

    await settle(list, notes);
    await act(async () => { sdk.listeners.get("visibility")!(true); });
    await tick();
    expect(calls()).toEqual([base[0] + 2, base[1] + 2]);
  });
});

it("labels the last confirmed Notes list after a failed refresh and retries just that list", async () => {
  await mount();
  expect(titles()).toContain("Note 2");
  apiMocks.list.mockRejectedValueOnce(new Error("Notes list unavailable"));
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  await tick();
  expect(host.textContent).toContain("Notes list unavailable");
  expect(host.textContent).toContain("Showing your last confirmed notes");
  expect(titles()).toContain("Note 2");
  const trashReads = apiMocks.trash.mock.calls.length;
  const reads = apiMocks.list.mock.calls.length;
  apiMocks.list.mockResolvedValueOnce([notes[0]]);
  const retry = [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry notes");
  await act(async () => { retry!.click(); });
  await tick();
  expect(apiMocks.list).toHaveBeenCalledTimes(reads + 1);
  expect(apiMocks.trash).toHaveBeenCalledTimes(trashReads);
  expect(titles()).toEqual(["Note 1"]);
  expect(host.textContent).not.toContain("Showing your last confirmed notes");
});
