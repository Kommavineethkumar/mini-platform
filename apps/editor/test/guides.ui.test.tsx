// @vitest-environment happy-dom
// See how code is nested (Labs, `labsGuides`) through the app: nothing of it while it is off, lines and marks while it is on, and
// both ways while a file is open. Where the names sit needs a real layout: tools/e2e/labs-codeguides.e2e.mjs.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { WORKSPACE } from "../src/paths";

const mocks = vi.hoisted(() => ({ stat: vi.fn(), read: vi.fn(), list: vi.fn(), write: vi.fn(), settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>() }));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, context: { workspace: "ws-guides" }, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: () => {} }, intents: { send: async () => ({}) },
  get settings() { return mocks.settings; },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
  kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] },
} }));

const FILES: Record<string, string> = { "a.py": "def f():\n    if a:\n        b()  \n    c()  \n", "b.ts": "f({\n  a: 1,\n\tb: 2,\n});\n" };
const slow = { timeout: 5000 };
let root: HTMLDivElement;
const flip = async (on: boolean) => { mocks.settings = { labsGuides: on }; await act(async () => { for (const fn of [...(mocks.heard.get("settings") ?? [])]) fn(mocks.settings); }); };
const open = async (name: string) => {
  const row = () => root.querySelector<HTMLElement>(`.trow[title="${name}"]`);
  await vi.waitFor(() => expect(row()).not.toBeNull(), slow);
  await act(async () => { row()?.click(); });
  await vi.waitFor(() => expect(root.querySelector(`.tabs [data-on="true"][title="${name}"]`)).not.toBeNull(), slow);
};
const mount = async () => { root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); };
const editor = () => { const el = root.querySelector<HTMLElement>(".cm-editor"), v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return v; };
/** Guides on each line, the strong one marked. */
const lines = () => [...root.querySelectorAll<HTMLElement>(".cm-line")].map((l) => ((l.getAttribute("style") ?? "").match(/linear-gradient\(var\(--guide(-on)?\)/g) ?? []).map((g) => (g.includes("-on") ? "on" : "-")).join(""));
const strays = () => [...root.querySelectorAll(".cm-stray-end, .cm-stray-mixed")].map((e) => e.className);

beforeEach(() => {
  mocks.heard.clear(); mocks.settings = {};
  vi.spyOn(EditorView.prototype, "focus").mockImplementation(() => {});
  mocks.list.mockResolvedValue(Object.keys(FILES).map((name) => ({ name, kind: "file" })));
  mocks.stat.mockResolvedValue({ kind: "file", size: 1, mtime: 1 });
  mocks.read.mockImplementation(async (p: string) => FILES[p.replace(`${WORKSPACE}/`, "")]);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

it("off there is no trace of it; on, off and on again while a file is open", async () => {
  await mount(); await open("a.py");
  expect(lines()).toEqual(["", "", "", "", ""]);
  expect(root.querySelector(".cm-around")).toBeNull();
  await flip(true);
  await vi.waitFor(() => expect(lines()).toEqual(["", "on", "on-", "on", ""]), slow); // the caret is on `def f():`, which opens it
  expect(root.querySelector<HTMLElement>(".cm-around")?.hidden).toBe(true);
  const v = editor();
  await act(async () => { v.dispatch({ selection: { anchor: v.state.doc.line(3).from } }); });
  expect(lines()).toEqual(["", "-", "-on", "-", ""]);
  await open("b.ts");
  await vi.waitFor(() => expect(lines()[1]).toBe("on"), slow);
  await flip(false);
  expect(lines().join("")).toBe("");
  expect(root.querySelector(".cm-around")).toBeNull();
  await open("a.py"); // was in the background when it went off
  await vi.waitFor(() => expect(lines().join("")).toBe(""), slow);
  expect(editor().state.doc.toString()).toBe(FILES["a.py"]);
});

it("stray white space shows where the caret is or something was written, and never the space just typed", async () => {
  mocks.settings = { labsGuides: true };
  await mount(); await open("a.py");
  await vi.waitFor(() => expect(lines()[1]).toBe("on"), slow);
  expect(strays()).toEqual([]);
  const v = editor(), at = (n: number) => v.state.doc.line(n);
  await act(async () => { v.dispatch({ selection: { anchor: at(3).from } }); });
  expect(strays()).toEqual(["cm-stray-end"]);
  await act(async () => { v.dispatch({ selection: { anchor: at(3).to } }); });
  expect(strays()).toEqual([]);
  await act(async () => { v.dispatch({ changes: { from: at(4).from + 4, insert: "x" }, selection: { anchor: 0 } }); });
  expect(strays()).toEqual(["cm-stray-end"]);
  await open("b.ts");
  await vi.waitFor(() => expect(lines()[1]).toBe("on"), slow);
  await act(async () => { const w = editor(); w.dispatch({ selection: { anchor: w.state.doc.line(3).to } }); });
  expect(strays()).toEqual(["cm-stray-mixed"]);
});
