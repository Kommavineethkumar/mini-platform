// @vitest-environment happy-dom
// What showing the Editor again costs with 8 open files and 5 expanded folders: host calls and Tree renders.
// A short park re-checks the open files (a change made meanwhile must still show) but skips re-listing the tree; a long
// park re-lists, and a listing that equals the one on screen keeps the tree from rendering again.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";

const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), treeRenders: 0 }));
const listeners = vi.hoisted(() => new Map<string, (data: unknown) => void>());
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
// The real Tree behind a counter that memoises the same way, so it counts only renders its props asked for.
vi.mock("../src/Tree", async (orig) => {
  const real = await orig<typeof import("../src/Tree")>();
  const { h } = await import("preact");
  const { memo } = await import("preact/compat");
  return { ...real, Tree: memo((p: Parameters<typeof real.Tree>[0]) => { mocks.treeRenders++; return h(real.Tree, p); }) };
});
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, context: { workspace: "ws-a" }, view: {}, ui: { setTitle: () => {}, toast: () => {} }, handle: () => () => {},
  on: (event: string, cb: (data: unknown) => void) => { listeners.set(event, cb); return () => { listeners.delete(event); }; },
} }));

const FILES = Array.from({ length: 8 }, (_, i) => `f${i + 1}.txt`);
const DIRS = Array.from({ length: 5 }, (_, i) => `d${i + 1}`);
const ROOT = [...DIRS.map((name) => ({ name, kind: "dir" })), ...FILES.map((name) => ({ name, kind: "file" }))];
const sub = (dir: string) => [{ name: `${dir}-x.txt`, kind: "file" }, { name: `${dir}-y.txt`, kind: "file" }];

let root: HTMLDivElement;
let disk: Record<string, { text: string; mtime: number }>;
let rootListing: { name: string; kind: string }[];
let offset = 0;
const NOW = 1_700_000_000_000;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const click = async (selector: string) => { const el = root.querySelector<HTMLElement>(selector); expect(el).toBeTruthy(); await act(async () => { el?.click(); }); await flush(); };
const emit = (event: string, data: unknown) => act(async () => { listeners.get(event)?.(data); });
/** Hidden for `ms`, then shown: the clock the editor reads moves, the test does not wait. */
const park = async (ms: number) => { await emit("visibility", false); offset += ms; await emit("visibility", true); await flush(); };
const view = (): EditorView => { const dom = root.querySelector<HTMLElement>(".cm-editor"); const v = dom ? EditorView.findFromDOM(dom) : null; if (!v) throw new Error("no editor"); return v; };
const leaf = (p: string): string => p.split("/").pop() ?? p;
const calls = (fn: typeof mocks.stat) => fn.mock.calls.length;
const measure = (label: string) => console.info(`[editor show cost] ${label}: stat=${calls(mocks.stat)} list=${calls(mocks.list)} read=${calls(mocks.read)} treeRenders=${mocks.treeRenders}`);

function setupDisk() {
  disk = Object.fromEntries(FILES.map((f) => [f, { text: f, mtime: 1 }]));
  rootListing = ROOT;
  mocks.list.mockImplementation(async (p: string) => { const d = DIRS.find((x) => p.endsWith(x)); return d ? sub(d) : rootListing; });
  mocks.stat.mockImplementation(async (p: string) => { const f = disk[leaf(p)]; return { kind: "file", size: f?.text.length ?? 1, mtime: f?.mtime ?? 1 }; });
  mocks.read.mockImplementation(async (p: string) => disk[leaf(p)]?.text ?? "");
}

beforeEach(async () => {
  localStorage.clear(); listeners.clear(); vi.clearAllMocks(); setupDisk(); offset = 0;
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.querySelector(`.trow[title="${FILES[0]}"]`)).toBeTruthy());
  for (const f of FILES) await click(`.trow[title="${f}"]`);
  for (const d of DIRS) await click(`.trow[title="${d}"]`);
  await vi.waitFor(() => {
    for (const f of FILES) expect(root.querySelector(`[role="listitem"][title="${f}"]`)).toBeTruthy();
    for (const d of DIRS) expect(root.querySelector(`.trow[title="${d}/${d}-x.txt"]`)).toBeTruthy();
  });
  vi.clearAllMocks(); setupDisk(); mocks.treeRenders = 0;
  vi.spyOn(Date, "now").mockImplementation(() => NOW + offset);
});
afterEach(() => { vi.restoreAllMocks(); act(() => render(null, root)); root.remove(); });

it("a short park probes the open files but does not list the tree again", async () => {
  await park(2_000);
  measure("short park, nothing changed");
  expect(calls(mocks.stat)).toBe(8);
  expect(calls(mocks.list)).toBe(0);
  expect(mocks.treeRenders).toBe(0);
});

it("a long park lists the folder and every expanded one, and an equal listing leaves the tree alone", async () => {
  await park(60_000);
  measure("long park, nothing changed");
  expect(calls(mocks.stat)).toBe(8);
  expect(calls(mocks.list)).toBe(6);
  expect(mocks.treeRenders).toBe(0);
});

it("a file changed while parked briefly is still noticed and reloaded", async () => {
  await click('.trow[title="f3.txt"]');
  disk["f3.txt"] = { text: "changed while parked", mtime: 3 };
  await park(1_000);
  await vi.waitFor(() => expect(view().state.doc.toString()).toBe("changed while parked"));
});

it("a folder changed while parked a long time shows its new listing", async () => {
  rootListing = [...ROOT, { name: "new.txt", kind: "file" }];
  await park(60_000);
  await vi.waitFor(() => expect(root.querySelector('.trow[title="new.txt"]')).toBeTruthy());
  expect(mocks.treeRenders).toBeGreaterThan(0);
});

it("a folder changed while parked a short time waits for the next long park", async () => {
  rootListing = [...ROOT, { name: "new.txt", kind: "file" }];
  await park(1_000);
  expect(root.querySelector('.trow[title="new.txt"]')).toBeNull();
  await park(60_000);
  await vi.waitFor(() => expect(root.querySelector('.trow[title="new.txt"]')).toBeTruthy());
});

it("a show that was never preceded by a hide still lists the tree", async () => {
  await emit("visibility", true); await flush();
  expect(calls(mocks.list)).toBe(6);
});
