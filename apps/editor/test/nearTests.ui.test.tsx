// @vitest-environment happy-dom
// From a file to its tests through the app: the key and the row in More, the short list, the way to ask for tests, and the tests for
// what changed in Run….
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";

const mocks = vi.hoisted(() => ({ stat: vi.fn(), read: vi.fn(), list: vi.fn(), watch: vi.fn(), write: vi.fn(), send: vi.fn(), request: vi.fn(), toast: vi.fn(), status: vi.fn(), call: vi.fn(async (_action: string, _input: unknown): Promise<unknown> => new Promise(() => {})), settings: {} as Record<string, unknown>, files: {} as Record<string, string> }));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, git: { status: mocks.status }, context: { workspace: "ws-near" }, handle: () => () => {}, view: {}, get settings() { return mocks.settings; }, call: mocks.call, request: mocks.request, intents: { send: mocks.send },
  capabilities: async () => ({}), actions: { list: async () => [{ appId: "dev.mini.terminal", id: "terminal.task.run.v1" }] },
  ui: { setTitle: () => {}, toast: mocks.toast, toastError: mocks.toast }, on: () => () => {},
} }));

const rel = (p: string) => p.replace(/^\$\{workspace\}\/?/, "");
let root: HTMLDivElement;
const view = () => { const el = root.querySelector<HTMLElement>(".cm-editor"); const v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return v; };
const front = () => root.querySelector<HTMLElement>('.tab[data-on="true"]')?.dataset.flipKey;
const line = () => { const s = view().state; return s.doc.lineAt(s.selection.main.head).number; };
const open = async (...path: string[]) => {
  for (const name of path) {
    const row = () => root.querySelector<HTMLElement>(`.trow[title="${name}"]`);
    await vi.waitFor(() => expect(row()).not.toBeNull());
    await act(async () => { row()?.click(); });
  }
  await vi.waitFor(() => { expect(front()).toBe(path.at(-1)); view(); }, { timeout: 10_000 });
  await new Promise((r) => { requestAnimationFrame(r); });
  root.querySelector<HTMLElement>(".cm-content")?.blur();
};
const caret = async (words: string) => { const v = view(); v.contentDOM.blur(); await act(async () => { v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf(words) } }); }); };
const press = async () => { const e = new KeyboardEvent("keydown", { key: "T", code: "KeyT", altKey: true, shiftKey: true, bubbles: true, cancelable: true }); await act(async () => { window.dispatchEvent(e); }); return e; };
const list = () => document.querySelector<HTMLElement>(".near-pick");

const NODE = 'import test from "node:test";\n';
beforeEach(async () => {
  localStorage.clear();
  mocks.files = {
    "package.json": '{"name":"shop","scripts":{"test":"node --test"}}', "cart.js": "export function total(a) {\n  return a;\n}\n\nexport function receipt(a) {\n  return a;\n}\n",
    "cart.test.js": `${NODE}test("total adds up", () => {\n  total([]);\n});\ntest("prints", () => {\n  receipt([]);\n});\n`,
    "money.js": "export const round = (a) => a;\n", "one.test.js": `${NODE}import "./money.js";\ntest("x", () => {});\n`, "two.test.js": `${NODE}import "./money.js";\ntest("round", () => {});\n`, "tax.js": "export const tax = 1;\n", "notes.txt": "hi\n",
  };
  mocks.settings = {}; mocks.call.mockClear(); mocks.toast.mockClear();
  mocks.list.mockImplementation(async (p: string) => (rel(p) ? [] : Object.keys(mocks.files).map((name) => ({ name, kind: "file", size: 1, mtime: 0 }))));
  mocks.stat.mockResolvedValue({ kind: "file", size: 1, mtime: 1 });
  mocks.read.mockImplementation(async (p: string) => { const t = mocks.files[rel(p)]; if (t === undefined) throw new Error("not there"); return t; });
  mocks.status.mockImplementation(async () => ({ repo: "/ws", branch: "main", files: ["cart.js", "tax.js"].map((path) => ({ path, index: ".", worktree: "M" })) }));
  mocks.send.mockReset(); mocks.send.mockResolvedValue({ ok: true });
  mocks.request.mockResolvedValue([{ id: "dev.mini.terminal", enabled: true }, { id: "dev.mini.files", enabled: true }]);
  root = document.createElement("div");
  document.body.appendChild(root);
  await act(async () => { render(<App />, root); });
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("goes to the test of the function the cursor is in, and back to that function", async () => {
  await open("cart.js");
  await caret("return a;\n}\n\nexport"); // in total
  expect((await press()).defaultPrevented).toBe(true);
  await vi.waitFor(() => { expect(front()).toBe("cart.test.js"); expect(line()).toBe(2); }, { timeout: 5000 });
  await caret("receipt");
  await press();
  await vi.waitFor(() => { expect(front()).toBe("cart.js"); expect(line()).toBe(5); }, { timeout: 5000 });
  expect(list()).toBeNull();
});

it("is in More with its key, only for a file with code, and names the way it goes", async () => {
  const more = async () => {
    await act(async () => { root.querySelector<HTMLElement>('button[aria-label="More"]')?.click(); });
    await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((e) => e.textContent?.startsWith("More…"))?.click(); });
    const got = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((e) => e.textContent ?? "");
    await act(async () => { root.querySelector<HTMLElement>('button[aria-label="More"]')?.click(); });
    return got;
  };
  await open("cart.js");
  expect((await more()).some((t) => t.startsWith("Go to its tests"))).toBe(true);
  await open("cart.test.js");
  expect((await more()).some((t) => t.startsWith("Go to the code it tests"))).toBe(true);
  await open("notes.txt");
  expect((await more()).some((t) => /tests/.test(t))).toBe(false);
});

it("several tests that import it: a short list, picked with the keyboard", async () => {
  await open("money.js");
  await press();
  await vi.waitFor(() => expect(list()?.querySelectorAll('[role="option"]')).toHaveLength(2), { timeout: 5000 });
  expect([...(list()?.querySelectorAll(".n") ?? [])].map((e) => e.textContent)).toEqual(["one.test.js", "two.test.js"]);
  expect(list()?.textContent).toContain("Imports it");
  const keys = list()?.querySelector<HTMLElement>('[role="listbox"]');
  expect(document.activeElement).toBe(keys);
  for (const key of ["ArrowDown", "Enter"]) await act(async () => { keys?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
  await vi.waitFor(() => { expect(front()).toBe("two.test.js"); expect(line()).toBe(3); }, { timeout: 5000 });
  expect(list()).toBeNull();
});

it("no test: says so, and asks the Agent for some without sending", async () => {
  await open("tax.js");
  await press();
  await vi.waitFor(() => expect(list()?.textContent).toContain("No test found for tax.js"), { timeout: 5000 });
  expect(mocks.send).not.toHaveBeenCalled();
  await act(async () => { [...(list()?.querySelectorAll<HTMLElement>("button") ?? [])].find((b) => b.textContent?.includes("Ask the Agent to write tests for it"))?.click(); });
  await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledOnce(), { timeout: 5000 });
  const sent = mocks.send.mock.calls[0]?.[0] as { intent: string; data: { prompt: string } };
  expect(sent.intent).toBe("ask.agent");
  expect(sent.data.prompt).toContain("Put them in `tax.test.js`");
  expect(sent.data.prompt).toContain("`node --test tax.test.js`");
  expect(list()).toBeNull();
});

it("Run… offers the tests for what changed, says how many and what has none, and runs them on the press only", async () => {
  mocks.settings = { labsRun: true };
  act(() => render(null, root));
  await act(async () => { render(<App />, root); });
  await open("notes.txt");
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "F9", shiftKey: true, bubbles: true, cancelable: true })); });
  const row = () => [...document.querySelectorAll<HTMLElement>(".run-pick .run-res")].find((r) => r.textContent?.includes("Tests for what you changed"));
  await vi.waitFor(() => expect(row()).toBeTruthy(), { timeout: 5000 });
  expect(row()?.textContent).toContain("1 test file for 2 changed files");
  expect(row()?.textContent).toContain("node --test cart.test.js");
  expect(row()?.textContent).toContain("No test found for tax.js.");
  expect(mocks.call).not.toHaveBeenCalledWith("terminal.task.run.v1", expect.anything());
  await act(async () => { row()?.click(); });
  await vi.waitFor(() => expect(mocks.call).toHaveBeenCalledWith("terminal.task.run.v1", expect.objectContaining({ command: "node --test cart.test.js" })), { timeout: 5000 });
});
