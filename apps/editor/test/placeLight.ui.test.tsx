// @vitest-environment happy-dom
// Pins as places in the Editor, the light (placeLight.ts): "click the pin: you land exactly there, with the paragraph lit"
// (design hub sidebar.html#places; "Editor (a line)"). With Gravity on, "Back to where you were" lights the line it lands on;
// the person's own key, click or edit ends it, and so does Gravity going off. Off, a moved spot, or a spot that was only the
// top of the view: nothing lit. The same mocks as places.ui.test.tsx.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { placesKey } from "../src/place";
import { gravityLab } from "../src/placeLight";

const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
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
  settings: {}, fs: mocks, kv: kvHost, context: { workspace: "ws-a" }, view: {}, handle: () => () => {},
  ui: { setTitle: () => {}, toast: (t: string) => { toasts.push(t); } },
  sidebar: { set: sidebar.set, on: (cmd: string, fn: (args: { id: string }) => unknown) => { sidebar.handlers.set(cmd, fn); return () => { sidebar.handlers.delete(cmd); }; } },
  on: (event: string, cb: (data: unknown) => void) => { listeners.set(event, cb); return () => { listeners.delete(event); }; },
} }));

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

const CODE = "// util\nexport function total(items) {\n  let sum = 0;\n  for (const n of items) sum += n;\n  return sum;\n}\n";
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
let root: HTMLDivElement;
let disk: Record<string, string>;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const click = async (selector: string) => { const el = root.querySelector<HTMLElement>(selector); expect(el).toBeTruthy(); await act(async () => { el?.click(); }); await flush(); };
/** The Pin row in the path bar's More menu: "Pin this file", or "Unpin this file" with a check once pinned. */
const pinRow = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => /^(Pin|Unpin) this file$/.test(b.querySelector(".t")?.textContent ?? "")) ?? null;
/** Pin or unpin the open file from the path bar's More menu. */
const pinViaMore = async () => { await click('button[aria-label="More"]'); const row = pinRow(); expect(row).toBeTruthy(); await act(async () => { row?.click(); }); await flush(); };
const view = () => must(EditorView.findFromDOM(must(root.querySelector<HTMLElement>(".cm-editor"))));
const kept = () => kvHost.data.get(`ws-a|${placesKey("ws-a")}`) as { pins: { path: string; spot?: { line: number } }[] } | undefined;
const command = async (cmd: string, args: { id: string; action?: string }) => {
  let out: unknown;
  await act(async () => { out = await must(sidebar.handlers.get(cmd))(args); });
  await flush();
  return out;
};
const caret = () => view().state.selection.main;

beforeEach(async () => {
  localStorage.clear(); listeners.clear(); sidebar.handlers.clear(); vi.clearAllMocks(); kvHost.data.clear(); toasts.length = 0;
  disk = { "util.ts": CODE, "b.txt": "b\n" };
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

/** Open util.ts, put the caret on "sum += n" (or select from there to `to`), then press Pin. */
async function pinAtSum(to?: number) {
  await click('.trow[title="util.ts"]');
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy()); // the editor chunk loads with the first file
  const pos = CODE.indexOf("sum += n");
  await act(async () => { view().dispatch({ selection: { anchor: pos, head: to ?? pos } }); });
  await pinViaMore();
}
/** Go elsewhere in the file, then press Back to where you were. */
async function goBack() {
  await act(async () => { view().dispatch({ selection: { anchor: 0 } }); });
  return command("action", { id: "util.ts", action: "place" });
}
const litLines = () => [...root.querySelectorAll<HTMLElement>(".cm-line.cm-place-lit")].map((l) => l.textContent);

afterEach(() => { gravityLab.set(false); });

it("with Gravity on, lights the line it lands on after lines were added above it", async () => {
  gravityLab.set(true);
  await pinAtSum();
  disk["util.ts"] = `// a new header\n${CODE}`;
  await click('.trow[title="b.txt"]');
  await click('.tab button[aria-label="Close util.ts"]');
  expect(await command("activate", { id: "util.ts" })).toEqual({ opened: true });
  expect(await command("action", { id: "util.ts", action: "place" })).toEqual({ done: true, found: "exact" });
  expect(litLines()).toEqual(["  for (const n of items) sum += n;"]);
  expect(view().state.doc.toString()).toBe(disk["util.ts"]); // it only shows
  expect(caret().head).toBe(disk["util.ts"].indexOf("sum += n"));
});

it("lights every line of a kept selection, and Gravity going off ends it at once", async () => {
  gravityLab.set(true);
  await pinAtSum(CODE.indexOf("sum;") + 4);
  expect(await goBack()).toEqual({ done: true, found: "exact" });
  expect(litLines()).toEqual(["  for (const n of items) sum += n;", "  return sum;"]);
  await act(async () => { gravityLab.set(false); });
  expect(litLines()).toEqual([]);
});

it("ends on the person's own key or click, and typing never keeps it", async () => {
  gravityLab.set(true);
  await pinAtSum();
  await goBack();
  expect(litLines()).toHaveLength(1);
  await act(async () => { view().contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
  expect(litLines()).toEqual([]);
  await goBack();
  expect(litLines()).toHaveLength(1);
  await act(async () => { view().contentDOM.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
  expect(litLines()).toEqual([]);
  await goBack();
  await act(async () => { view().dispatch({ changes: { from: 0, insert: "// x\n" } }); });
  expect(litLines()).toEqual([]);
});

it("lights nothing with Gravity off, when the spot moved, or when it was only where the view was", async () => {
  await pinAtSum();
  expect(await goBack()).toEqual({ done: true, found: "exact" });
  expect(litLines()).toEqual([]);
  gravityLab.set(true);
  await act(async () => { view().dispatch({ changes: { from: 0, to: view().state.doc.length, insert: "all new text\n" } }); });
  expect(await goBack()).toEqual({ done: true, found: "moved" });
  expect(litLines()).toEqual([]);
  // A pin kept with the caret never put anywhere is the top of the view, not a place pointed at.
  await act(async () => { view().dispatch({ changes: { from: 0, to: view().state.doc.length, insert: CODE }, selection: { anchor: 0 } }); view().contentDOM.blur(); });
  await pinViaMore(); // unpin
  await pinViaMore(); // pin again, nothing pointed at
  expect(kept()?.pins[0]?.spot).toMatchObject({ view: true });
  expect(await goBack()).toEqual({ done: true, found: "exact" });
  expect(litLines()).toEqual([]);
});
