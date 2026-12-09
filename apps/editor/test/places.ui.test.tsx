// @vitest-environment happy-dom
// Pins as places in the Editor: pinning a file is the person's press on the toolbar's Pin button; the file is then a sidebar
// row with the place actions, and "Back to where you were" returns to the spot after edits, or opens at the top when it moved.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { placesKey } from "../src/place";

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
const view = () => must(EditorView.findFromDOM(must(root.querySelector<HTMLElement>(".cm-editor"))));
const pinButton = () => root.querySelector<HTMLButtonElement>('button[aria-label="Pin this file"]');
const kept = () => kvHost.data.get(`ws-a|${placesKey("ws-a")}`) as { pins: { path: string; spot?: { line: number } }[] } | undefined;
const lastRows = () => must(sidebar.set.mock.calls.at(-1))[0] as { id: string; subtitle?: string; actions: { id: string }[] }[];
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

/** Open util.ts and put the caret on "sum += n", then press Pin. */
async function pinAtSum() {
  await click('.trow[title="util.ts"]');
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy()); // the editor chunk loads with the first file
  const pos = CODE.indexOf("sum += n");
  await act(async () => { view().dispatch({ selection: { anchor: pos } }); });
  await click('button[aria-label="Pin this file"]');
}

it("publishes nothing until a file is pinned, then the pinned file as a place", async () => {
  expect(sidebar.set).not.toHaveBeenCalled();
  expect(sidebar.handlers.has("activate") && sidebar.handlers.has("action")).toBe(true);
  await pinAtSum();
  expect(pinButton()?.getAttribute("aria-pressed")).toBe("true");
  expect(kept()?.pins).toMatchObject([{ path: "util.ts", spot: { line: 4 } }]);
  const rows = lastRows();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ id: "util.ts", kind: "item", title: "util.ts", subtitle: "Workspace folder" });
  expect(rows[0]?.actions.map((a) => a.id)).toEqual(["place", "unpin", "spot"]);
  expect(JSON.stringify(rows)).not.toContain("sum += n"); // the spot stays in the Editor
  expect(toasts).toContain("Pinned util.ts to the sidebar");
});

it("goes back to where you were after lines were added above it", async () => {
  await pinAtSum();
  await click('.trow[title="b.txt"]');
  disk["util.ts"] = `// a new header\n// and another\n${CODE}`;
  await click('.tab button[aria-label="Close util.ts"]');
  // What the Places section sends: show the file, then go back to the spot.
  expect(await command("activate", { id: "util.ts" })).toEqual({ opened: true });
  expect(await command("action", { id: "util.ts", action: "place" })).toEqual({ done: true, found: "exact" });
  expect(caret().head).toBe(disk["util.ts"].indexOf("sum += n"));
  expect(view().state.doc.lineAt(caret().head).number).toBe(6);
});

it("opens at the top with Notes' words when the spot moved, and offers to forget it", async () => {
  await pinAtSum();
  await act(async () => { view().dispatch({ changes: { from: 0, to: view().state.doc.length, insert: "all new text\n" } }); });
  expect(await command("action", { id: "util.ts", action: "place" })).toEqual({ done: true, found: "moved" });
  expect(caret().head).toBe(0);
  expect(toasts).toContain("Your spot here moved, so the file opens at the top.");
  await vi.waitFor(() => expect(lastRows()[0]).toMatchObject({ subtitle: "Your spot here moved · Workspace folder" }));
  expect(lastRows()[0]?.actions.map((a) => a.id)).toEqual(["unpin", "spot", "forgetSpot"]);
  expect(await command("action", { id: "util.ts", action: "forgetSpot" })).toEqual({ done: true });
  expect(kept()?.pins[0]?.spot).toBeUndefined();
  expect(lastRows()[0]?.actions.map((a) => a.id)).toEqual(["unpin", "spot"]);
});

it("remembers a new spot only in the open, pinned file, and unpins from the sidebar", async () => {
  await pinAtSum();
  const ret = CODE.indexOf("return sum");
  await act(async () => { view().dispatch({ selection: { anchor: ret, head: ret + "return sum".length } }); });
  expect(await command("action", { id: "util.ts", action: "spot" })).toEqual({ done: true });
  expect(kept()?.pins[0]?.spot).toMatchObject({ line: 5, sel: 10 });
  expect(toasts).toContain("Mini will bring you back to this passage in util.ts");
  await click('.trow[title="b.txt"]');
  await expect(must(sidebar.handlers.get("action"))({ id: "util.ts", action: "spot" })).rejects.toThrow("Open this file first");
  await expect(must(sidebar.handlers.get("action"))({ id: "b.txt", action: "spot" })).rejects.toThrow("Pin this file first");
  expect(await command("action", { id: "util.ts", action: "unpin" })).toEqual({ done: true });
  expect(kept()?.pins).toEqual([]);
  expect(lastRows()).toEqual([]);
  await click('.tab button.name'); // util.ts again
  expect(pinButton()?.getAttribute("aria-pressed")).toBe("false");
});

it("brings the pinned files back to the sidebar when the Editor opens again, with a deleted file marked", async () => {
  await pinAtSum();
  act(() => render(null, root)); listeners.clear(); sidebar.handlers.clear(); sidebar.set.mockClear();
  delete disk["util.ts"];
  await act(async () => { render(<App />, root); }); await flush();
  await vi.waitFor(() => expect(sidebar.set).toHaveBeenCalled());
  expect(lastRows()[0]).toMatchObject({ id: "util.ts", subtitle: "Not in the folder now · Workspace folder" });
});
