// @vitest-environment happy-dom
// Gravity in the Editor, end to end inside the app (design hub sidebar.html#gravity, "float back the moment something you are
// doing makes them relevant"): with the shell's word that the lab is on, opening a file that links to web pages tells the shell
// its path, name and those pages (gravityFront.ts), a file with no links tells nothing, and the lab going off says none.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/App";
import { gravityLab } from "../src/placeLight";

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
const toasts = vi.hoisted(() => [] as string[]);
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings: {}, fs: mocks, kv: kvHost, intents: { send: mocks.send }, context: { workspace: "ws-a" }, view: {}, handle: () => () => {},
  ui: { setTitle: () => {}, toast: (t: string) => { toasts.push(t); } },
  sidebar: { set: sidebar.set, on: (cmd: string, fn: (args: { id: string }) => unknown) => { sidebar.handlers.set(cmd, fn); return () => { sidebar.handlers.delete(cmd); }; } },
  on: (event: string, cb: (data: unknown) => void) => { listeners.set(event, cb); return () => { listeners.delete(event); }; },
} }));

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

const CODE = "// util\nexport function total(items) {\n  let sum = 0;\n  for (const n of items) sum += n;\n  return sum;\n}\n";
let root: HTMLDivElement;
let disk: Record<string, string>;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const click = async (selector: string) => { const el = root.querySelector<HTMLElement>(selector); expect(el).toBeTruthy(); await act(async () => { el?.click(); }); await flush(); };

beforeEach(async () => {
  localStorage.clear(); listeners.clear(); sidebar.handlers.clear(); vi.clearAllMocks(); kvHost.data.clear(); toasts.length = 0;
  disk = { "util.ts": CODE, "b.txt": "b\n", "notes.md": "# Notes\n\nSee [the queue paper](https://queues.example/paper).\n" };
  mocks.send.mockResolvedValue({ ok: true });
  mocks.list.mockImplementation(async () => Object.keys(disk).map((name) => ({ name, kind: "file" })));
  mocks.stat.mockImplementation(async (p: string) => {
    const f = disk[p.split("/").pop() ?? ""];
    if (f === undefined) throw Object.assign(new Error("not found"), { code: "not_found" });
    return { kind: "file", size: f.length, mtime: 1 };
  });
  mocks.read.mockImplementation(async (p: string) => disk[p.split("/").pop() ?? ""] ?? "");
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); }); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });


type Front = { type?: string; note?: { id: string; title: string; pages: string[]; tabs: string[] } | null };
const fronts = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.map((c) => c[0] as Front).filter((m) => m?.type === "gravity.front");

afterEach(() => { gravityLab.set(false); vi.restoreAllMocks(); });

it("tells the shell what the open file links to, only while the lab is on", async () => {
  const posted = vi.spyOn(window, "postMessage");
  await click('.trow[title="notes.md"]');
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy());
  expect(fronts(posted)).toEqual([]);
  await act(async () => { gravityLab.set(true); }); await flush();
  expect(fronts(posted).at(-1)?.note).toEqual({ id: "notes.md", title: "notes.md", pages: ["https://queues.example/paper"], tabs: [] });
  expect(JSON.stringify(fronts(posted))).not.toContain("the queue paper");
  // A file with no links: nothing to relate.
  await click('.trow[title="util.ts"]');
  await vi.waitFor(() => expect(fronts(posted).at(-1)?.note).toBeNull());
  await click('.trow[title="notes.md"]');
  await vi.waitFor(() => expect(fronts(posted).at(-1)?.note?.id).toBe("notes.md"));
  await act(async () => { gravityLab.set(false); }); await flush();
  expect(fronts(posted).at(-1)?.note).toBeNull();
});
