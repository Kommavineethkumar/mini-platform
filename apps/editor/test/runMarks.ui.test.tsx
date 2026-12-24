// @vitest-environment happy-dom
// Run and fix (Labs, `labsRun`) through the app: the run marks beside tests and scripts, the command shown before a press runs it,
// the key and the list for the test the caret is in, and how it went until the test is edited.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { WORKSPACE } from "../src/paths";

type Ask = { action: string; input: Record<string, unknown>; answer(v: unknown): void };
const mocks = vi.hoisted(() => ({
  stat: vi.fn(), read: vi.fn(), list: vi.fn(), write: vi.fn(), sent: vi.fn(), toast: vi.fn(), openView: vi.fn(), asks: [] as Ask[], terminal: true, settings: {} as Record<string, unknown>,
  heard: new Map<string, Set<(v: unknown) => void>>(), context: { workspace: "ws-run" }, kv: new Map<string, unknown>(),
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, context: mocks.context, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: mocks.toast, toastError: mocks.toast, openView: mocks.openView },
  intents: { send: async (i: unknown) => { mocks.sent(i); return { ok: true, status: "opened" }; } },
  get settings() { return mocks.settings; },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
  kv: { get: async (k: string) => mocks.kv.get(k), set: async (k: string, v: unknown) => { mocks.kv.set(k, v); }, delete: async () => {}, list: async () => [] },
  capabilities: async () => ({ "host.pty": { available: true } }),
  actions: { list: async () => (mocks.terminal ? [{ appId: "dev.mini.terminal", id: "terminal.task.run.v1" }] : []) },
  call: (action: string, input: Record<string, unknown>) => new Promise((ok) => { mocks.asks.push({ action, input, answer: ok }); }),
} }));

let FILES: Record<string, string> = {};
const slow = { timeout: 5000 };
let root: HTMLDivElement;
const $ = (sel: string) => root.querySelector<HTMLElement>(sel);
const fire = (name: string, v: unknown) => act(async () => { for (const fn of [...(mocks.heard.get(name) ?? [])]) fn(v); });
const settle = () => act(async () => { await new Promise((r) => { setTimeout(r, 30); }); });
const mount = async (settings: Record<string, unknown> = { labsRun: true }) => { mocks.settings = settings; root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); };
const front = () => $('.tabs [data-on="true"]')?.title;
const open = async (path: string) => {
  const row = () => $(`.trow[title="${path}"]`);
  await vi.waitFor(() => expect(row()).not.toBeNull(), slow);
  await act(async () => { row()?.click(); });
  await vi.waitFor(() => expect(front()).toBe(path), slow);
  await settle();
};
const editor = () => { const el = $(".cm-editor"), v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return v; };
const key = async (k: string, more: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more }); await act(async () => { ($(".cm-content") ?? root).dispatchEvent(e); }); await settle(); return e; };
const asked = (what: string) => mocks.asks.filter((a) => a.action === `terminal.${what}.v1`);
const say = async (what: string, v: unknown) => { await vi.waitFor(() => expect(asked(what).length).toBeGreaterThan(0), slow); await act(async () => { asked(what).at(-1)?.answer(v); }); await settle(); };
const ended = (exitCode: number, output = "") => ({ state: "finished", exitCode, output, truncated: false });
const status = () => $(".status .ed-run")?.textContent;
const TEST = `import { describe, it } from "vitest";

describe("sum", () => {
  it("adds", () => {
    one();
  });
  it("takes", () => {});
});
`;
const ADDS = "npx --no-install vitest run a.test.js -t '^sum adds$'";
const marks = () => [...root.querySelectorAll<HTMLElement>(".cm-run-mark")].map((m) => `${m.parentElement?.textContent} ${m.dataset.run?.split("\u0001").pop()} ${m.dataset.how}${m.dataset.here === undefined ? "" : " here"}`);
const mark = (line: number) => { const m = [...root.querySelectorAll<HTMLElement>(".cm-run-mark")].find((x) => x.parentElement?.textContent === String(line)); if (!m) throw new Error(`no mark at ${line}`); return m; };
const ready = (n = 3) => vi.waitFor(() => expect(marks()).toHaveLength(n), slow);
const rest = async (line: number) => { await act(async () => { mark(line).dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); await new Promise((r) => { setTimeout(r, 90); }); }); };
const press = async (line: number) => { await act(async () => { mark(line).click(); }); await settle(); };
const card = () => $(".ed-run-card")?.textContent;
const caret = (at: string) => act(async () => { const v = editor(); v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf(at) } }); });
const begun = () => say("task.run", { started: true, sessionId: "pty_1", mark: "0:1", cwd: "/w", shellIntegration: true, reused: false });
const FAIL = "      Tests  1 failed | 1 skipped (2)\nAssertionError: no\n ❯ a.test.js:5:5";

beforeEach(() => {
  mocks.heard.clear(); mocks.asks.length = 0; mocks.kv.clear(); mocks.terminal = true; mocks.context.workspace = "ws-run"; mocks.sent.mockClear(); mocks.toast.mockClear();
  vi.spyOn(EditorView.prototype, "focus").mockImplementation(() => {});
  FILES = { "package.json": '{\n  "scripts": {\n    "test": "vitest",\n    "check": "tsc"\n  },\n  "devDependencies": { "vitest": "3" }\n}', "a.test.js": TEST, "b.js": "one();\n" };
  const path = (p: string) => p.replace(WORKSPACE, "").replace(/^\//, "");
  mocks.list.mockImplementation(async (p: string) => (path(p) ? [] : Object.keys(FILES).map((name) => ({ name, kind: "file" }))));
  mocks.stat.mockImplementation(async (p: string) => ({ kind: "file", size: 1, mtime: 1, exists: path(p) in FILES }));
  mocks.read.mockImplementation(async (p: string) => { const t = FILES[path(p)]; if (t === undefined) throw Object.assign(new Error("gone"), { code: "not_found" }); return t; });
  mocks.write.mockImplementation(async (p: string, text: string) => { FILES[path(p)] = text; });
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });


it("off: no mark, no room for one, and the key is left alone", async () => {
  await mount({}); await open("a.test.js"); await settle();
  expect($(".cm-run-mark, .ed.runs")).toBeNull();
  expect((await key("F9", { ctrlKey: true })).defaultPrevented).toBe(false);
});

it("a mark beside each test and group, none in other files, and the one the caret is in stands out", async () => {
  await mount(); await open("a.test.js"); await ready();
  expect(marks()).toEqual(["3 g:sum ready", "4 adds ready", "7 takes ready"]);
  await caret("one()");
  expect(marks()).toEqual(["3 g:sum ready", "4 adds ready here", "7 takes ready"]);
  await open("package.json"); await ready(2);
  await rest(4);
  expect(card()).toBe("Run this commandnpm run check");
  await open("b.js"); await settle();
  expect(marks()).toEqual([]);
}, 20_000);

it("shows the whole command, a press runs exactly that, and the mark says how it went until the test is edited", async () => {
  await mount(); await open("a.test.js"); await ready();
  await rest(4);
  expect(card()).toBe(`Run this test${ADDS}`);
  expect(asked("task.run")).toHaveLength(0);
  await press(4);
  await vi.waitFor(() => expect(asked("task.run")[0]?.input).toEqual({ command: ADDS, cwd: WORKSPACE }), slow);
  await begun();
  expect(marks()[1]).toBe("4 adds running");
  await say("task.follow", ended(1, FAIL));
  expect(status()).toBe("Failed: 1 error");
  expect(marks()).toEqual(["3 g:sum ready", "4 adds failed", "7 takes ready"]);
  expect([...root.querySelectorAll(".cm-lineNumbers .cm-run-line")].map((e) => e.textContent)).toEqual(["5"]); // the error's own mark, in the same column
  await rest(4);
  expect(card()).toMatch(/^Failed, \d sRun this test/);
  await caret("it(\"adds");
  expect([...root.querySelectorAll('.status [role="status"]')].map((e) => e.textContent?.trim())).toContainEqual(expect.stringMatching(/^“adds”: Failed, \d s$/));
  // Edited elsewhere, it still stands, at the line the test is on now.
  await act(async () => { editor().dispatch({ changes: { from: 0, insert: "// top\n" } }); await new Promise((r) => { setTimeout(r, 500); }); });
  expect(marks()[1]).toMatch(/^5 adds failed/);
  await act(async () => { const v = editor(); v.dispatch({ changes: { from: v.state.doc.toString().indexOf("one()"), insert: "x" } }); });
  expect(marks()[1]).toMatch(/^5 adds ready/);
  await act(async () => { await new Promise((r) => { setTimeout(r, 500); }); });
  expect(marks()[1]).toMatch(/^5 adds ready/);
}, 20_000);

it("pressed before its command was on screen, it is shown in the list first; after that the key runs it at once", async () => {
  await mount(); await open("a.test.js"); await ready();
  await caret("one()");
  expect((await key("F9", { ctrlKey: true })).defaultPrevented).toBe(true);
  await vi.waitFor(() => expect($(".run-res")).not.toBeNull(), slow);
  expect(asked("task.run")).toHaveLength(0);
  expect($('.run-res[aria-selected="true"] .c')?.textContent).toBe(ADDS);
  await act(async () => { $(".run-pick input")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await settle();
  expect(asked("task.run")[0]?.input).toMatchObject({ command: ADDS });
  await begun(); await say("task.follow", ended(0, "      Tests  1 passed | 1 skipped (2)"));
  expect(marks()[1]).toBe("4 adds passed here");
  await key("F9", { ctrlKey: true });
  await vi.waitFor(() => expect(asked("task.run")).toHaveLength(2), slow);
  expect($(".run-pick")).toBeNull();
  await begun(); await say("task.follow", ended(0, "      Tests  1 passed | 1 skipped (2)"));
  // A new name is a new command, so it is shown again.
  await act(async () => { const v = editor(); v.dispatch({ changes: { from: v.state.doc.toString().indexOf("adds"), insert: "really " } }); });
  await key("F9", { ctrlKey: true });
  await vi.waitFor(() => expect($('.run-res[aria-selected="true"] .c')?.textContent).toContain("sum really adds"), slow);
  expect(asked("task.run")).toHaveLength(2);
}, 20_000);

it("the list starts with the test at the cursor, and only there", async () => {
  await mount(); await open("a.test.js"); await ready();
  await caret("takes");
  await key("F9", { shiftKey: true });
  await vi.waitFor(() => expect($(".run-res")).not.toBeNull(), slow);
  expect([...root.querySelectorAll(".run-res")].map((r) => r.querySelector(".n")?.textContent).slice(0, 2)).toEqual(["takes", "a.test.js (tests)"]);
  expect($(".run-res .last")?.textContent).toBe("At the cursor");
  await key("Escape"); await act(async () => { $(".run-pick input")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await caret("import");
  await key("F9", { shiftKey: true });
  await vi.waitFor(() => expect($(".run-res .n")?.textContent).toBe("a.test.js (tests)"), slow);
}, 20_000);

it("runs the failed test again on save when ticked, and the mark follows", async () => {
  await mount(); await open("a.test.js"); await ready();
  await rest(4); await press(4); await begun(); await say("task.follow", ended(1, FAIL));
  await act(async () => { $('.run-panel input[type="checkbox"]')?.click(); });
  await act(async () => { const v = editor(); v.dispatch({ changes: { from: v.state.doc.toString().indexOf("one()"), insert: "x" } }); });
  await key("s", { ctrlKey: true }); await act(async () => { await new Promise((r) => { setTimeout(r, 600); }); });
  expect(asked("task.run")[1]?.input).toMatchObject({ command: ADDS, onlyThere: true, sessionId: "pty_1" });
  await begun(); await say("task.follow", ended(0, "      Tests  1 passed | 1 skipped (2)"));
  await vi.waitFor(() => expect(marks()[1]).toMatch(/^4 adds passed/), slow);
}, 20_000);

it("a run that found no test leaves no verdict; switched off, every mark goes", async () => {
  await mount(); await open("a.test.js"); await ready();
  await rest(4); await press(4); await begun(); await say("task.follow", ended(0, "      Tests  2 skipped (2)"));
  expect(status()).toBe("Not run");
  expect($(".run-panel")?.textContent).toContain("No test ran.");
  expect(marks()[1]).toBe("4 adds ready");
  await rest(3); await press(3); await begun();
  mocks.settings = {}; await fire("settings", {});
  expect($(".cm-run-mark, .ed.runs, .ed-run-card")).toBeNull();
  await say("task.follow", ended(1, FAIL));
  expect($(".cm-run-mark")).toBeNull();
}, 20_000);

it("one test has one place to press: the Run at the end of its line gives way to the mark, and More runs what the mark runs", async () => {
  await mount(); await open("a.test.js"); await ready();
  // scripts.css hides these while there are marks in the margin; the whole file has none, so its Run stays.
  await vi.waitFor(() => expect([...root.querySelectorAll<HTMLElement>(".cm-run")].map((e) => [e.textContent, e.dataset.one])).toEqual([["Run file", undefined], ["Run", ""], ["Run", ""], ["Run", ""]]), slow);
  await caret("one()");
  await act(async () => { $("[aria-label='More']")?.click(); });
  const item = (words: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((e) => e.textContent?.includes(words));
  await act(async () => { if (!item("Run this test")) item("More…")?.click(); });
  const row = item("Run this test");
  await act(async () => { row?.click(); }); await settle();
  await vi.waitFor(() => expect(asked("task.run")).toHaveLength(1), slow);
  expect(asked("task.run")[0]?.input).toEqual({ command: ADDS, cwd: WORKSPACE });
  await begun();
  expect(marks()[1]).toBe("4 adds running here");
}, 20_000);
