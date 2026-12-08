// @vitest-environment happy-dom
// Coming back to the Editor (visibility + focus) re-checks open files and re-lists the tree: what that costs and what it must keep.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";

const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
const listeners = vi.hoisted(() => new Map<string, (data: unknown) => void>());
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, context: { workspace: "ws-a" }, view: {}, ui: { setTitle: () => {}, toast: () => {} }, handle: () => () => {},
  on: (event: string, cb: (data: unknown) => void) => { listeners.set(event, cb); return () => { listeners.delete(event); }; },
} }));

let root: HTMLDivElement;
let disk: Record<string, { text: string; mtime: number }>;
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

beforeEach(async () => {
  localStorage.clear(); listeners.clear(); vi.clearAllMocks(); setupDisk();
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.querySelector('.trow[title="a.txt"]')).toBeTruthy());
  await click('.trow[title="a.txt"]'); await click('.trow[title="b.txt"]');
  await click('.trow[title="d1"]'); await click('.trow[title="d2"]');
  await vi.waitFor(() => {
    expect(root.querySelector('[role="tab"][title="a.txt"]')).toBeTruthy();
    expect(root.querySelector('[role="tab"][title="b.txt"]')).toBeTruthy();
    expect(root.querySelector('.trow[title="d1/x.txt"]')).toBeTruthy();
    expect(root.querySelector('.trow[title="d2/y.txt"]')).toBeTruthy();
  });
  vi.clearAllMocks(); setupDisk();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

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
