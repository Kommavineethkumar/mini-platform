// @vitest-environment happy-dom
// A project keeps its files (Labs, src/desk) through the whole Editor, over a fake host: in and out of a project, unsaved work that is
// put aside, the word landing while tabs are still coming back, a file asked for as the project changes, renames, and the switch off.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";
import { parseProjectDesk, setProjectDesk } from "@mini/kit";
import { App } from "../src/App";
import { AUTOSAVE_PAUSE_MS } from "../src/autosave";
import { loadEditorCore } from "../src/editorCoreLazy";
import { fileDraftKey } from "../src/hostDrafts";
import { sessionKey } from "../src/session";

const h = vi.hoisted(() => ({
  disk: new Map<string, { text: string; mtime: number }>(), kv: new Map<string, unknown>(), gates: new Map<string, Promise<void>>(), calls: [] as string[],
  heard: new Map<string, Set<(v: unknown) => unknown>>(), handlers: new Map<string, (v?: unknown) => unknown>(), side: new Map<string, (v: unknown) => unknown>(),
  rows: [] as { id: string; state?: { active?: boolean } }[], ctx: { workspace: "w" }, settings: {} as Record<string, unknown>, view: {} as { params?: unknown }, toast: vi.fn(),
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => {
  const rel = (p: string) => p.replace(/^\$\{workspace\}\/?/, ""), gone = () => Object.assign(new Error("not found"), { code: "not_found" });
  const file = (p: string) => { const f = h.disk.get(rel(p)); if (!f) throw gone(); return f; };
  const kv = async <T,>(op: string, k: string, ws: string | undefined, run: () => T) => { h.calls.push(`${op} ${k}`); if (op === "get") await h.gates.get(k); if (ws !== undefined && ws !== h.ctx.workspace) throw new Error("workspace changed"); return run(); };
  const on = (name: string, fn: (v: unknown) => unknown) => { const set = h.heard.get(name) ?? new Set(); h.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; };
  return { mini: {
    get settings() { return h.settings; }, get context() { return h.ctx; }, get view() { return h.view; },
    fs: {
      list: async () => [...h.disk.keys()].map((name) => ({ name, kind: "file" })), stat: async (p: string) => { const f = file(p); return { kind: "file", size: f.text.length, mtime: f.mtime }; },
      read: async (p: string) => { await h.gates.get(rel(p)); return file(p).text; }, write: async (p: string, text: string) => { h.disk.set(rel(p), { text, mtime: (h.disk.get(rel(p))?.mtime ?? 0) + 1 }); }, watch: () => () => {},
    },
    kv: {
      get: (k: string, ws?: string) => kv("get", k, ws, () => structuredClone(h.kv.get(k))), set: (k: string, v: unknown, ws?: string) => kv("set", k, ws, () => { h.kv.set(k, structuredClone(v)); }),
      delete: (k: string, ws?: string) => kv("delete", k, ws, () => { h.kv.delete(k); }), list: async () => [],
    },
    call: async (id: string, input: { path: string; name: string }) => { if (id !== "files.rename.v1") throw new Error(id); const f = file(input.path); h.disk.delete(input.path); h.disk.set(input.name, f); return { from: input.path, path: input.name }; },
    sidebar: { set: async (rows: typeof h.rows) => { h.rows = rows; }, on: (name: string, fn: (v: unknown) => unknown) => { h.side.set(name, fn); return () => {}; } },
    handle: (name: string, fn: (v?: unknown) => unknown) => { h.handlers.set(name, fn); return () => { h.handlers.delete(name); }; },
    intents: { send: async () => ({ ok: true }) }, ui: { setTitle: () => {}, toast: h.toast, toastError: () => {} }, on,
  } };
});
// happy-dom reports a selection change in the middle of a CodeMirror update; browsers do it afterwards (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));
vi.setConfig({ testTimeout: 30_000 });

let root: HTMLDivElement;
const flush = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const mount = async () => { root = document.body.appendChild(document.createElement("div")); await act(async () => { render(<App />, root); }); await flush(); };
const unmount = () => { act(() => render(null, root)); root.remove(); };
const names = () => [...root.querySelectorAll<HTMLElement>(".tab:not([data-exit])")].map((t) => t.dataset.tab);
const front = () => root.querySelector<HTMLElement>('.tab[data-on="true"]')?.dataset.tab ?? null;
const view = () => { const el = root.querySelector<HTMLElement>(".cm-editor"), v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return v; };
const text = () => view().state.doc.toString();
const caret = () => { const s = view().state; return s.doc.lineAt(s.selection.main.head).number; };
const goLine = (n: number) => act(() => { const v = view(); v.dispatch({ selection: { anchor: v.state.doc.line(n).from } }); });
const type = (t: string) => act(() => { view().dispatch({ changes: { from: 0, insert: t }, userEvent: "input.type" }); });
const click = async (sel: string) => { const el = root.querySelector<HTMLElement>(sel); if (!el) throw new Error(`no ${sel}`); await act(async () => { el.click(); }); await flush(); };
const open = (path: string) => click(`.trow[title="${path}"]`);
const pick = (path: string) => click(`.tab[data-tab="${path}"] .name`);
const say = (name: string, v: unknown) => { for (const fn of [...h.heard.get(name) ?? []]) fn(v); };
const ask = (params: unknown) => say("command", { name: "view.params", args: { params } });
const PROJECTS = [{ id: "shop", name: "Shop", color: "#0a84ff", ids: ["c.txt", "d.txt"] }, { id: "trip", name: "Trip", color: "#34c759", ids: ["a.txt"] }];
const word = (here: string | null, o: { workspace?: string; projects?: unknown[] } = {}) => setProjectDesk(parseProjectDesk({ workspace: "w", projects: PROJECTS, here, ...o }));
const go = async (here: string | null, o?: Parameters<typeof word>[1]) => { await act(async () => { word(here, o); }); await flush(); };
const off = async () => { await act(async () => { setProjectDesk(null); }); await flush(); };
const checkpoint = async () => { let r: unknown; await act(async () => { r = await h.handlers.get("view.checkpoint.v1")?.(); }); return r; };
const kept = (desk: string | null = null) => h.kv.get(sessionKey("w", desk));
const remember = (desk: string | null, active: string | null, ...paths: string[]) => h.kv.set(sessionKey("w", desk), { paths, active });
/** Longer than a file asked for from outside goes along with a switch (ASKED_MS). */
const later = () => new Promise((r) => setTimeout(r, 1_050));
const hide = async () => { await act(async () => { window.dispatchEvent(new Event("pagehide")); }); await flush(); };
const gate = (key: string) => { let free = () => {}; h.gates.set(key, new Promise<void>((r) => { free = r; })); return async () => { h.gates.delete(key); await act(async () => { free(); }); await flush(); }; };

beforeAll(async () => { await loadEditorCore(); });
beforeEach(() => {
  h.disk = new Map(["a", "b", "c", "d", "e"].map((n) => [`${n}.txt`, { text: Array.from({ length: 20 }, (_, i) => `${n} ${i + 1}`).join("\n"), mtime: 1 }]));
  h.kv.clear(); h.gates.clear(); h.heard.clear(); h.handlers.clear(); h.side.clear(); h.calls = []; h.rows = []; h.settings = {}; h.view = {}; h.ctx = { workspace: "w" }; h.toast.mockClear(); localStorage.clear();
});
afterEach(() => { if (root.isConnected) unmount(); setProjectDesk(null); });

it("shows a project's own files, and yours again as they were when it is left", async () => {
  remember("shop", "d.txt", "c.txt", "d.txt");
  await mount(); await go(null);
  await open("a.txt"); await open("b.txt"); await open("e.txt"); await pick("b.txt"); goLine(7);
  await go("shop");
  expect([names(), front(), text()]).toEqual([["c.txt", "d.txt"], "d.txt", h.disk.get("d.txt")?.text]);
  goLine(12);
  await vi.waitFor(() => expect(h.rows.map((r) => r.id)).toEqual(["c.txt", "d.txt"]));
  await go(null);
  expect([names(), front(), caret()]).toEqual([["a.txt", "b.txt", "e.txt"], "b.txt", 7]);
  await vi.waitFor(() => expect(h.rows.find((r) => r.state?.active)?.id).toBe("b.txt"));
  await go("shop");
  expect([names(), front(), caret()]).toEqual([["c.txt", "d.txt"], "d.txt", 12]);
  await go("trip"); // from one project straight to another, never opened here: what is open now is not in it
  expect(names()).toEqual([]);
  expect(root.querySelector(".welcome-t")?.textContent).toBe("No files open in Trip");
  await hide();
  expect([kept(), kept("shop"), kept("trip")]).toEqual([
    { paths: ["a.txt", "b.txt", "e.txt"], active: "b.txt", line: 7, column: 1 }, { paths: ["c.txt", "d.txt"], active: "d.txt", line: 12, column: 1 }, { paths: [], active: null }]);
});

it("starts a project never opened here with the open files that are in it, the same one in front at its line", async () => {
  await mount(); await go(null);
  await open("a.txt"); await open("c.txt"); await open("d.txt"); await pick("c.txt"); goLine(5); type("mine ");
  await go("shop");
  expect([names(), front(), caret(), text().startsWith("mine ")]).toEqual([["c.txt", "d.txt"], "c.txt", 5, true]);
  // One file, one text, in both places.
  type("ours ");
  await go(null);
  expect([names(), text().startsWith("ours mine c 1")]).toEqual([["a.txt", "c.txt", "d.txt"], true]);
  // Closing it here asks nothing and gives nothing up: it is still open in Shop.
  await click('.tab[data-tab="c.txt"] .x');
  expect([names(), document.querySelector('[role="dialog"]')]).toEqual([["a.txt", "d.txt"], null]);
  await go("shop");
  expect([front(), text().startsWith("ours mine c 1")]).toEqual(["c.txt", true]);
});

it("keeps an unsaved edit that is put aside, with its Undo, and has the checkpoint wait for it", async () => {
  await mount(); await go("shop");
  await open("c.txt"); type("not saved ");
  await go(null);
  await open("a.txt");
  expect(root.querySelector('.tab [aria-label="Unsaved changes"]')).toBeNull();
  expect(await checkpoint()).toEqual({ saved: true });
  expect(h.kv.get(fileDraftKey("c.txt"))).toMatchObject({ text: expect.stringMatching(/^not saved c 1/) });
  expect(kept("shop")).toMatchObject({ paths: ["c.txt"] });
  // Remembered nowhere any more: the view is the only way back to it, so it must not be let go.
  h.kv.delete(sessionKey("w", "shop"));
  expect(await checkpoint()).toEqual({ saved: false });
  await go("shop");
  expect([text().startsWith("not saved "), !!root.querySelector('.tab [aria-label="Unsaved changes"]')]).toEqual([true, true]);
  act(() => { undo(view()); });
  expect(text()).toBe(h.disk.get("c.txt")?.text);
  await flush();
  expect(root.querySelector('.tab [aria-label="Unsaved changes"]')).toBeNull();
});

it("keeps a text with no file with its project, and never says that it is saved", async () => {
  await mount(); await go("shop");
  await act(async () => { ask({ draft: { text: "handed over", title: "Snippet" } }); }); await flush();
  expect(text()).toBe("handed over");
  await later();
  await go(null);
  expect(names()).toEqual([]);
  expect(await checkpoint()).toEqual({ saved: false });
  await go("shop");
  expect([names().length, text()]).toEqual([1, "handed over"]);
});

it("saves a file that was put aside when the setting is on, once, and knows it is saved", async () => {
  h.settings = { autosave: true };
  await mount(); await go("shop");
  await open("c.txt"); type("kept ");
  await go(null);
  await vi.waitFor(() => expect(h.disk.get("c.txt")?.text).toMatch(/^kept c 1/), { timeout: AUTOSAVE_PAUSE_MS + 3_000 });
  await flush();
  await go("shop");
  expect([text().startsWith("kept "), root.querySelector('.tab [aria-label="Unsaved changes"]'), root.textContent?.includes("changed on disk")]).toEqual([true, null, false]);
});

it("picks up what changed on disk meanwhile, and leaves a deleted file's tab as it is", async () => {
  await mount(); await go("shop");
  await open("c.txt"); await open("d.txt"); type("mine ");
  await open("e.txt");
  await go(null);
  h.disk.set("c.txt", { text: "new c", mtime: 5 }); h.disk.set("d.txt", { text: "new d", mtime: 5 }); h.disk.delete("e.txt");
  await go("shop");
  expect([names(), front(), text()]).toEqual([["c.txt", "d.txt", "e.txt"], "e.txt", expect.stringMatching(/^e 1/)]);
  await pick("c.txt");
  expect(text()).toBe("new c");
  await pick("d.txt");
  expect([text().startsWith("mine d 1"), root.textContent?.includes("Compare versions")]).toEqual([true, true]);
});

it("a word that lands while the tabs are coming back wins, and neither list is written over", async () => {
  remember(null, "a.txt", "a.txt", "b.txt"); remember("shop", "c.txt", "c.txt", "d.txt");
  const free = gate("b.txt");
  await mount();
  await go("shop");
  expect([names(), front()]).toEqual([["c.txt", "d.txt"], "c.txt"]);
  await free(); await hide();
  expect([names(), front()]).toEqual([["c.txt", "d.txt"], "c.txt"]);
  expect([kept(), kept("shop")]).toEqual([{ paths: ["a.txt", "b.txt"], active: "a.txt" }, expect.objectContaining({ paths: ["c.txt", "d.txt"], active: "c.txt" })]);
  await go(null);
  expect([names(), front()]).toEqual([["a.txt", "b.txt"], "a.txt"]);
});

it("a word before the tabs are read brings the project's back and no others", async () => {
  remember(null, "a.txt", "a.txt"); remember("shop", "c.txt", "c.txt");
  word("shop");
  await mount();
  expect([names(), h.calls.filter((c) => c.endsWith(sessionKey("w")))]).toEqual([["c.txt"], []]);
});

it("the first time, a project that is already open starts from what was open before", async () => {
  remember(null, "b.txt", "b.txt", "d.txt");
  word("shop");
  await mount(); await hide();
  expect([names(), kept()]).toEqual([["d.txt"], { paths: ["b.txt", "d.txt"], active: "b.txt" }]);
});

it("a file the view was opened for is in the project shown, whenever the word lands", async () => {
  remember(null, "a.txt", "a.txt"); remember("shop", "c.txt", "c.txt");
  h.view = { params: { path: "e.txt", line: 4 } };
  const free = gate(sessionKey("w"));
  await mount(); await go("shop"); await free();
  expect([names(), front(), caret()]).toEqual([["c.txt", "e.txt"], "e.txt", 4]);
  await go(null);
  expect(names()).toEqual(["a.txt"]);
});

it("one press that opens a file and enters its project works in either order", async () => {
  remember("shop", "c.txt", "c.txt");
  await mount(); await go(null); await open("a.txt"); await open("b.txt"); await pick("a.txt");
  await act(async () => { await h.side.get("activate")?.({ id: "d.txt" }); word("shop"); }); await flush();
  expect([names(), front()]).toEqual([["c.txt", "d.txt"], "d.txt"]);
  await go(null);
  expect([names(), front()]).toEqual([["a.txt", "b.txt"], "a.txt"]);
  await act(async () => { word("trip"); void h.side.get("activate")?.({ id: "b.txt" }); }); await flush();
  expect(front()).toBe("b.txt");
  await go(null);
  // Still loading when the word lands.
  await later();
  const free = gate("e.txt");
  await act(async () => { void h.side.get("activate")?.({ id: "e.txt" }); }); await go("shop"); await free();
  expect([names(), front()]).toEqual([["c.txt", "d.txt", "e.txt"], "e.txt"]);
  await go(null);
  expect([names(), front()]).toEqual([["a.txt", "b.txt"], "a.txt"]);
});

it("a rename follows into the projects that are aside, and the ones not opened yet", async () => {
  remember("trip", "a.txt", "a.txt", "c.txt");
  await mount(); await go("shop"); await open("c.txt"); type("mine "); await open("d.txt");
  await go(null); await open("c.txt");
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "F2" })); }); await flush();
  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input');
  if (!input) throw new Error("no rename dialog");
  await act(async () => { input.value = "cc.txt"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }); await flush();
  expect(names()).toEqual(["cc.txt"]);
  await hide();
  expect([kept("shop"), kept("trip")]).toMatchObject([{ paths: ["cc.txt", "d.txt"] }, { paths: ["a.txt", "cc.txt"] }]);
  await go("shop"); await pick("cc.txt");
  expect([names(), text().startsWith("mine c 1")]).toEqual([["cc.txt", "d.txt"], true]);
});

it("the switch off brings yours back, with what is unsaved in a project", async () => {
  await mount(); await go(null); await open("a.txt");
  await go("shop"); await open("c.txt"); await open("d.txt"); type("mine ");
  await off();
  expect([names(), front(), root.querySelector(".mini-project-chip")]).toEqual([["a.txt", "d.txt"], "a.txt", null]);
  await pick("d.txt");
  expect(text().startsWith("mine ")).toBe(true);
  // An ordinary tab again: closing it asks first.
  await click('.tab[data-tab="d.txt"] .x');
  expect(document.querySelector('[role="dialog"], [role="alertdialog"]')).toBeTruthy();
});

it("a project that is deleted gives up its unsaved files to yours", async () => {
  await mount(); await go("shop"); await open("c.txt"); await open("d.txt"); type("mine ");
  await go("trip", {});
  await go("trip", { projects: PROJECTS.slice(1) });
  expect(names()).toEqual([]);
  await go(null, { projects: PROJECTS.slice(1) });
  expect([names(), text().startsWith("mine ")]).toEqual([["d.txt"], true]);
});

it("another workspace starts from its own word, and a word about another one changes nothing here", async () => {
  await mount(); await go(null); await open("a.txt");
  await go("shop", { workspace: "x" });
  expect(names()).toEqual(["a.txt"]);
  await hide();
  h.kv.set(sessionKey("x", "shop"), { paths: ["d.txt"], active: "d.txt" });
  h.ctx = { workspace: "x" };
  await act(async () => { say("context", { workspace: "x" }); }); await flush();
  expect([names(), kept()]).toEqual([["d.txt"], expect.objectContaining({ paths: ["a.txt"] })]);
});

it("leaves the keyboard in Mini's sidebar while the person walks the projects there", async () => {
  remember("shop", "c.txt", "c.txt");
  await mount(); await go(null); await open("a.txt");
  (document.activeElement as HTMLElement | null)?.blur();
  const there = vi.spyOn(document, "hasFocus").mockReturnValue(false);
  await go("shop"); await go(null);
  expect([front(), view().dom.contains(document.activeElement)]).toEqual(["a.txt", false]);
  there.mockReturnValue(true);
  await go("shop");
  expect(view().dom.contains(document.activeElement)).toBe(true);
  there.mockRestore();
});

it("says which project a tab is of, and how many files each has", async () => {
  remember("shop", null, "c.txt", "d.txt");
  await mount();
  expect(root.querySelector(".desk-row, .mini-project-tile")).toBeNull();
  await go(null);
  expect(root.querySelector(".desk-row .mini-project-chip")).toBeTruthy(); // there with nothing open
  await open("a.txt"); await open("b.txt");
  const tab = (p: string) => root.querySelector<HTMLElement>(`.tab[data-tab="${p}"]`);
  expect([tab("a.txt")?.title, tab("a.txt")?.querySelector(".name")?.textContent, !!tab("a.txt")?.querySelector(".mini-project-tile")]).toEqual(["a.txt · In Trip", "a.txt, In Trip", true]);
  expect([tab("b.txt")?.title, tab("b.txt")?.querySelector(".mini-project-tile")]).toEqual(["b.txt", null]);
  await click(".mini-project-chip");
  await vi.waitFor(() => expect([...document.querySelectorAll('[role="menuitem"]')].map((r) => r.textContent)).toEqual(["Shop, 2 files", "Trip", "Everything, 2 files"]));
  await go("trip");
  expect([names(), tab("a.txt")?.title, tab("a.txt")?.querySelector(".mini-project-tile")]).toEqual([["a.txt"], "a.txt", null]);
});

it("with the switch off, storage is asked and told what it always was", async () => {
  remember(null, "a.txt", "a.txt");
  await mount(); await open("b.txt"); await hide();
  const mine = h.calls.filter((c) => c.includes("editor.open.v1"));
  expect(mine).toEqual([`get ${sessionKey("w")}`, `set ${sessionKey("w")}`]);
  expect([...h.kv.keys()].filter((k) => k.includes("editor.open.v1"))).toEqual([sessionKey("w")]);
  expect(root.querySelector(".desk-row")).toBeNull();
  expect(root.querySelector(".tabs")?.getAttribute("data-mini-region")).toBe("tabs");
});
