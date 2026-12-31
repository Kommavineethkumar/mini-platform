// @vitest-environment happy-dom
// Coming back to the Editor (visibility + focus) re-checks open files and re-lists the tree: what that costs and what it must keep.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { loadEditorCore } from "../src/editorCoreLazy";
import { WORKSPACE } from "../src/paths";

const mocks = vi.hoisted(() => ({ call: vi.fn(), write: vi.fn(), cap: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
const listeners = vi.hoisted(() => new Map<string, (data: unknown) => void>());
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, cap: mocks.cap, call: mocks.call, context: { workspace: "ws-a" }, view: {}, ui: { setTitle: () => {}, toast: () => {} }, handle: () => () => {},
  on: (event: string, cb: (data: unknown) => void) => { listeners.set(event, cb); return () => { listeners.delete(event); }; },
} }));

let root: HTMLDivElement;
let disk: Record<string, { text: string; mtime: number }>;
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("expected value is missing"); return x; };
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const click = async (selector: string) => { const el = root.querySelector<HTMLElement>(selector); expect(el).toBeTruthy(); await act(async () => { el!.click(); }); await flush(); };
const emit = (event: string, data: unknown) => act(async () => { listeners.get(event)?.(data); });
const comeBack = async () => {
  await emit("visibility", true);
  await act(async () => { window.dispatchEvent(new Event("focus")); });
};
const view = () => EditorView.findFromDOM(root.querySelector(".cm-editor")!)!;
const calls = (fn: typeof mocks.stat) => fn.mock.calls.length;
const deferred = <T,>() => { let resolve!: (v: T) => void; const promise = new Promise<T>((r) => { resolve = r; }); return { promise, resolve }; };

const ROOT = [{ name: "d1", kind: "dir" }, { name: "d2", kind: "dir" }, { name: "a.txt", kind: "file" }, { name: "b.txt", kind: "file" }];
function setupDisk() {
  disk = { "a.txt": { text: "a", mtime: 1 }, "b.txt": { text: "b", mtime: 1 } };
  mocks.list.mockImplementation(async (p: string) => p.endsWith("d1") ? [{ name: "x.txt", kind: "file" }] : p.endsWith("d2") ? [{ name: "y.txt", kind: "file" }] : ROOT);
  mocks.stat.mockImplementation(async (p: string) => { const f = disk[p.split("/").pop()!]; return { kind: "file", size: f?.text.length ?? 1, mtime: f?.mtime ?? 1 }; });
  mocks.read.mockImplementation(async (p: string) => disk[p.split("/").pop()!]?.text ?? "");
}

// The editor chunk is read once, before the first test: on a busy computer it takes longer than a tab may take to show.
beforeAll(async () => { await loadEditorCore(); }, 60_000);
beforeEach(async () => {
  localStorage.clear(); listeners.clear(); vi.clearAllMocks(); setupDisk();
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.querySelector('.trow[title="a.txt"]')).toBeTruthy());
  await click('.trow[title="a.txt"]'); await click('.trow[title="b.txt"]');
  await click('.trow[title="d1"]'); await click('.trow[title="d2"]');
  await vi.waitFor(() => {
    expect(root.querySelector('.tab[title="a.txt"]')).toBeTruthy();
    expect(root.querySelector('.tab[title="b.txt"]')).toBeTruthy();
    expect(root.querySelector('.trow[title="d1/x.txt"]')).toBeTruthy();
    expect(root.querySelector('.trow[title="d2/y.txt"]')).toBeTruthy();
  });
  vi.clearAllMocks(); setupDisk();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("navigates visible file-tree rows with arrow keys and Home or End without opening them", async () => {
  const row = (path: string): HTMLButtonElement => {
    const button = root.querySelector<HTMLButtonElement>(`.trow[title="${path}"]`);
    if (!button) throw new Error(`Missing file tree row: ${path}`);
    return button;
  };
  const key = (key: string, init: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    act(() => { document.activeElement?.dispatchEvent(e); });
    return e;
  };
  row("d1").focus();
  expect(key("ArrowDown").defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(row("d1/x.txt"));
  expect(key("ArrowDown", { ctrlKey: true }).defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(row("d1/x.txt"));
  key("ArrowDown");
  expect(document.activeElement).toBe(row("d2"));
  key("End");
  expect(document.activeElement).toBe(row("b.txt"));
  key("ArrowUp");
  expect(document.activeElement).toBe(row("a.txt"));
  key("Home");
  expect(document.activeElement).toBe(row("d1"));
  expect(mocks.read).not.toHaveBeenCalled();
});

it("one return to the app probes each open file once and lists each shown folder once", async () => {
  await comeBack();
  await vi.waitFor(() => {
    expect(calls(mocks.stat)).toBe(2);
    expect(calls(mocks.list)).toBe(3); // the folder itself and the two expanded ones
  });
});

it("returns while a probe is still running share it instead of piling up", async () => {
  const gate = deferred<{ kind: string; size: number; mtime: number }>();
  mocks.stat.mockImplementationOnce(() => gate.promise);
  await emit("visibility", true);
  await act(async () => { window.dispatchEvent(new Event("focus")); window.dispatchEvent(new Event("focus")); });
  await emit("visibility", true);
  expect(calls(mocks.stat)).toBe(2); // both open files' probes run in parallel once, shared across extra returns
  await act(async () => { gate.resolve({ kind: "file", size: 1, mtime: 1 }); }); await flush();
  expect(calls(mocks.stat)).toBe(2);
});

it("does not probe or list while hidden, and catches up when shown again", async () => {
  await emit("visibility", false);
  await act(async () => { window.dispatchEvent(new Event("focus")); }); await flush();
  expect(calls(mocks.stat)).toBe(0);
  expect(calls(mocks.list)).toBe(0);
  disk["b.txt"] = { text: "changed outside", mtime: 2 }; // b.txt is the open tab
  await emit("visibility", true); await flush();
  expect(view().state.doc.toString()).toBe("changed outside");
});

it("reloads a clean file changed outside and flags a dirty one without touching its buffer", async () => {
  await click('.trow[title="a.txt"]');
  act(() => { view().dispatch({ changes: { from: 1, insert: "!" } }); }); await flush();
  disk["a.txt"] = { text: "theirs", mtime: 2 }; disk["b.txt"] = { text: "bee", mtime: 2 };
  await comeBack();
  await vi.waitFor(() => expect(root.querySelector('.ed-ext[data-tone="warn"]')?.textContent).toContain("changed on disk"));
  expect(view().state.doc.toString()).toBe("a!");
  await click('.trow[title="b.txt"]');
  await vi.waitFor(() => expect(view().state.doc.toString()).toBe("bee"));
});

it("keeps what was typed while the probe was in flight", async () => {
  await click('.trow[title="a.txt"]');
  const gate = deferred<{ kind: string; size: number; mtime: number }>();
  mocks.stat.mockImplementationOnce(() => gate.promise);
  await emit("visibility", true);
  act(() => { view().dispatch({ changes: { from: 1, insert: "typed" } }); }); await flush();
  disk["a.txt"] = { text: "theirs", mtime: 2 };
  await act(async () => { gate.resolve({ kind: "file", size: 6, mtime: 2 }); }); await flush();
  expect(view().state.doc.toString()).toBe("atyped");
});

it("lists a folder one at a time and shows the newest listing", async () => {
  const first = deferred<unknown[]>();
  mocks.list.mockImplementationOnce(() => first.promise);
  await emit("visibility", true);
  await click('[aria-label="Refresh files"]'); // explicit: must reflect what is on disk now, so it follows the running listing
  await click('[aria-label="Refresh files"]');
  const rootCalls = () => mocks.list.mock.calls.filter(([p]) => !String(p).endsWith("d1") && !String(p).endsWith("d2")).length;
  expect(rootCalls()).toBe(1);
  mocks.list.mockImplementation(async (p: string) => p.endsWith("d1") || p.endsWith("d2") ? [] : [{ name: "new.txt", kind: "file" }]);
  await act(async () => { first.resolve([{ name: "stale.txt", kind: "file" }]); }); await flush();
  expect(rootCalls()).toBe(2); // one follow-up however many refreshes were asked for
  expect(root.querySelector('.trow[title="new.txt"]')).toBeTruthy();
  expect(root.querySelector('.trow[title="stale.txt"]')).toBeNull();
});

it("keeps focused files visible when an expanded folder refresh fails", async () => {
  const child = must(root.querySelector<HTMLButtonElement>('.trow[title="d1/x.txt"]'));
  await act(() => child.focus());
  const previous = must(mocks.list.getMockImplementation());
  let reads = 0;
  mocks.list.mockImplementation(async (path: string) => {
    if (path.endsWith("/d1") && ++reads === 1) throw Object.assign(new Error("Synthetic folder read failed"), { code:"timeout" });
    return previous(path);
  });
  await emit("visibility", true);
  await vi.waitFor(() => expect(root.textContent).toContain("Synthetic folder read failed"));
  expect(root.querySelector('.trow[title="d1/x.txt"]')).toBe(child);
  expect(document.activeElement).toBe(child);
  expect(root.textContent).toContain("Showing last loaded files.");
  const before = mocks.list.mock.calls.length;
  const retry = must(root.querySelector<HTMLButtonElement>('[aria-label="Retry reading d1"]'));
  await act(async () => { retry.click(); retry.click(); });
  await vi.waitFor(() => expect(root.textContent).not.toContain("Synthetic folder read failed"));
  expect(mocks.list.mock.calls.slice(before).map(([path]) => String(path).split("/").pop())).toEqual(["d1"]);
  expect(root.querySelector('.trow[title="d1/x.txt"]')).toBe(child);
  expect(mocks.write).not.toHaveBeenCalled();
});

it.each(["capability_not_granted", "forbidden", "not_found", undefined])("clears old folder rows on a non-transient read failure: %s", async code => {
  const previous = must(mocks.list.getMockImplementation());
  mocks.list.mockImplementation(async (path: string) => {
    if (path.endsWith("/d1")) throw Object.assign(new Error("Could not read the folder"), { code });
    return previous(path);
  });
  await emit("visibility", true);
  await vi.waitFor(() => expect(root.querySelector('[aria-label="Retry reading d1"]')).not.toBeNull());
  expect(root.querySelector('.trow[title="d1/x.txt"]')).toBeNull();
  expect(root.querySelector('.trow[title="d2/y.txt"]')).not.toBeNull();
  expect(root.textContent).not.toContain("Showing last loaded files.");
  expect(mocks.write).not.toHaveBeenCalled();
});

it("drops a listing that finishes after the workspace changed", async () => {
  const slow = deferred<unknown[]>();
  mocks.list.mockImplementationOnce(() => slow.promise);
  await emit("visibility", true);
  mocks.list.mockImplementation(async () => [{ name: "other.txt", kind: "file" }]);
  await emit("context", { workspace: "ws-b" }); await flush();
  await act(async () => { slow.resolve([{ name: "old-ws.txt", kind: "file" }]); }); await flush();
  expect(root.querySelector('.trow[title="other.txt"]')).toBeTruthy();
  expect(root.querySelector('.trow[title="old-ws.txt"]')).toBeNull();
  const listed = calls(mocks.list);
  await comeBack(); // the new workspace is not stuck behind the old one's work
  await vi.waitFor(() => expect(calls(mocks.list)).toBeGreaterThan(listed));
});

it("keeps the draft and disk contents when saving after an external edit", async () => {
  await click('.trow[title="a.txt"]');
  act(() => { view().dispatch({ changes:{ from:1, insert:" local draft" } }); });
  await flush();
  disk["a.txt"] = { text:"newer disk version", mtime:2 };
  await comeBack();
  await vi.waitFor(() => expect(root.querySelector('.ed-ext[data-tone="warn"]')?.textContent).toContain("changed on disk"));
  const save = must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Save"));
  await act(async () => save.click());
  await flush();
  expect(mocks.write).not.toHaveBeenCalled();
  expect(view().state.doc.toString()).toBe("a local draft");
  expect(disk["a.txt"]?.text).toBe("newer disk version");
});


it("creates a copy without replacing the disk version or losing newer typing", async () => {
  await click('.trow[title="a.txt"]');
  act(() => { view().dispatch({ changes:{ from:1, insert:" local draft" } }); });
  await flush();
  disk["a.txt"] = { text:"newer disk version", mtime:2 };
  await comeBack();
  const btn = (label:string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label)!;
  await vi.waitFor(() => expect(btn("Save a copy")).toBeTruthy());
  await act(() => btn("Save a copy").click());
  const name = must(root.querySelector<HTMLInputElement>('input[placeholder="notes.md or src/snippet.ts"]'));
  const fill = (value:string) => act(() => { name.value = value; name.dispatchEvent(new Event("input", { bubbles:true })); });
  mocks.cap.mockRejectedValueOnce(new Error("File already exists."));
  await fill("a.txt");
  await act(async () => btn("Create copy").click());
  await vi.waitFor(() => expect(root.textContent).toContain("File already exists."));
  expect(view().state.doc.toString()).toBe("a local draft");
  const created = deferred<unknown>();
  mocks.cap.mockImplementationOnce(() => created.promise);
  await fill("copy.txt");
  const copy = btn("Create copy");
  await act(() => { copy.click(); copy.click(); });
  act(() => { view().dispatch({ changes:{ from:13, insert:" and newer typing" } }); });
  await act(async () => { created.resolve({}); });
  const calls = mocks.cap.mock.calls.filter(([cap, op]) => cap === "host.fs" && op === "create");
  expect(calls).toEqual([
    ["host.fs", "create", { path:`${WORKSPACE}/a.txt`, content:"a local draft", createDirs:true }],
    ["host.fs", "create", { path:`${WORKSPACE}/copy.txt`, content:"a local draft", createDirs:true }],
  ]);
  expect(mocks.write).not.toHaveBeenCalled();
  expect(disk["a.txt"]?.text).toBe("newer disk version");
  expect(view().state.doc.toString()).toBe("a local draft and newer typing");
});

it("dismisses a pending file copy when the workspace switches", async () => {
  await click('.trow[title="a.txt"]');
  act(() => { view().dispatch({ changes:{ from:1, insert:" local draft" } }); });
  await flush();
  disk["a.txt"] = { text:"newer disk version", mtime:2 };
  await comeBack();
  const btn = (label:string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label)!;
  await vi.waitFor(() => expect(btn("Save a copy")).toBeTruthy());
  await act(() => btn("Save a copy").click());
  const name = must(root.querySelector<HTMLInputElement>('input[placeholder="notes.md or src/snippet.ts"]'));
  await act(() => { name.value = "copy.txt"; name.dispatchEvent(new Event("input", { bubbles:true })); });
  const created = deferred<unknown>();
  mocks.cap.mockImplementationOnce(() => created.promise);
  await act(() => btn("Create copy").click());
  await emit("context", { workspace:"ws-b" });
  expect(btn("Create copy")).toBeUndefined();
  expect(root.querySelector('[role="dialog"]')).toBeNull();
  await act(async () => { created.resolve({}); }); await flush();
  expect(root.querySelector('[role="dialog"]')).toBeNull();
  expect(mocks.cap.mock.calls.filter(([cap, op]) => cap === "host.fs" && op === "create")).toHaveLength(1);
  expect(mocks.write).not.toHaveBeenCalled();
});

it("checks disk contents immediately before saving even when no change was announced", async () => {
  await click('.trow[title="a.txt"]');
  act(() => { view().dispatch({ changes:{ from:1, insert:" local draft" } }); });
  await flush();
  disk["a.txt"] = { text:"x", mtime:1 }; // changed contents, same size and timestamp, no visibility or watch event
  const save = must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Save"));
  await act(async () => save.click());
  await flush();
  expect(mocks.write).not.toHaveBeenCalled();
  expect(view().state.doc.toString()).toBe("a local draft");
  expect(disk["a.txt"]?.text).toBe("x");
  expect(root.textContent).toContain("Save a copy");
});

it("shows only what differs between two long versions", async () => {
  const long = Array.from({ length: 3000 }, (_, i) => `line ${i}`);
  await click('.trow[title="a.txt"]');
  disk["a.txt"] = { text: long.join("\n"), mtime: 2 }; await comeBack();
  await vi.waitFor(() => expect(view().state.doc.lines).toBe(3000));
  act(() => { view().dispatch({ changes: { from: 6, insert: "\nmine" } }); });
  await flush();
  disk["a.txt"] = { text: long.map((l, i) => (i === 2000 ? "theirs" : l)).join("\n"), mtime: 3 };
  await comeBack();
  const btn = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
  await vi.waitFor(() => expect(btn("Compare versions")).toBeTruthy());
  await act(async () => { btn("Compare versions")?.click(); });
  const box = () => root.querySelector('[aria-label="What differs between the disk version and your draft"]');
  await vi.waitFor(() => expect(box()).toBeTruthy());
  const rows = (kind: string) => [...(box()?.querySelectorAll(`.dr.${kind} .tx`) ?? [])].map((r) => r.textContent);
  expect([rows("add"), rows("del"), rows("ctx").length < 20]).toEqual([["mine", "line 2000"], ["theirs"], true]);
  expect(root.querySelector(".ed-cmp-sum")?.textContent).toBe("− 1 line only on disk+ 2 lines only in your draft");
  expect(mocks.write).not.toHaveBeenCalled();
});

it("compares the disk version, then preserves a newer disk change when Save is attempted", async () => {
  await click('.trow[title="a.txt"]');
  act(() => { view().dispatch({ changes:{ from:1, insert:" local draft" } }); });
  await flush();
  disk["a.txt"] = { text:"different disk version", mtime:2 };
  await comeBack();
  const btn = (label:string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label)!;
  await vi.waitFor(() => expect(btn("Compare versions")).toBeTruthy());
  await act(async () => btn("Compare versions").click());
  expect(root.querySelector('[aria-label="Disk version"] pre')?.textContent).toBe("different disk version");
  expect(root.querySelector('[aria-label="Your draft"] pre')?.textContent).toBe("a local draft");
  await act(() => btn("Back to draft").click());
  disk["a.txt"] = { text:"another writer saved after the comparison", mtime:3 };
  act(() => { view().dispatch({ changes:{ from:13, insert:" with newest typing" } }); });
  await act(() => btn("Save").click()); await flush();
  expect(root.textContent).toContain("has not overwritten it");
  expect(view().state.doc.toString()).toBe("a local draft with newest typing");
  expect(disk["a.txt"]?.text).toBe("another writer saved after the comparison");
  expect(mocks.write).not.toHaveBeenCalled();
});

it("ignores a late disk comparison after switching away and returning to the same tab", async () => {
  await click('.trow[title="a.txt"]');
  act(() => { view().dispatch({ changes: { from: 1, insert: " local draft" } }); });
  await flush();
  disk["a.txt"] = { text: "different disk version", mtime: 2 };
  await comeBack();

  const btn = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label)!;
  await vi.waitFor(() => expect(btn("Compare versions")).toBeTruthy());
  const read = deferred<string>();
  mocks.read.mockImplementationOnce(() => read.promise);
  await act(() => btn("Compare versions").click());
  await click('.trow[title="b.txt"]');
  expect(view().state.doc.toString()).toBe("b");
  await click('.trow[title="a.txt"]');
  await act(async () => { read.resolve("late old comparison"); });
  await flush();

  expect(root.querySelector('[role="dialog"]')).toBeNull();
  expect(view().state.doc.toString()).toBe("a local draft");
  expect(mocks.write).not.toHaveBeenCalled();
  await act(async () => btn("Compare versions").click());
  expect(root.querySelector('[aria-label="Disk version"] pre')?.textContent).toBe("different disk version");
});

it("retries Quick Open when the workspace could not be indexed", async () => {
  mocks.list.mockRejectedValueOnce(new Error("Synthetic workspace listing unavailable"));
  await click('[aria-label^="Quick open"]');
  const input = must(root.querySelector<HTMLInputElement>('input[aria-label="Go to file"]'));
  await act(() => { input.value = "current"; input.dispatchEvent(new Event("input", { bubbles:true })); });
  await vi.waitFor(() => expect(root.textContent).toContain("Could not index workspace files"));
  expect(root.textContent).not.toContain("No file matches");
  expect(mocks.list).toHaveBeenCalledTimes(1);
  mocks.list.mockResolvedValueOnce([{ name:"current.txt", kind:"file" }]);
  const retry = must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry file index"));
  await act(async () => { retry.click(); retry.click(); });
  await vi.waitFor(() => expect(root.querySelector('[role="listbox"] [role="option"]')?.textContent).toBe("current.txt"));
  expect(input.value).toBe("current");
  expect(document.activeElement).toBe(input);
  expect(mocks.list).toHaveBeenCalledTimes(2);
  expect(mocks.write).not.toHaveBeenCalled();
});

it("keeps Quick Open on the new workspace when a previous index arrives late", async () => {
  const old = deferred<unknown[]>();
  mocks.list.mockImplementationOnce(() => old.promise);
  const open = () => click('[aria-label^="Quick open"]');
  await open();
  await vi.waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(1));
  mocks.list.mockImplementation(async () => [{ name: "current.txt", kind: "file" }]);
  await emit("context", { workspace: "ws-b" });
  await open();
  const results = () => [...root.querySelectorAll('[role="listbox"] [role="option"]')].map(row => row.textContent);
  await vi.waitFor(() => expect(results()).toEqual(["current.txt"]));
  await act(async () => { old.resolve([{ name: "abandoned.txt", kind: "file" }, { name: "old-only", kind: "dir" }]); });
  await flush();
  expect(results()).toEqual(["current.txt"]);
  expect(mocks.list.mock.calls.some(([path]) => String(path).endsWith("old-only"))).toBe(false);
});

it.each(["list", "wrong file", "diff"] as const)("does not claim checkpoint status from an incomplete %s response", async incomplete => {
  const cp = { id:"cp_a", path:"b.txt" };
  let lists = 0;
  mocks.call.mockReset().mockImplementation(async (action: string) => {
    if (action === "files.checkpoint.list.v1") {
      if (++lists === 1 && incomplete === "list") return {};
      return { checkpoints: [lists === 1 && incomplete === "wrong file" ? { ...cp, path:"other.txt" } : cp] };
    }
    if (action === "files.checkpoint.diff.v1") return lists === 1 ? {} : { diff:"" };
  });
  const control = (name: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name)!;
  const press = (name: string) => act(async () => control(name).click());
  try {
    await press("Changes"); await press("Last checkpoint");
    await vi.waitFor(() => expect(root.textContent).toContain("Can't compare with a checkpoint"));
    expect(root.textContent).not.toContain("No checkpoint yet");
    expect(root.textContent).not.toContain("No changes since the checkpoint");
    const calls = () => mocks.call.mock.calls.filter(([name]) => name.startsWith("files.checkpoint."));
    expect(calls().filter(([name]) => name.endsWith("diff.v1"))).toHaveLength(incomplete === "diff" ? 1 : 0);
    const retry = control("Retry comparison");
    await act(async () => { retry.click(); retry.click(); });
    await vi.waitFor(() => expect(root.textContent).toContain("No changes since the checkpoint"));
    expect(lists).toBe(2);
    expect(calls().slice(-2)).toEqual([
      ["files.checkpoint.list.v1", { path:"b.txt", limit:1 }],
      ["files.checkpoint.diff.v1", { id:"cp_a" }],
    ]);
    expect(mocks.write).not.toHaveBeenCalled();
  } finally { mocks.call.mockReset(); }
});

it("retires a canceled Editor copy and uses the latest name on a fresh confirmation", async () => {
  await click('.trow[title="a.txt"]');
  act(() => { view().dispatch({ changes: { from: 1, insert: " local draft" } }); });
  await flush();
  disk["a.txt"] = { text: "different disk version", mtime: 2 };
  await comeBack();
  const button = (label: string) => {
    const found = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!found) throw new Error(`Missing control: ${label}`);
    return found;
  };
  const fill = (value: string) => {
    const input = root.querySelector<HTMLInputElement>('input[placeholder="notes.md or src/snippet.ts"]');
    if (!input) throw new Error("Missing copy name");
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await vi.waitFor(() => expect(button("Save a copy")).toBeTruthy());
  await act(() => button("Save a copy").click());
  await act(() => fill("canceled.txt"));
  await act(() => { const stale = button("Create copy"); button("Cancel").click(); stale.click(); });
  expect(mocks.cap.mock.calls.filter(([cap, op]) => cap === "host.fs" && op === "create")).toEqual([]);
  expect(view().state.doc.toString()).toBe("a local draft");

  await act(() => button("Save a copy").click());
  await act(() => fill("old-name.txt"));
  await act(() => { const create = button("Create copy"); fill("reviewed.txt"); create.click(); create.click(); });
  expect(mocks.cap.mock.calls.filter(([cap, op]) => cap === "host.fs" && op === "create"))
    .toEqual([["host.fs", "create", { path: `${"$"}{workspace}/reviewed.txt`, content: "a local draft", createDirs: true }]]);
  expect(mocks.write).not.toHaveBeenCalled();
  expect(disk["a.txt"]?.text).toBe("different disk version");
});

it("keeps text entered after requesting a disk reload until a fresh discard", async () => {
  await click('.trow[title="a.txt"]');
  act(() => view().dispatch({ changes: { from: 1, insert: " earlier draft" } }));
  disk["a.txt"] = { text: "teammate disk version", mtime: 2 };
  await comeBack();
  await vi.waitFor(() => expect(root.querySelector('.ed-ext[data-tone="warn"]')?.textContent).toContain("changed on disk"));
  const discard = () => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === "Discard draft and load disk version");
  const held = deferred<string>();
  mocks.read.mockImplementationOnce(() => held.promise);
  try {
    await act(() => discard()?.click());
    await vi.waitFor(() => expect(mocks.read.mock.calls.some(([path]) => path.endsWith("a.txt"))).toBe(true));
    act(() => view().dispatch({ changes: { from: view().state.doc.length, insert: " + new typing" } }));
    await act(async () => { held.resolve("teammate disk version"); await held.promise; });
    await flush();
    expect(view().state.doc.toString()).toBe("a earlier draft + new typing");
    expect(discard()).toBeDefined();
    await act(() => discard()?.click());
    await vi.waitFor(() => expect(view().state.doc.toString()).toBe("teammate disk version"));
    expect(mocks.write).not.toHaveBeenCalled();
  } finally { held.resolve("teammate disk version"); }
});
