// @vitest-environment happy-dom
// Quitting and reopening the Editor: the open files, the one in front and its cursor come back per workspace (session.ts).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";

const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
const ctx = vi.hoisted(() => ({ workspace: "ws-a" }));
const listeners = vi.hoisted(() => new Map<string, (data: unknown) => void>());
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, context: ctx, view: {}, ui: { setTitle: () => {}, toast: () => {} }, handle: () => () => {},
  on: (event: string, cb: (data: unknown) => void) => { listeners.set(event, cb); return () => { listeners.delete(event); }; },
} }));

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection, so CodeMirror's observer
// starts a nested update that throws and the outer dispatch never reaches its listeners (the cursor moves, the app is
// not told). Browsers and WebViews fire it asynchronously. Deferring it here loops (each flush rewrites the selection),
// and these tests only move the cursor through dispatch, never the DOM selection, so the event is dropped.
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

let root: HTMLDivElement;
let disk: Record<string, string>;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const click = async (selector: string) => { const el = root.querySelector<HTMLElement>(selector); expect(el).toBeTruthy(); await act(async () => { el!.click(); }); await flush(); };
const tabNames = () => [...root.querySelectorAll<HTMLElement>(".tab")].map((t) => t.getAttribute("title") ?? t.textContent ?? "");
const view = () => EditorView.findFromDOM(root.querySelector(".cm-editor")!)!;
const mount = async () => { root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); await flush(); };
const unmount = () => { act(() => render(null, root)); root.remove(); listeners.clear(); };

beforeEach(async () => {
  localStorage.clear(); listeners.clear(); vi.clearAllMocks(); ctx.workspace = "ws-a";
  disk = { "a.txt": "a\n", "b.txt": "line1\nline2\nline3\nline4\n", "c.txt": "c\n" };
  mocks.list.mockImplementation(async () => Object.keys(disk).map((name) => ({ name, kind: "file" })));
  mocks.stat.mockImplementation(async (p: string) => {
    const f = disk[p.split("/").pop()!];
    if (f === undefined) throw Object.assign(new Error("not found"), { code: "not_found" });
    return { kind: "file", size: f.length, mtime: 1 };
  });
  mocks.read.mockImplementation(async (p: string) => disk[p.split("/").pop()!] ?? "");
  await mount();
});
afterEach(() => { if (root.isConnected) unmount(); });

const cursorLine = () => { const v = view(); return v.state.doc.lineAt(v.state.selection.main.head).number; };

it("reopens the same files with the same one in front at the same line", async () => {
  await click('.trow[title="a.txt"]'); await click('.trow[title="b.txt"]');
  // "Open at line", the way search and other apps move the cursor.
  await act(async () => { listeners.get("command")?.({ name: "view.params", args: { params: { path: "b.txt", line: 3 } } }); }); await flush();
  expect(cursorLine()).toBe(3);
  unmount();
  vi.clearAllMocks(); await mount();
  expect(tabNames().join(" ")).toMatch(/a\.txt.*b\.txt/);
  expect(view().state.doc.toString()).toBe(disk["b.txt"]);
  expect(cursorLine()).toBe(3);
});

it("skips a file deleted since, without an error banner", async () => {
  await click('.trow[title="a.txt"]'); await click('.trow[title="c.txt"]');
  unmount();
  delete disk["c.txt"];
  await mount();
  expect(tabNames().join(" ")).toContain("a.txt");
  expect(tabNames().join(" ")).not.toContain("c.txt");
  expect(root.querySelector(".error, [role=alert]")?.textContent ?? "").not.toMatch(/not found/i);
});

it("keeps each workspace's tabs apart across a switch", async () => {
  await click('.trow[title="a.txt"]');
  ctx.workspace = "ws-b";
  await act(async () => { listeners.get("context")?.({ workspace: "ws-b" }); }); await flush();
  expect(tabNames()).toEqual([]);
  await click('.trow[title="c.txt"]');
  ctx.workspace = "ws-a";
  await act(async () => { listeners.get("context")?.({ workspace: "ws-a" }); }); await flush();
  expect(tabNames().join(" ")).toContain("a.txt");
  expect(tabNames().join(" ")).not.toContain("c.txt");
  unmount(); ctx.workspace = "ws-b"; await mount();
  expect(tabNames().join(" ")).toContain("c.txt");
  expect(tabNames().join(" ")).not.toContain("a.txt");
});
