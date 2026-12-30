// @vitest-environment happy-dom
// "Go to where a name is defined" (Labs, `labsNames`) through the app: off, on, there and back, the lists, a new name, and when
// things change while an answer is on its way.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";
import { App } from "../src/App";
import { WORKSPACE } from "../src/paths";

const mocks = vi.hoisted(() => ({
  stat: vi.fn(), read: vi.fn(), list: vi.fn(), toast: vi.fn(), write: vi.fn(), watched: new Map<string, (c: unknown[]) => void>(),
  settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(), context: { workspace: "ws-one" }, sent: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: { stat: mocks.stat, read: mocks.read, list: mocks.list, write: mocks.write, watch: async (p: string, fn: (c: unknown[]) => void) => { mocks.watched.set(p, fn); return () => { mocks.watched.delete(p); }; } },
  context: mocks.context, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: mocks.toast }, intents: { send: mocks.sent }, invoke: async () => ({ status: "error" }),
  get settings() { return mocks.settings; },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
  kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] },
} }));

// Keep the actual engine except for a single controlled definition response in the ownership regression.
vi.mock("../src/names/load", async (original) => {
  const real = await original<typeof import("../src/names/load")>();
  return { ...real, makeEngine: vi.fn(real.makeEngine) };
});

// happy-dom says "selectionchange" inside CodeMirror's own update; a browser says it later, when nothing is under way.
document.addEventListener("selectionchange", (e) => e.stopImmediatePropagation(), true);

let files: Record<string, { text: string; mtime: number }>, root: HTMLDivElement;
const slow = { timeout: 6000 };
const rel = (p: string) => p.replace(`${WORKSPACE}/`, "").replace(WORKSPACE, "");
const say = (name: string, v: unknown) => act(async () => { for (const fn of [...(mocks.heard.get(name) ?? [])]) fn(v); });
const flip = async (s: Record<string, unknown>) => { mocks.settings = s; await say("settings", s); };
const front = () => root.querySelector('.tabs [data-on="true"]')?.getAttribute("title");
const editor = () => { const v = EditorView.findFromDOM(root.querySelector<HTMLElement>(".cm-host .cm-editor") as HTMLElement); if (!v) throw new Error("no editor"); return v; };
const text = () => editor().state.doc.toString();
const open = async (name: string) => {
  await vi.waitFor(() => expect(root.querySelector(`.trow[title="${name}"]`)).not.toBeNull(), slow);
  await act(async () => { root.querySelector<HTMLElement>(`.trow[title="${name}"]`)?.click(); });
  await vi.waitFor(() => expect(front()).toBe(name), slow);
  await new Promise((r) => { requestAnimationFrame(r); });
};
/** Put the caret in the nth place the word stands. */
const caret = async (word: string, nth = 0) => { let at = -1; for (let i = 0; i <= nth; i++) at = text().indexOf(word, at + 1); expect(at).toBeGreaterThanOrEqual(0); await act(async () => { editor().contentDOM.blur(); editor().dispatch({ selection: { anchor: at + 1 } }); }); };
const press = async (key: string, more: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more }); await act(async () => { window.dispatchEvent(e); await new Promise((r) => { setTimeout(r, 0); }); }); return e.defaultPrevented; };
const caretLine = () => { const s = editor().state; return s.doc.lineAt(s.selection.main.head).text; };
const card = () => root.querySelector<HTMLElement>(".ed-name-card");
const panel = () => root.querySelector<HTMLElement>(".qo.names");
const rows = () => [...(panel()?.querySelectorAll(".fif-hit") ?? [])].map((r) => r.getAttribute("aria-label"));
const until = (fn: () => void) => vi.waitFor(async () => { await act(async () => {}); fn(); }, slow);

beforeEach(async () => {
  mocks.heard.clear(); mocks.watched.clear(); mocks.toast.mockClear(); mocks.write.mockReset(); mocks.context.workspace = "ws-one"; mocks.settings = { labsNames: true };
  files = {
    "app.ts": { text: 'import { total } from "./cart";\n\nconst a = total([1]);\nconst b = missing(a);\nexport { b };\n// total is a number\n', mtime: 1 },
    "cart.ts": { text: "export function total(xs: number[]): number {\n  const xs2 = xs;\n  const sum = 0;\n  return sum + xs2.length;\n}\n", mtime: 1 },
    "other.ts": { text: 'import { total } from "./cart";\ntotal([2]);\n', mtime: 1 },
  };
  mocks.list.mockImplementation(async () => Object.entries(files).map(([name, f]) => ({ name, kind: "file", size: f.text.length, mtime: f.mtime })));
  mocks.stat.mockImplementation(async (p: string) => { const f = files[rel(p)]; if (!f) throw Object.assign(new Error("no such file"), { code: "not_found" }); return { kind: "file", exists: true, size: f.text.length, mtime: f.mtime }; });
  mocks.read.mockImplementation(async (p: string) => { const f = files[rel(p)]; if (!f) throw Object.assign(new Error("no such file"), { code: "not_found" }); return f.text; });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); });
});
afterEach(() => { act(() => render(null, root)); root.remove(); localStorage.clear(); });

it("off: the keys are not taken, nothing shows and no other file is read", async () => {
  await flip({});
  await open("app.ts"); await caret("total(");
  mocks.read.mockClear(); mocks.list.mockClear();
  expect(await press("F12")).toBe(false);
  // F2 is left to renaming the file, as without the lab.
  // Back and forward are the Editor's own, with or without the lab (trail.ui.test.tsx).
  expect([card(), panel()]).toEqual([null, null]);
  expect(mocks.read).not.toHaveBeenCalled();
  expect(mocks.list).not.toHaveBeenCalled();
});

it("on: nothing is read before the first question either", async () => {
  await open("app.ts");
  mocks.read.mockClear();
  await new Promise((r) => { setTimeout(r, 100); });
  expect(mocks.read).not.toHaveBeenCalled();
});

it("F12 goes to the definition in the other file, Alt with the arrows back and forth, also past an edit above", async () => {
  await open("app.ts"); await caret("total(");
  expect(await press("F12")).toBe(true);
  await until(() => { expect(front()).toBe("cart.ts"); expect(caretLine()).toContain("function total"); });
  const back = () => root.querySelector<HTMLElement>(".ed-names-back");
  expect(back()?.textContent).toContain("Back to app.ts");
  // The line it came from has moved down meanwhile.
  await open("app.ts");
  await act(async () => { editor().dispatch({ changes: { from: 0, insert: "// one\n// two\n" } }); });
  await open("cart.ts"); await caret("total(");
  await press("ArrowLeft", { altKey: true });
  await until(() => { expect(front()).toBe("app.ts"); expect(caretLine()).toBe("const a = total([1]);"); });
  await press("ArrowRight", { altKey: true });
  await until(() => expect(front()).toBe("cart.ts"));
  expect(back()?.textContent).toContain("app.ts");
});

it("no definition is said as that, with Find in files; Escape puts it away", async () => {
  await open("app.ts"); await caret("missing");
  await press("F12");
  await until(() => expect(card()?.textContent).toContain("No definition of “missing” in this folder. It may come from a package."));
  const find = [...(card()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Find in files");
  await act(async () => { find?.click(); });
  await until(() => expect(root.querySelector<HTMLInputElement>('input[aria-label="Find in files"]')?.value).toBe("missing"));
  expect(card()).toBeNull();
});

it("Shift+F12: the definition first, then each file, unsaved edits counted, comments only when asked", async () => {
  await open("other.ts");
  await act(async () => { editor().dispatch({ changes: { from: text().length, insert: "total([3]);\n" } }); });
  await open("app.ts"); await caret("total(");
  await press("F12", { shiftKey: true });
  await until(() => expect(panel()?.querySelector(".names-count")?.textContent).toBe("5 lines use it in 2 files"));
  expect(rows()).toEqual([
    "cart.ts line 1: export function total(xs: number[]): number {", 'app.ts line 1: import { total } from "./cart";', "app.ts line 3: const a = total([1]);",
    'other.ts line 1: import { total } from "./cart";', "other.ts line 2: total([2]);", "other.ts line 3: total([3]);",
  ]);
  const list = panel()?.querySelector<HTMLElement>('[role="listbox"]'), key = (k: string) => act(async () => { list?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
  await act(async () => { panel()?.querySelector<HTMLElement>('.names-quiet input')?.click(); });
  expect(rows()).toHaveLength(7);
  await act(async () => { panel()?.querySelector<HTMLElement>('.names-quiet input')?.click(); });
  await key("Escape");
  expect(panel()).toBeNull();
  expect(front()).toBe("app.ts"); expect(caretLine()).toBe("const a = total([1]);");
  await press("F12", { shiftKey: true });
  await until(() => expect(rows()).toHaveLength(6));
  const again = panel()?.querySelector<HTMLElement>('[role="listbox"]');
  for (const k of ["End", "Enter"]) await act(async () => { again?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
  await until(() => { expect(front()).toBe("other.ts"); expect(caretLine()).toBe("total([3]);"); });
});

it("a name only this file can use is looked for only here", async () => {
  await open("cart.ts"); await caret("sum +"); mocks.read.mockClear();
  await press("F12", { shiftKey: true });
  await until(() => expect(rows()).toEqual(["cart.ts line 3: const sum = 0;", "cart.ts line 4: return sum + xs2.length;"]));
  expect(panel()?.textContent).toContain("Only this file can use this name.");
  expect(mocks.read).not.toHaveBeenCalled();
});

it("F2 changes the uses of one name as one step to undo, and says when other files use it", async () => {
  await open("cart.ts"); await caret("sum +");
  await act(async () => { editor().focus(); });
  await press("F2");
  await until(() => expect(card()?.querySelector("input")).not.toBeNull());
  const type = async (v: string, key = "Enter") => { const i = card()?.querySelector("input") as HTMLInputElement; await act(async () => { i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); }); const said = card()?.querySelector(".ed-name-said")?.textContent; await act(async () => { i.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); }); return said; };
  const before = text();
  expect(await type("2x")).toContain("starts with a letter");
  expect(text()).toBe(before);
  expect(await type("xs2", "a")).toContain("already a name in this file");
  await type("all");
  expect(text()).toContain("const all = 0;\n  return all + xs2.length;");
  expect(mocks.toast).toHaveBeenCalledWith("Renamed sum to all in 2 places");
  await act(async () => { undo(editor()); });
  expect(text()).toBe(before);
});

it("a shared name: other files by name, nothing outside this one ticked, one button and one Undo", async () => {
  await open("cart.ts"); await caret("total(");
  await act(async () => { editor().focus(); });
  await press("F2");
  await until(() => expect(card()?.textContent).toContain("Other files that use this name keep the old one."));
  expect(card()?.textContent).toContain("Found by name.");
  const before = text(), i = card()?.querySelector("input") as HTMLInputElement, other = () => [...(card()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Look in other files") as HTMLButtonElement;
  expect(other().disabled).toBe(true); // the old name is no new one
  await act(async () => { i.value = "sumOf"; i.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { other().click(); });
  const sheet = () => root.querySelector(".rename"), main = () => sheet()?.querySelector<HTMLButtonElement>(".rep-main");
  await until(() => expect(main()?.textContent).toBe("Rename 1 in 1 file"));
  await until(() => expect([...(sheet()?.querySelectorAll(".rep-title") ?? [])].map((t) => t.getAttribute("aria-label"))).toEqual(["In this file, 1 of 1 ticked", expect.stringMatching(/^In \d other files, found by name, 0 of \d+ ticked$/), expect.stringMatching(/^Also written in \d+ comments? (and|or) texts?, 0 of \d+ ticked$/)]));
  expect(text()).toBe(before); // nothing was changed yet
  const app = [...(sheet()?.querySelectorAll<HTMLElement>('.fif-file[role="option"]') ?? [])].find((r) => r.getAttribute("aria-label")?.startsWith("app.ts"));
  await act(async () => { app?.click(); });
  expect(main()?.textContent).toMatch(/^Rename \d+ in 2 files$/);
  mocks.write.mockImplementation(async (p: string, t: string) => { files[p.replace(`${WORKSPACE}/`, "")] = { text: t, mtime: 5 }; });
  const was = files["app.ts"]?.text;
  await act(async () => { main()?.click(); });
  await until(() => expect(sheet()?.querySelector(".rep-sum")?.textContent).toMatch(/^Renamed \d+ in 2 files\./));
  expect(files["app.ts"]?.text).toContain("sumOf(");
  expect(files["cart.ts"]?.text).toContain("function sumOf");
  await act(async () => { [...(sheet()?.querySelectorAll<HTMLElement>("button") ?? [])].find((b) => b.textContent === "Undo")?.click(); });
  await until(() => expect(sheet()?.querySelector(".rep-sum")?.textContent).toBe("Put back 2 files."));
  expect(files["app.ts"]?.text).toBe(was);
  expect(text()).toBe(before);
});

it("Quick open: @ finds a name, and without it files again", async () => {
  await open("app.ts");
  await press("p", { ctrlKey: true });
  await until(() => expect(root.querySelector('input[aria-label="Go to file"]')).not.toBeNull());
  const put = (el: HTMLInputElement | null, v: string) => act(async () => { if (el) { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); } });
  await put(root.querySelector('input[aria-label="Go to file"]'), "@tot");
  await until(() => expect(root.querySelector(".name-find .res")?.textContent).toContain("totalfunctioncart.ts"));
  const field = () => root.querySelector<HTMLInputElement>(".name-find input");
  expect(field()?.value).toBe("@tot");
  await put(field(), "@zzzz"); // nothing found is read out, not only shown
  await until(() => expect(root.querySelector('.name-find [role="status"]')?.textContent).toContain("No name matches"));
  await put(field(), "@tot");
  await until(() => expect(root.querySelector(".name-find .res")?.textContent).toContain("totalfunctioncart.ts"));
  await act(async () => { field()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await until(() => { expect(front()).toBe("cart.ts"); expect(caretLine()).toContain("function total"); });
  await press("t", { ctrlKey: true, code: "KeyT" });
  await until(() => expect(field()).not.toBeNull());
  await put(field(), "");
  await until(() => expect(root.querySelector('input[aria-label="Go to file"]')).not.toBeNull());
});

it("a file changed on disk since it was read: the name is found where it is now", async () => {
  await open("app.ts"); await caret("total(");
  await press("F12", { shiftKey: true });
  await until(() => expect(rows().length).toBeGreaterThan(3));
  await act(async () => { panel()?.querySelector<HTMLElement>('[role="listbox"]')?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  files["cart.ts"] = { text: "// moved\n// down\n\nexport function total() {}\n", mtime: 2 };
  await act(async () => { mocks.watched.get(WORKSPACE)?.([{ name: "cart.ts", kind: "modified" }]); });
  await press("F12");
  await until(() => { expect(front()).toBe("cart.ts"); expect(caretLine()).toBe("export function total() {}"); });
  expect(editor().state.doc.lineAt(editor().state.selection.main.head).number).toBe(4);
});

it("a definition answer cannot jump after the words in the asking buffer change", async () => {
  await open("cart.ts"); await open("app.ts"); await caret("total(");
  const { makeEngine } = await import("../src/names/load");
  const making = vi.mocked(makeEngine), original = making.getMockImplementation();
  if (!original) throw new Error("Expected the real name engine");
  const answered = vi.fn();
  making.mockImplementationOnce((host) => {
    const engine = original(host);
    let first = true;
    return { ...engine, define: async (spot) => {
      if (!first) return engine.define(spot);
      first = false;
      // Change only the asking text before its answer arrives, before any busy card could retire it.
      const v = editor(), at = v.state.doc.toString().indexOf("total(");
      expect(at).toBeGreaterThanOrEqual(0);
      v.dispatch({ changes: { from: at, to: at + 5, insert: "other" } });
      answered();
      return { kind: "at", name: "total", place: { path: "cart.ts", line: 1, col: 17, text: "export function total(xs: number[]): number {" } };
    } };
  });
  expect(await press("F12")).toBe(true);
  await until(() => expect(answered).toHaveBeenCalledTimes(1));
  await act(async () => {});
  expect(front()).toBe("app.ts");
  expect(text()).toContain("const a = other([1]);");
  expect(root.querySelector(".ed-names-back")).toBeNull();
  expect(mocks.write).not.toHaveBeenCalled();
  // A fresh question in the same edited buffer still navigates to the ordinary imported definition.
  await caret("total }");
  expect(await press("F12")).toBe(true);
  await until(() => { expect(front()).toBe("cart.ts"); expect(caretLine()).toContain("function total"); });
  expect(mocks.write).not.toHaveBeenCalled();
});

it("the workspace is left while an answer is on its way: it opens nothing in the next one", async () => {
  await open("app.ts"); await caret("total(");
  let let_go = () => {};
  mocks.read.mockImplementation((p: string) => (rel(p) === "cart.ts" ? new Promise((ok) => { let_go = () => ok("export function total() {}"); }) : Promise.resolve(files[rel(p)]?.text ?? "")));
  await press("F12");
  await vi.waitFor(() => expect(mocks.read.mock.calls.some(([p]) => rel(p as string) === "cart.ts")).toBe(true), slow);
  mocks.context.workspace = "ws-two"; files = { "new.ts": { text: "const x = 1;\n", mtime: 1 } };
  await say("context", { workspace: "ws-two" });
  let_go();
  await act(async () => { await new Promise((r) => { setTimeout(r, 80); }); });
  expect(front()).toBeUndefined();
  expect([card(), panel(), root.querySelector(".ed-names-back"), root.querySelector(".err, .banner")]).toEqual([null, null, null, null]);
});

it("the switch turned off with a list open: it goes, with the keys", async () => {
  await open("app.ts"); await caret("total(");
  await press("F12", { shiftKey: true });
  await until(() => expect(panel()).not.toBeNull());
  await flip({});
  expect(panel()).toBeNull();
  expect(await press("F12")).toBe(false);
  expect(root.querySelector(".ed-names-back")).toBeNull();
});

it("a file gone since: the Editor says so, and Back leaves it out", async () => {
  await open("app.ts"); await caret("total(");
  await press("F12");
  await until(() => expect(front()).toBe("cart.ts"));
  await act(async () => { root.querySelector<HTMLElement>('.tabs [data-tab="app.ts"] [aria-label^="Close"]')?.click(); });
  delete files["app.ts"];
  await press("ArrowLeft", { altKey: true });
  await until(() => expect(root.querySelector(".ed-names-back")).toBeNull());
  expect(front()).toBe("cart.ts");
});

it("the folder taken back: this file still answers, and what needs the folder is said to", async () => {
  await open("app.ts");
  await say("access", { lost: ["host.fs"], back: [] });
  mocks.read.mockClear(); mocks.list.mockClear();
  await caret("b };"); await press("F12");
  await until(() => expect(caretLine()).toBe("const b = missing(a);"));
  await caret("total(");
  await press("F12");
  await until(() => expect(card()?.textContent).toContain("The folder can’t be read now, so only this file was looked in."));
  expect(front()).toBe("app.ts");
  expect(mocks.read.mock.calls.length + mocks.list.mock.calls.length).toBe(0);
  await say("access", { lost: [], back: ["host.fs"] });
  await press("F12");
  await until(() => expect(front()).toBe("cart.ts"));
});
