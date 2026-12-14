// @vitest-environment happy-dom
// Content search scans up to 2000 files per query in the worker, and a worker call cannot be stopped once it started.
// So the view runs one scan at a time: a query typed while one runs waits, only the latest waiting query runs next, and
// results or errors of a superseded query are dropped.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/App";

const must = <T,>(v: T | undefined | null, what = "value"): T => {
  if (v === undefined || v === null) throw new Error(`missing ${what}`);
  return v;
};

type Res = { results: { path: string; kind: string; size: number }[]; truncated?: boolean };
const pending: { query: string; ok: (r: Res) => void; fail: (e: Error) => void }[] = [];
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => ({ path: "", entries: [{ path: "README.md", name: "README.md", kind: "file", size: 11, mtime: 1, hidden: false, blocked: false }] })),
  recent: vi.fn(async () => ({ items: [] })), bookmarks: vi.fn(async () => ({ bookmarks: [] })),
  read: vi.fn(async () => ({ preview: { kind: "markdown", content: "Fixture readme", size: 14 } })),
  search: vi.fn(),
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error).message) }));
const sdk = vi.hoisted(() => ({ workspace: "local:a", onContext: undefined as (() => void) | undefined, onFolderChange: undefined as (() => void) | undefined }));
vi.mock("@mini/sdk", () => ({ mini: {
  get context() { return { workspace: sdk.workspace }; },
  view: { params: {}, slot: "full-page" },
  on: (name: string, listener: () => void) => {
    if (name !== "context") return () => {};
    sdk.onContext = listener;
    return () => { sdk.onContext = undefined; };
  },
  fs: { watch: async (_path: string, listener: () => void) => { sdk.onFolderChange = listener; return () => { sdk.onFolderChange = undefined; }; } },
  handle: () => () => {}, ui: { setTitle: () => {}, toast: () => {} },
} }));
const host = document.createElement("div");
document.body.append(host);
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

let running = 0, peak = 0;
beforeEach(async () => {
  vi.useFakeTimers();
  sdk.workspace = "local:a";
  pending.length = 0; running = 0; peak = 0;
  apiMocks.search.mockReset();
  apiMocks.search.mockImplementation((query: string) => {
    peak = Math.max(peak, ++running);
    return new Promise<Res>((ok, fail) => pending.push({ query, ok: (r) => { running--; ok(r); }, fail: (e) => { running--; fail(e); } }));
  });
  await act(async () => { render(<App />, host); });
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
});
afterEach(() => { render(null, host); vi.useRealTimers(); });

const input = () => host.querySelector('input[aria-label="Filter and search workspace files"]') as HTMLInputElement;
const type = (value: string) => act(async () => { input().value = value; input().dispatchEvent(new Event("input", { bubbles: true })); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const names = () => [...host.querySelectorAll(".file-name")].map((n) => n.textContent);
const count = () => host.querySelector(".location-count")?.textContent;
const hit = (path: string): Res => ({ results: [{ path, kind: "file", size: 1 }] });
const searched = () => apiMocks.search.mock.calls.map((c) => c[0]);

describe("Files content search", () => {
  it("offers a retry when the response omits search results", async () => {
    expect(count()).toBe("1 items");
    await type("handoff");
    await wait(300);
    await act(async () => { pending[0]?.ok({ truncated:false } as Res); });
    expect(host.textContent).toContain("Files could not read these search results.");
    expect(count()).toBeUndefined();
    expect(host.textContent).not.toContain("No matches");
    expect(input().value).toBe("handoff");
    const readCount = apiMocks.read.mock.calls.length;
    const retry = must([...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry search"));
    await act(() => { retry.click(); retry.click(); });
    await wait(300);
    expect(apiMocks.search.mock.calls).toEqual([["handoff", ""], ["handoff", ""]]);
    await act(async () => { pending[1]?.ok({ results:[], truncated:false }); });
    expect(host.textContent).toContain("No matches");
    expect(count()).toBe("0 items");
    expect(host.textContent).not.toContain("Files could not read these search results.");
    expect(apiMocks.read.mock.calls).toHaveLength(readCount);
  });

  it.each(["scan already running", "debounce during refresh"] as const)("keeps search working during a watched-folder refresh (%s)", async order => {
    const original = await apiMocks.list.mock.results.at(-1)?.value;
    const listing = must(original, "initial folder list");
    let complete!: (value: typeof listing) => void;
    const refresh = new Promise<typeof listing>(resolve => { complete = resolve; });
    apiMocks.list.mockReturnValueOnce(refresh);
    const listCount = apiMocks.list.mock.calls.length;
    if (order === "scan already running") {
      await type("handoff");
      await wait(300);
    }
    try {
      act(() => must(sdk.onFolderChange, "watcher")());
      await wait(300);
      expect(apiMocks.list.mock.calls).toHaveLength(listCount + 1);
      if (order === "debounce during refresh") {
        await type("handoff");
        await wait(300);
      }
      expect(searched()).toEqual(["handoff"]);
      await act(async () => { must(pending[0]).ok(hit("handoff.md")); });
      await act(async () => { complete(listing); await refresh; });
      expect(names()).toEqual(["handoff.md"]);
      expect(host.textContent).not.toContain("Searching files…");
      expect(searched()).toEqual(["handoff"]);
    } finally { complete(listing); }
  });

  it("retries a failed Files search during a quiet same-folder refresh", async () => {
    await type("handoff");
    await wait(300);
    await act(async () => { must(pending[0]).fail(new Error("Fixture search could not finish")); await vi.advanceTimersByTimeAsync(0); });
    const retry = must([...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry search"));
    const listing = must(await apiMocks.list.mock.results.at(-1)?.value, "initial folder list");
    let complete!: (value: typeof listing) => void;
    const refresh = new Promise<typeof listing>(resolve => { complete = resolve; });
    apiMocks.list.mockReturnValueOnce(refresh);
    const listCount = apiMocks.list.mock.calls.length, fileReads = apiMocks.read.mock.calls.length;
    try {
      await act(() => { must(sdk.onFolderChange, "watcher")(); });
      await wait(300);
      expect(apiMocks.list.mock.calls).toHaveLength(listCount + 1);
      await act(() => { retry.click(); retry.click(); });
      expect(host.textContent).toContain("Searching files");
      await wait(300);
      expect(apiMocks.search.mock.calls).toEqual([["handoff", ""], ["handoff", ""]]);
      await act(async () => { must(pending[1]).ok(hit("handoff.md")); await vi.advanceTimersByTimeAsync(0); });
      expect(names()).toEqual(["handoff.md"]);
    } finally {
      await act(async () => { complete(listing); await refresh; });
    }
    expect(names()).toEqual(["handoff.md"]);
    expect(input().value).toBe("handoff");
    expect(apiMocks.read.mock.calls).toHaveLength(fileReads);
  });

  it.each(["pointer", "keyboard"])("opens a current Files search result during a quiet refresh (%s)", async route => {
    await type("handoff");
    await wait(300);
    await act(async () => { must(pending[0]).ok(hit("handoff.md")); await vi.advanceTimersByTimeAsync(0); });
    const row = must(host.querySelector<HTMLButtonElement>('[role="option"][title="handoff.md"]'));
    const listing = must(await apiMocks.list.mock.results.at(-1)?.value, "initial folder list");
    let complete!: (value: typeof listing) => void;
    const refresh = new Promise<typeof listing>(resolve => { complete = resolve; });
    apiMocks.list.mockReturnValueOnce(refresh);
    const listCount = apiMocks.list.mock.calls.length, reads = apiMocks.read.mock.calls.length;
    try {
      await act(() => { must(sdk.onFolderChange, "watcher")(); });
      await wait(300);
      expect(apiMocks.list.mock.calls).toHaveLength(listCount + 1);
      await act(async () => {
        if (route === "pointer") row.click();
        else {
          row.focus();
          row.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        }
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(apiMocks.read.mock.calls.slice(reads)).toEqual([["handoff.md"]]);
      expect(host.querySelector(".preview-path")?.textContent).toBe("handoff.md");
    } finally {
      await act(async () => { complete(listing); await refresh; });
    }
    expect(host.querySelector(".preview-path")?.textContent).toBe("handoff.md");
    expect(apiMocks.read.mock.calls.slice(reads)).toEqual([["handoff.md"]]);
    expect(apiMocks.search.mock.calls).toEqual([["handoff", ""]]);
  });

  it("runs one scan at a time and skips the queries typed while it ran, except the latest", async () => {
    for (const q of ["ref", "refa", "refac", "refactor"]) { await type(q); await wait(400); }
    expect(peak).toBe(1);
    expect(searched()).toEqual(["ref"]);
    await act(async () => { pending.find((p) => p.query === "ref")?.ok(hit("stale.md")); await vi.advanceTimersByTimeAsync(0); });
    expect(names()).not.toContain("stale.md"); // superseded: dropped
    expect(searched()).toEqual(["ref", "refactor"]);
    await act(async () => { pending.find((p) => p.query === "refactor")?.ok(hit("found.md")); await vi.advanceTimersByTimeAsync(0); });
    expect(names()).toEqual(["found.md"]);
    expect(peak).toBe(1);
  });

  it("waits for a 300 ms pause in typing", async () => {
    for (const q of ["a", "ab", "abc"]) { await type(q); await wait(200); }
    expect(searched()).toEqual([]);
    await wait(100);
    expect(searched()).toEqual(["abc"]);
  });

  it("clearing the query drops a late result and a late error", async () => {
    await type("todo");
    await wait(300);
    await type("");
    await act(async () => { pending[0]?.ok(hit("late.md")); await vi.advanceTimersByTimeAsync(0); });
    expect(names()).toEqual(["README.md"]);
    await type("fixme");
    await wait(300);
    await type("");
    await act(async () => { pending[1]?.fail(new Error("scan failed")); await vi.advanceTimersByTimeAsync(0); });
    expect(host.textContent).not.toContain("scan failed");
    expect(names()).toEqual(["README.md"]);
  });
});

it("drops an old workspace's delayed scan and starts the same search in the new workspace", async () => {
  await type("handoff");
  await wait(300);
  expect(pending).toHaveLength(1);
  // Let the new workspace's folder listing settle before its search debounce begins.
  await act(async () => { sdk.workspace = "local:b"; sdk.onContext?.(); await vi.advanceTimersByTimeAsync(0); });
  await wait(300);
  expect(pending).toHaveLength(1);
  await act(async () => { pending[0]?.ok(hit("old-private-match.md")); await vi.advanceTimersByTimeAsync(0); });
  expect(names()).not.toContain("old-private-match.md");
  expect(pending).toHaveLength(2);
  await act(async () => { pending[1]?.ok(hit("new-workspace-match.md")); await vi.advanceTimersByTimeAsync(0); });
  expect(names()).toEqual(["new-workspace-match.md"]);
});

it("does not open a search result from the old workspace before repaint", async () => {
  await type("handoff");
  await wait(300);
  await act(async () => { pending[0]?.ok(hit("same-relative-name.md")); });
  const old = must(host.querySelector<HTMLButtonElement>('[role="option"]'), "old search result");
  apiMocks.read.mockClear();
  await act(() => {
    sdk.workspace = "local:b";
    sdk.onContext?.();
    old.click();
  });
  expect(apiMocks.read).not.toHaveBeenCalled();
  expect(names()).not.toContain("same-relative-name.md");
});

it("does not open an old search result if the filter changes before the list repaints", async () => {
  await type("old");
  await wait(300);
  await act(async () => { pending[0]?.ok(hit("old-match.md")); });
  const old = host.querySelector<HTMLButtonElement>('[role="option"]');
  if (!old) throw new Error("Missing the old search result");
  apiMocks.read.mockClear();
  await act(() => {
    input().value = "new";
    input().dispatchEvent(new Event("input", { bubbles: true }));
    old.click();
    input().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  });
  expect(apiMocks.read).not.toHaveBeenCalledWith("old-match.md");
  await wait(300);
  await act(async () => { pending[1]?.ok(hit("new-match.md")); });
  const current = host.querySelector<HTMLButtonElement>('[role="option"]');
  if (!current) throw new Error("Missing the current search result");
  await act(() => current.click());
  expect(apiMocks.read).toHaveBeenCalledExactlyOnceWith("new-match.md");
});

it("does not offer the old file as a match while a new query is pending or fails", async () => {
  await type("before");
  await wait(300);
  await act(async () => { pending[0]?.ok(hit("earlier-query.md")); });
  expect(names()).toEqual(["earlier-query.md"]);
  expect(count()).toBe("1 items");
  await type("before");
  expect(names()).toEqual(["earlier-query.md"]);
  await type("after");
  expect(names()).toEqual([]);
  expect(count()).toBeUndefined();
  expect(host.textContent).toContain("Searching files");
  expect(host.textContent).not.toContain("No matches");
  await wait(300);
  await act(async () => { pending[1]?.fail(new Error("Fixture search unavailable")); await vi.advanceTimersByTimeAsync(0); });
  expect(names()).toEqual([]);
  expect(host.textContent).toContain("Fixture search unavailable");
  expect(host.textContent).not.toContain("Searching files");
  expect(host.textContent).not.toContain("No matches");
  await type("newest");
  await wait(300);
  await act(async () => { pending[2]?.ok({ results: [] }); await vi.advanceTimersByTimeAsync(0); });
  expect(host.textContent).toContain("No matches");
  expect(host.textContent).not.toContain("Fixture search unavailable");
});

it.each(["retry", "elsewhere"] as const)("retries a failed Files search without changing the query (focus on %s)", async focus => {
  await type("draft");
  await wait(300);
  await act(async () => { pending[0]?.fail(new Error("Fixture scan failed")); await vi.advanceTimersByTimeAsync(0); });
  expect(host.textContent).toContain("Fixture scan failed");
  expect(count()).toBeUndefined();
  const retry = [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry search");
  if (!retry) throw new Error("expected the Retry search button");
  const elsewhere = must(host.querySelector<HTMLButtonElement>('[aria-label="Open checkpoints"]'));
  await act(() => { (focus === "retry" ? retry : elsewhere).focus(); retry.click(); retry.click(); });
  expect(document.activeElement === (focus === "retry" ? input() : elsewhere)).toBe(true);
  expect(input().value).toBe("draft");
  expect(host.textContent).toContain("Searching files");
  expect(host.textContent).not.toContain("Fixture scan failed");
  await wait(300);
  expect(apiMocks.search.mock.calls).toEqual([["draft", ""], ["draft", ""]]);
  const reads = apiMocks.read.mock.calls.length;
  await act(async () => { elsewhere.focus(); pending[1]?.ok(hit("draft.md")); await vi.advanceTimersByTimeAsync(0); });
  expect(document.activeElement).toBe(elsewhere);
  expect(apiMocks.read).toHaveBeenCalledTimes(reads);
  expect(names()).toEqual(["draft.md"]);
  expect(count()).toBe("1 items");
  expect(peak).toBe(1);
});

it("says when a Files search stopped before checking all possible matches", async () => {
  await type("limited-empty");
  await wait(300);
  await act(async () => { pending[0]?.ok({ results: [], truncated: true }); await vi.advanceTimersByTimeAsync(0); });
  expect(host.textContent).toContain("No matches in the files checked");
  expect(host.textContent).toContain("Search was incomplete. Try searching a smaller folder.");

  await type("limited-with-results");
  await wait(300);
  await act(async () => { pending[1]?.ok({ ...hit("one-match.md"), truncated: true }); await vi.advanceTimersByTimeAsync(0); });
  expect(names()).toEqual(["one-match.md"]);
  expect(host.textContent).toContain("Search was incomplete. Try searching a smaller folder.");

  await type("complete-empty");
  await wait(300);
  await act(async () => { pending[2]?.ok({ results: [], truncated: false }); await vi.advanceTimersByTimeAsync(0); });
  expect(host.textContent).toContain("No matches");
  expect(host.textContent).not.toContain("in the files checked");
  expect(host.textContent).not.toContain("Search was incomplete");
});

it("searches Files only after the input method commits the text", async () => {
  const field = input();
  const compose = (name: "compositionstart" | "compositionend") =>
    act(() => { field.dispatchEvent(new CompositionEvent(name, { bubbles: true })); });
  await compose("compositionstart");
  await type("sh");
  await wait(400);
  expect(searched()).toEqual([]);
  await type("資料");
  await act(() => {
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }));
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true }));
  });
  expect(field.value).toBe("資料");
  await wait(400);
  expect(searched()).toEqual([]);
  await compose("compositionend");
  await wait(300);
  expect(searched()).toEqual(["資料"]);
  await act(async () => { pending[0]?.ok(hit("資料.md")); await vi.advanceTimersByTimeAsync(0); });
  expect(names()).toEqual(["資料.md"]);
});

it.each(["quick filter", "Escape"])("retires old Files search rows when clearing with %s", async action => {
  await type("retired");
  await wait(300);
  await act(async () => { pending[0]?.ok(hit("retired.md")); });
  const old = must(host.querySelector<HTMLButtonElement>('[role="option"]'));
  const filter = must([...host.querySelectorAll<HTMLButtonElement>(".quick-filters button")].find(b => b.textContent === "Files"));
  expect(old.textContent).toContain("retired.md");
  apiMocks.read.mockClear();
  await act(() => {
    if (action === "quick filter") filter.click();
    else input().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    old.click();
  });
  expect(apiMocks.read).not.toHaveBeenCalled();
  expect(input().value).toBe("");
  expect(names()).toEqual(["README.md"]);
  await type("current");
  await wait(300);
  await act(async () => { pending[1]?.ok(hit("current.md")); });
  await act(() => must(host.querySelector<HTMLButtonElement>('[role="option"]')).click());
  expect(apiMocks.read).toHaveBeenCalledExactlyOnceWith("current.md");
});

it("requires a fresh Files result when the query changes away and back before repaint", async () => {
  await type("same");
  await wait(300);
  await act(async () => { pending[0]?.ok(hit("previous.md")); });
  const old = must(host.querySelector<HTMLButtonElement>('[role="option"]'));
  apiMocks.read.mockClear();
  await act(() => {
    for (const value of ["elsewhere", "same"]) {
      input().value = value;
      input().dispatchEvent(new Event("input", { bubbles: true }));
    }
    old.click();
  });
  expect(apiMocks.read).not.toHaveBeenCalled();
  expect(names()).toEqual([]);
  await wait(300);
  expect(searched()).toEqual(["same", "same"]);
  await act(async () => { pending[1]?.ok(hit("current.md")); });
  await act(() => must(host.querySelector<HTMLButtonElement>('[role="option"]')).click());
  expect(apiMocks.read).toHaveBeenCalledExactlyOnceWith("current.md");
});

it("does not open an old folder's Files search result while navigating", async () => {
  const folder = { path: "docs", name: "docs", kind: "dir", size: 0, mtime: 1, hidden: false, blocked: false };
  apiMocks.list.mockResolvedValueOnce({ path: "", entries: [folder] });
  await act(() => render(<App key="folder-search" />, host));
  await wait(0);
  apiMocks.list.mockResolvedValueOnce({ path: "docs", entries: [] });
  await act(async () => must(host.querySelector<HTMLButtonElement>('[role="option"]'), "a search result").click());
  await type("target");
  await wait(300);
  await act(async () => { pending[0]?.ok(hit("docs/old.md")); });
  const old = must(host.querySelector<HTMLButtonElement>('[role="option"]'), "a search result");
  expect(old.textContent).toContain("old.md");
  let opened!: (value: { path: string; entries: typeof folder[] }) => void;
  const opening = new Promise<{ path: string; entries: typeof folder[] }>(resolve => { opened = resolve; });
  apiMocks.list.mockReturnValueOnce(opening);
  apiMocks.read.mockClear();
  const root = must(host.querySelector<HTMLButtonElement>('nav[aria-label="Breadcrumbs"] button'), "the root breadcrumb");
  await act(() => { root.click(); old.click(); });
  expect(apiMocks.read).not.toHaveBeenCalled();
  expect(names()).not.toContain("old.md");
  await act(async () => { opened({ path: "", entries: [folder] }); await opening; });
  await wait(0);
  await wait(300);
  expect(apiMocks.search.mock.calls).toEqual([["target", "docs"], ["target", ""]]);
  await act(async () => { pending[1]?.ok(hit("current.md")); });
  await act(() => must(host.querySelector<HTMLButtonElement>('[role="option"]'), "a search result").click());
  expect(apiMocks.read).toHaveBeenCalledExactlyOnceWith("current.md");
});
