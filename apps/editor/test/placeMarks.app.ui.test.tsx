// @vitest-environment happy-dom
// Pins as places, the spot marked on a small page, end to end inside the Editor (design hub sidebar.html#places): a pinned
// file with a kept spot, published to Mini's sidebar as the app starts, tells the shell how far down the file the spot is once
// the shell says Gravity is on, says it again only when that changes, and says nothing once when the lab goes off. Never the
// file's words or its line.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/App";
import { gravityLab } from "../src/placeLight";
import { offsetOf, placesKey, spotAt } from "../src/place";

const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), send: vi.fn() }));
const listeners = vi.hoisted(() => new Map<string, (data: unknown) => void>());
const kvHost = vi.hoisted(() => {
  const data = new Map<string, unknown>();
  return {
    data,
    get: vi.fn(async (k: string, ws?: string) => data.get(`${ws}|${k}`)),
    set: vi.fn(async (k: string, v: unknown, ws?: string) => { data.set(`${ws}|${k}`, structuredClone(v)); }),
    delete: vi.fn(async (k: string, ws?: string) => { data.delete(`${ws}|${k}`); }),
  };
});
const sidebar = vi.hoisted(() => ({
  handlers: new Map<string, (args: { id: string; action?: string }) => unknown>(),
  set: vi.fn(async (_entries: unknown[]) => 0),
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings: {}, fs: mocks, kv: kvHost, intents: { send: mocks.send }, context: { workspace: "ws-a" }, view: {}, handle: () => () => {},
  ui: { setTitle: () => {}, toast: () => {} },
  sidebar: { set: sidebar.set, on: (cmd: string, fn: (args: { id: string }) => unknown) => { sidebar.handlers.set(cmd, fn); return () => { sidebar.handlers.delete(cmd); }; } },
  on: (event: string, cb: (data: unknown) => void) => { listeners.set(event, cb); return () => { listeners.delete(event); }; },
} }));

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

const CODE = Array.from({ length: 21 }, (_, i) => `const value${i + 1} = compute(${i + 1});`).join("\n");
let root: HTMLDivElement;
let disk: Record<string, string>;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };

type Spots = { type?: string; marks?: { row: string; place: string | null; at: number }[] };
const spots = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.map((c) => c[0] as Spots).filter((m) => m?.type === "gravity.spots");

beforeEach(async () => {
  localStorage.clear(); listeners.clear(); sidebar.handlers.clear(); vi.clearAllMocks(); kvHost.data.clear();
  disk = { "util.ts": CODE, "b.txt": "b\n" };
  mocks.send.mockResolvedValue({ ok: true });
  mocks.list.mockImplementation(async () => Object.keys(disk).map((name) => ({ name, kind: "file" })));
  mocks.stat.mockImplementation(async (p: string) => {
    const f = disk[p.split("/").pop() ?? ""];
    if (f === undefined) throw Object.assign(new Error("not found"), { code: "not_found" });
    return { kind: "file", size: f.length, mtime: 1 };
  });
  mocks.read.mockImplementation(async (p: string) => disk[p.split("/").pop() ?? ""] ?? "");
  const spot = spotAt(CODE, offsetOf(CODE, 16, 1), undefined, 1);
  kvHost.data.set(`ws-a|${placesKey("ws-a")}`, { v: 1, pins: [{ path: "util.ts", at: 1, spot }] });
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); gravityLab.set(false); vi.restoreAllMocks(); });

it("tells the shell where a pinned file's spot is, only while the lab is on", async () => {
  const posted = vi.spyOn(window, "postMessage");
  await act(async () => { render(<App />, root); }); await flush();
  await vi.waitFor(() => expect(sidebar.set).toHaveBeenCalled());
  expect(spots(posted)).toEqual([]);
  await act(async () => { gravityLab.set(true); }); await flush();
  // Line 16 of 21: three quarters of the way down.
  expect(spots(posted)).toEqual([{ mini: 1, type: "gravity.spots", marks: [{ row: "util.ts", place: null, at: 0.75 }] }]);
  expect(JSON.stringify(spots(posted))).not.toContain("compute");
  await act(async () => { gravityLab.set(false); }); await flush();
  expect(spots(posted).at(-1)).toEqual({ mini: 1, type: "gravity.spots", marks: [] });
  expect(spots(posted)).toHaveLength(2);
});

it("says nothing with the lab off, even as the pinned files are published", async () => {
  const posted = vi.spyOn(window, "postMessage");
  await act(async () => { render(<App />, root); }); await flush();
  await vi.waitFor(() => expect(sidebar.set).toHaveBeenCalled());
  expect(spots(posted)).toEqual([]);
});
