// @vitest-environment happy-dom
// Say what is wrong in this file (Labs, `labsProblems`) through the app: off, on, flipped while a file is open, and repaired.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { WORKSPACE } from "../src/paths";

const mocks = vi.hoisted(() => ({ stat: vi.fn(), read: vi.fn(), list: vi.fn(), write: vi.fn(), settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>() }));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, context: { workspace: "ws-problems" }, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: () => {} }, intents: { send: async () => ({}) },
  get settings() { return mocks.settings; },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
  kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] },
} }));

const FILES: Record<string, string> = {
  "stalls.json": '{\n  "gate": "Plants"\n  "bridge": "Bread",\n}\n',
  "rota.csv": "name,day,stall\nPriya,Friday,Desk\nTomas,Friday,Bread\nAiko,Saturday\nLena,Sunday,Plants\n",
  "good.json": '{ "a": 1 }\n', "code.ts": "const a = {'b': 1,}\n",
};
const slow = { timeout: 5000 };
let root: HTMLDivElement;
const flip = async (on: boolean) => { mocks.settings = { labsProblems: on }; await act(async () => { for (const fn of [...(mocks.heard.get("settings") ?? [])]) fn(mocks.settings); }); };
const mount = async () => { root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); };
const blur = async () => { await new Promise((r) => { requestAnimationFrame(r); }); root.querySelector<HTMLElement>(".cm-content")?.blur(); };
const open = async (name: string) => {
  const row = () => root.querySelector<HTMLElement>(`.trow[title="${name}"]`);
  await vi.waitFor(() => expect(row()).not.toBeNull(), slow);
  await act(async () => { row()?.click(); });
  await vi.waitFor(() => expect(root.querySelector(`.tabs [data-on="true"][title="${name}"]`)).not.toBeNull(), slow);
  await blur();
};
const editor = () => { const el = root.querySelector<HTMLElement>(".cm-editor"), v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return v; };
const count = () => root.querySelector<HTMLElement>(".ed-problems-count");
const said = () => root.querySelector(".ed-problem p")?.textContent;
const key = (k: string, more: KeyboardEventInit = {}) => act(async () => { editor().contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); });
const pause = () => act(async () => { await new Promise((r) => { setTimeout(r, 750); }); });

beforeEach(() => {
  mocks.heard.clear();
  // happy-dom reports a selection change in the middle of a CodeMirror update, which a focused editor refuses.
  vi.spyOn(EditorView.prototype, "focus").mockImplementation(() => {});
  mocks.list.mockResolvedValue(Object.keys(FILES).map((name) => ({ name, kind: "file" })));
  mocks.stat.mockResolvedValue({ kind: "file", size: 1, mtime: 1 });
  mocks.read.mockImplementation(async (p: string) => FILES[p.replace(`${WORKSPACE}/`, "")]);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

it("off: no count, no lines, and F8 is left alone", async () => {
  mocks.settings = {};
  await mount(); await open("stalls.json"); await pause();
  expect(count()).toBeNull();
  expect(root.querySelector(".cm-problem")).toBeNull();
  const e = new KeyboardEvent("keydown", { key: "F8", bubbles: true, cancelable: true });
  editor().contentDOM.dispatchEvent(e);
  expect(e.defaultPrevented).toBe(false);
});

it("on: the count goes to the place and says what is wrong; a repair is one Undo step", async () => {
  mocks.settings = { labsProblems: true };
  await mount(); await open("stalls.json");
  await vi.waitFor(() => expect(count()?.textContent).toBe("2 problems"), slow);
  expect(root.querySelectorAll(".cm-problem").length).toBeGreaterThanOrEqual(2);
  const v = editor();
  await act(async () => { count()?.click(); }); await blur();
  expect(said()).toBe("There is a comma missing between line 2 and line 3.");
  expect(root.querySelector(".ed-problem-said")?.textContent).toBe("There is a comma missing between line 2 and line 3.");
  expect(v.state.doc.lineAt(v.state.selection.main.head).number).toBe(2);
  await key("F8"); await blur();
  expect(said()).toBe("There is a comma too many at the end of line 3.");
  await key("F8", { shiftKey: true }); await blur();
  await act(async () => { [...root.querySelectorAll<HTMLElement>(".ed-problem button")].find((b) => b.textContent?.startsWith("Add the comma"))?.click(); }); await blur();
  expect(v.state.doc.line(2).text).toBe('  "gate": "Plants",');
  await vi.waitFor(() => expect(count()?.textContent).toBe("1 problem"), slow);
  await act(async () => { undo(v); });
  expect(v.state.doc.toString()).toBe(FILES["stalls.json"]);
  await vi.waitFor(() => expect(count()?.textContent).toBe("2 problems"), slow);
  await act(async () => { count()?.click(); }); await blur();
  await act(async () => { [...root.querySelectorAll<HTMLElement>(".ed-problem button")].find((b) => b.textContent === "Repair all 2")?.click(); }); await blur();
  expect(JSON.parse(v.state.doc.toString())).toEqual({ gate: "Plants", bridge: "Bread" });
  await vi.waitFor(() => expect(count()).toBeNull(), slow);
  await act(async () => { undo(v); });
  expect(v.state.doc.toString()).toBe(FILES["stalls.json"]);
  expect(mocks.write).not.toHaveBeenCalled();
}, 20_000);

it("says nothing in the middle of typing, then follows the text; Escape puts the sentence away", async () => {
  mocks.settings = { labsProblems: true };
  await mount(); await open("good.json"); await pause();
  expect(count()).toBeNull();
  const v = editor();
  await act(async () => { v.dispatch({ changes: { from: 1, insert: " 'b': 2," } }); });
  await act(async () => { await new Promise((r) => { setTimeout(r, 200); }); });
  expect(count()).toBeNull();
  await vi.waitFor(() => expect(count()?.textContent).toBe("1 problem"), slow);
  await key("F8"); await blur();
  expect(said()).toContain("single quotes");
  await key("Escape");
  expect(said()).toBeUndefined();
});

it("a table's odd row is said, with no repair; other files are left alone", async () => {
  mocks.settings = { labsProblems: true };
  await mount(); await open("rota.csv");
  await vi.waitFor(() => expect(count()?.textContent).toBe("1 problem"), slow);
  await act(async () => { count()?.click(); }); await blur();
  expect(said()).toBe("Row 4 has 2 cells, the others have 3.");
  expect(root.querySelector(".ed-problem button")).toBeNull();
  await open("code.ts"); await pause();
  expect(count()).toBeNull();
  await open("rota.csv");
  await vi.waitFor(() => expect(count()?.textContent).toBe("1 problem"), slow);
});

it("flipped while open: the text and the selection stay, both ways", async () => {
  mocks.settings = {};
  await mount(); await open("stalls.json");
  const v = editor();
  await act(async () => { v.dispatch({ changes: { from: 0, insert: " " }, selection: { anchor: 3, head: 7 } }); });
  await flip(true);
  await vi.waitFor(() => expect(count()).not.toBeNull(), slow);
  await flip(false);
  expect(count()).toBeNull();
  expect(root.querySelector(".cm-problem")).toBeNull();
  expect(editor()).toBe(v);
  expect([v.state.selection.main.anchor, v.state.selection.main.head, v.state.doc.toString()]).toEqual([3, 7, ` ${FILES["stalls.json"]}`]);
});

it("puts away the no-repair note when its Lab goes off and does not bring it back", async () => {
  mocks.settings = { labsProblems: true };
  await mount(); await open("good.json");
  const note = () => root.querySelector(".ed-problem-nothing");
  const repair = async () => {
    await key(".", { ctrlKey: true });
    expect(note()?.textContent).toBe("Nothing to fix here");
  };
  // The local rules load on demand; wait for the ordinary repair key to be installed.
  await vi.waitFor(repair, slow);
  const before = editor().state.doc.toString();
  await flip(false);
  expect(note()).toBeNull();
  await flip(true);
  expect(note()).toBeNull();
  await vi.waitFor(repair, slow);
  expect(editor().state.doc.toString()).toBe(before);
  expect(mocks.write).not.toHaveBeenCalled();
});
