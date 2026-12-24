// @vitest-environment happy-dom
// The Editor view remembers the files the person opens, per workspace, for the Recent files widget (recent.ts).
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/App";
import { loadEditorCore } from "../src/editorCoreLazy";
import { recentKey } from "../src/recent";

const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), cap: vi.fn() }));
const ctx = vi.hoisted(() => ({ workspace: "ws-a" }));
const listeners = vi.hoisted(() => new Map<string, (data: unknown) => void>());
const kvHost = vi.hoisted(() => {
  const data = new Map<string, unknown>();
  const check = (ws?: string) => { if (ws !== ctx.workspace) throw new Error("storage.kv workspace changed; retry in the original workspace"); };
  return {
    data, failRecent: false,
    get: vi.fn(async (k: string, ws?: string) => { check(ws); return data.get(`${ws}|${k}`); }),
    set: vi.fn(async (k: string, v: unknown, ws?: string) => {
      check(ws);
      if (kvHost.failRecent && k.startsWith("editor.recent.v1:")) throw new Error("kv unavailable");
      data.set(`${ws}|${k}`, v);
    }),
    delete: vi.fn(async (k: string, ws?: string) => { check(ws); data.delete(`${ws}|${k}`); }),
  };
});
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings: {}, fs: mocks, cap: mocks.cap, kv: kvHost, context: ctx, view: {}, ui: { setTitle: () => {}, toast: () => {} },
  handle: () => () => {},
  on: (event: string, cb: (data: unknown) => void) => { listeners.set(event, cb); return () => { listeners.delete(event); }; },
} }));

const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

let root: HTMLDivElement;
let disk: Record<string, string>;
const recent = () => kvHost.data.get(`ws-a|${recentKey("ws-a")}`) as { path: string; openedAt: number }[] | undefined;
const recentPaths = () => (recent() ?? []).map((e) => e.path);
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const click = async (selector: string) => { const el = root.querySelector<HTMLElement>(selector); if (!el) throw new Error(`nothing matches ${selector}`); await act(async () => { el.click(); }); await flush(); };
const tabNames = () => [...root.querySelectorAll<HTMLElement>(".tab")].map((t) => t.getAttribute("title") ?? t.textContent ?? "");

// The first load of the editor chunk takes longer than `flush` waits on a busy machine.
beforeAll(async () => { await loadEditorCore(); });
beforeEach(async () => {
  localStorage.clear(); listeners.clear(); vi.clearAllMocks(); kvHost.data.clear(); kvHost.failRecent = false;
  disk = { "a.txt": "secret text a\n", "b.txt": "b\n" };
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
afterEach(() => { act(() => render(null, root)); root.remove(); listeners.clear(); });

it("writes each opened file's path, newest first and once, without its text", async () => {
  await click('.trow[title="a.txt"]');
  await click('.trow[title="b.txt"]');
  await vi.waitFor(() => expect(recentPaths()).toEqual(["b.txt", "a.txt"]));
  await click('.trow[title="a.txt"]'); // already open: it comes to the front of the recent list too
  await vi.waitFor(() => expect(recentPaths()).toEqual(["a.txt", "b.txt"]));
  expect((recent() ?? []).every((e) => typeof e.openedAt === "number" && Object.keys(e).sort().join() === "openedAt,path")).toBe(true);
  expect(JSON.stringify(recent())).not.toContain("secret");
});

it("still opens the file when the recent list cannot be written", async () => {
  kvHost.failRecent = true;
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  await click('.trow[title="a.txt"]');
  expect(tabNames().join(" ")).toMatch(/a\.txt/);
  expect(root.textContent).not.toMatch(/kv unavailable/);
  await vi.waitFor(() => expect(warn).toHaveBeenCalled());
  expect(recent()).toBeUndefined();
  warn.mockRestore();
});

it("lists the recent files on the welcome screen, and opens one on a press", async () => {
  kvHost.data.set(`ws-a|${recentKey("ws-a")}`, [{ path: "b.txt", openedAt: 2 }, { path: "a.txt", openedAt: 1 }]);
  await act(async () => { render(null, root); }); await act(async () => { render(<App />, root); }); await flush();
  const list = root.querySelector<HTMLElement>('.welcome-recent[aria-label="Recent files"]');
  expect(list).not.toBeNull();
  const rows = [...list!.querySelectorAll<HTMLElement>(".welcome-rf")];
  expect(rows.map((r) => r.getAttribute("title"))).toEqual(["b.txt", "a.txt"]);
  await act(async () => { rows[1]!.click(); }); await flush();
  expect(tabNames()).toEqual(["a.txt"]);
  expect(root.querySelector(".welcome-recent")).toBeNull();
});
