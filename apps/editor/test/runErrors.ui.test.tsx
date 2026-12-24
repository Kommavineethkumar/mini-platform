// @vitest-environment happy-dom
// Errors from your last run, in the code (Labs, `labsRunErrors`) through the app, with a fake Terminal at the other end of the link.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import type { LastRun } from "@mini/sdk/last-run";
import { App } from "../src/App";
import { WORKSPACE } from "../src/paths";
import { PASSED_MS } from "../src/runerrors/useRunErrors";

const m = vi.hoisted(() => ({
  stat: vi.fn(), read: vi.fn(), list: vi.fn(), write: vi.fn(), settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(),
  consumed: [] as { id: string; range: string }[], subs: new Map<string, (v: unknown) => void>(), closed: 0, call: vi.fn(async (_n: string, _a: unknown): Promise<unknown> => ({ ok: true })), send: vi.fn(async (_: unknown) => ({ ok: true })), toast: vi.fn(), asks: [] as { action: string; answer(v: unknown): void }[],
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: m, context: { workspace: "ws-run" }, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: m.toast, toastError: m.toast }, intents: { send: m.send },
  get settings() { return m.settings; },
  link: { consume: (id: string, o: { range: string }) => { if (id === "coding.site") return { on: () => () => {}, call: async () => ({}), close: () => {} }; m.consumed.push({ id, range: o.range }); return { on: (e: string, fn: (v: unknown) => void) => { m.subs.set(e, fn); return () => { m.subs.delete(e); }; }, call: m.call, close: () => { m.closed++; } }; } },
  on: (name: string, fn: (v: unknown) => void) => { const set = m.heard.get(name) ?? new Set(); m.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
  capabilities: async () => ({ "host.pty": { available: true } }), actions: { list: async () => [{ appId: "dev.mini.terminal", id: "terminal.task.run.v1" }] },
  call: (action: string) => new Promise((answer) => { m.asks.push({ action, answer }); }),
  kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] },
} }));

const CART = Array.from({ length: 20 }, (_, i) => (i === 10 ? "  const n: number = name;" : i === 16 ? "  return totl;" : `// ${i + 1}`)).join("\n");
const FILES: Record<string, string> = { "cart.ts": CART, "price.ts": "export {};\nfoo(\"a b\");\n", "same.ts": "a\nb\n", "package.json": '{ "scripts": { "typecheck": "tsc" } }' };
const slow = { timeout: 5000 };
let root: HTMLDivElement, mtime = 1000;
const HOME = "/home/pat/shop";
const at = (file: string, line: number, column: number, words: string) => ({ path: `${HOME}/${file}`, problems: [{ line, column, words }] });
const run = (id: string, o: Partial<LastRun> = {}): LastRun => ({
  id, command: "npm run typecheck", folder: HOME, endedAt: Date.now(), took: 1000, exit: 2, errors: 3, warnings: 0, left: null, tries: 1, running: false,
  files: [{ path: `${HOME}/cart.ts`, problems: [{ line: 11, column: 9, words: "Type 'string' is not a number" }, { line: 17, column: 10, words: "Cannot find name 'totl'" }] }, at("price.ts", 2, 1, "Cannot find name 'foo'")], ...o,
});
const tell = async (r: LastRun | null) => { await act(async () => { m.subs.get("status")?.({ state: "up" }); m.subs.get("state")?.({ v: 1, run: r }); await new Promise((x) => setTimeout(x, 20)); }); };
const flip = async (on: boolean) => { m.settings = { labsRunErrors: on }; await act(async () => { for (const fn of [...(m.heard.get("settings") ?? [])]) fn(m.settings); }); };
const mount = async () => { root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); };
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); root.querySelector<HTMLElement>(".cm-content")?.blur(); });
const front = (name: string) => vi.waitFor(() => expect(root.querySelector(`.tabs [data-on="true"][title="${name}"]`)).not.toBeNull(), slow);
const open = async (name: string) => {
  const row = () => root.querySelector<HTMLElement>(`.trow[title="${name}"]`);
  await vi.waitFor(() => expect(row()).not.toBeNull(), slow);
  await act(async () => { row()?.click(); });
  await front(name); await settle();
};
const editor = () => { const el = root.querySelector<HTMLElement>(".cm-editor"), v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return v; };
const marks = () => [...root.querySelectorAll(".cm-lastrun-mark")].map((e) => e.textContent);
const item = () => root.querySelector<HTMLElement>(".ed-lastrun");
const said = () => root.querySelector(".ed-problem p")?.textContent;
const caret = () => { const v = editor(); return v.state.doc.lineAt(v.state.selection.main.head).number; };
const press = async (el: Element | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { (el as HTMLElement).click(); }); await settle(); };
const key = async (k: string, more: KeyboardEventInit = {}) => { await act(async () => { editor().contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await settle(); };
const rows = () => [...document.querySelectorAll('[role="menuitem"]')];
const row = (words: string) => rows().find((e) => e.textContent?.includes(words));

beforeEach(() => {
  m.heard.clear(); m.subs.clear(); m.consumed = []; m.closed = 0; mtime = 1000;
  for (const f of [m.call, m.send, m.toast, m.write]) f.mockClear();
  vi.spyOn(EditorView.prototype, "focus").mockImplementation(() => {});
  m.settings = { labsRunErrors: true };
  m.list.mockResolvedValue(Object.keys(FILES).map((name) => ({ name, kind: "file" })));
  m.stat.mockImplementation(async (p: string) => {
    if (p === WORKSPACE || p === HOME) return { exists: true, kind: "dir", name: "shop", size: 1, mtime: 1 };
    if (p.startsWith("/")) throw new Error("outside");
    return { exists: true, kind: "file", size: 1, mtime };
  });
  m.read.mockImplementation(async (p: string) => FILES[p.replace(`${WORKSPACE}/`, "")]);
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.replaceChildren(); vi.restoreAllMocks(); });

it("off: Terminal is not asked; switched on it is, and switched off everything goes", async () => {
  m.settings = {};
  await mount(); await open("cart.ts");
  expect(m.consumed).toEqual([]);
  await flip(true);
  expect(m.consumed).toEqual([{ id: "coding.lastrun", range: "^1.0.0" }]);
  await tell(run("a"));
  expect(marks()).toEqual(["n", "totl"]);
  await flip(false); await settle();
  expect(marks()).toEqual([]); expect(item()).toBeNull(); expect(m.closed).toBe(1);
}, 20_000);

it("marks the lines, and a press or F8 goes from one to the next, on into the next file and round", async () => {
  await mount(); await open("cart.ts"); await tell(run("a"));
  expect(marks()).toEqual(["n", "totl"]);
  expect(root.querySelectorAll(".cm-lineNumbers .cm-lastrun-error")).toHaveLength(2);
  expect(item()?.textContent).toBe("Last run: 3 errors");
  expect(m.toast).not.toHaveBeenCalled();
  await press(item()?.querySelector("button"));
  expect(caret()).toBe(11); expect(said()).toBe("Type 'string' is not a number");
  await key("F8");
  expect(caret()).toBe(17); expect(said()).toBe("Cannot find name 'totl'");
  await key("F8"); await front("price.ts"); await settle();
  expect(marks()).toEqual(["foo"]); expect(caret()).toBe(2); expect(said()).toBe("Cannot find name 'foo'");
  await key("F8"); await front("cart.ts"); await settle();
  expect(caret()).toBe(11);
  await key("F8", { shiftKey: true }); await front("price.ts");
  await tell(run("q", { errors: 1, files: [at("price.ts", 2, 5, "Not that text")] }));
  expect(marks()).toEqual(['"a b"']); // all of a text in quotes
}, 20_000);

it("F8 works with no file open and outside the text, once per press", async () => {
  await mount(); await vi.waitFor(() => expect(root.querySelector(".trow")).not.toBeNull(), slow);
  await tell(run("a"));
  const f8 = async (on: Element) => { await act(async () => { on.dispatchEvent(new KeyboardEvent("keydown", { key: "F8", bubbles: true, cancelable: true })); }); await settle(); };
  await f8(document.body); await front("cart.ts"); await settle();
  expect(caret()).toBe(11); expect(marks()).toHaveLength(2);
  await key("F8");
  expect(caret()).toBe(17); // not two further
}, 20_000);

it("a mark moves with its line, goes when the line itself is edited, and the list says so", async () => {
  await mount(); await open("cart.ts"); await tell(run("a"));
  const v = editor();
  await act(async () => { v.dispatch({ changes: { from: 0, insert: "// new\n" } }); });
  expect(marks()).toEqual(["n", "totl"]);
  await act(async () => { v.dispatch({ changes: { from: v.state.doc.line(12).from, insert: "\n" } }); }); // Enter in front of it
  expect(marks()).toEqual(["n", "totl"]);
  await act(async () => { v.dispatch({ changes: { from: v.state.doc.line(13).to, insert: " // ok" } }); });
  expect(marks()).toEqual(["totl"]);
  expect(item()?.textContent).toBe("Last run: 3 errors"); // what the run said is still what it said
  await press(root.querySelector(".ed-lastrun-more"));
  expect(row("Type 'string'")?.textContent).toContain("Changed since the run");
  expect(row("totl")?.textContent).toContain("Line 17");
}, 20_000);

it("run again: says so, then what is left, then that it passed, and only for a moment", async () => {
  await mount(); await open("cart.ts"); await tell(run("a"));
  await tell(run("a", { running: true }));
  expect(item()?.textContent).toBe("Running again"); expect(marks()).toHaveLength(2);
  await tell(run("b", { errors: 1, left: { now: 1, of: 3 }, files: [at("cart.ts", 17, 10, "Cannot find name 'totl'")] }));
  expect(item()?.textContent).toBe("1 of 3 errors left"); expect(marks()).toEqual(["totl"]);
  await tell(run("c", { exit: 0, errors: 0, files: [] }));
  expect(item()?.textContent).toBe("Last run passed"); expect(marks()).toEqual([]);
  await act(async () => { await new Promise((r) => setTimeout(r, PASSED_MS + 100)); });
  expect(item()).toBeNull();
}, 20_000);

it("does not mark lines it cannot be sure of: a file written since, or a line edited and not saved before the run", async () => {
  await mount(); await open("price.ts");
  const v = editor();
  await act(async () => { v.dispatch({ changes: [{ from: 0, insert: "// first\n" }] }); });
  await tell(run("a"));
  expect(marks()).toEqual(["foo"]); // the run read the file on disk: the line is one further down here
  mtime = Date.now() + 5000;
  await open("cart.ts");
  expect(marks()).toEqual([]);
  await press(root.querySelector(".ed-lastrun-more"));
  expect(row("Type 'string'")?.textContent).toContain("Changed since the run");
}, 20_000);

it("the list: run it again hands Terminal only the run's id, and Ask the Agent takes the errors and the code, both on a press", async () => {
  await mount(); await open("cart.ts"); await tell(run("a"));
  await press(root.querySelector(".ed-lastrun-more"));
  expect(document.querySelector(".mini-menu")?.textContent).toContain("npm run typecheck");
  expect(m.call).not.toHaveBeenCalled();
  m.call.mockResolvedValueOnce({ ok: false, say: "A program is still running in this terminal. Nothing was run" });
  await press(row("Run again"));
  expect(m.call).toHaveBeenCalledWith("again", { id: "a" });
  expect(m.toast).toHaveBeenCalledWith("A program is still running in this terminal. Nothing was run");
  await press(root.querySelector(".ed-lastrun-more")); await press(row("Ask the Agent"));
  await vi.waitFor(() => expect(m.send).toHaveBeenCalled());
  const sent = m.send.mock.lastCall?.[0] as { intent: string; data: { prompt: string; attachments: { title: string }[] } };
  expect(sent.intent).toBe("ask.agent");
  expect(sent.data.attachments.map((a) => a.title)).toEqual(["npm run typecheck", "cart.ts:6–20", "price.ts:1–3"]);
}, 20_000);

it("a run in another folder says nothing here, and a watch mode offers no second start", async () => {
  await mount(); await open("same.ts");
  await tell(run("x", { folder: "/srv/other", files: [{ path: "/srv/other/a.ts", problems: [{ line: 1, words: "no" }] }] }));
  expect(item()).toBeNull();
  await tell(run("w", { watching: true }));
  await press(root.querySelector(".ed-lastrun-more"));
  expect(row("Run again")).toBeUndefined();
  expect(document.querySelector(".mini-menu")?.textContent).toContain("It checks again by itself when a file is saved.");
}, 20_000);

it("a server that runs: its errors are marked as its own, nothing offers to run it again, and Dismiss clears them here and in Terminal", async () => {
  await mount(); await open("cart.ts");
  const printed = (id: string, o: Partial<LastRun> = {}) => run(id, { command: "npm run dev", watching: true, server: true, errors: 1, exit: 1, files: [at("cart.ts", 17, 10, "TypeError: no total")], ...o });
  await tell(printed("s1"));
  expect(marks()).toEqual(["totl"]); expect(item()?.textContent).toBe("Server: 1 error");
  await press(item()?.querySelector("button"));
  expect(caret()).toBe(17); expect(document.querySelector(".ed-problem .ed-lastrun-from")?.textContent).toBe("From the server that is running");
  await press(root.querySelector(".ed-lastrun-more"));
  const list = document.querySelector(".mini-menu")?.textContent ?? "";
  expect(list).toContain("These go when the server starts again or builds."); expect(list).not.toContain("last run");
  expect(row("Run again")).toBeUndefined();
  m.call.mockResolvedValueOnce({ ok: true });
  await press(row("Dismiss"));
  expect(m.call).toHaveBeenCalledWith("dismiss", { id: "s1" });
  expect(marks()).toEqual([]); expect(item()).toBeNull();
  await tell(printed("s2")); // it started again and fails in the same way
  expect(marks()).toEqual(["totl"]);
  await tell(null); // ... and the save that fixed it
  expect(marks()).toEqual([]); expect(item()).toBeNull();
}, 20_000);

it("a server started before the file was saved ran another text: the list says so, and no line is marked", async () => {
  mtime = Date.now();
  await mount(); await open("cart.ts");
  await tell(run("s", { watching: true, server: true, endedAt: Date.now() + 9000, took: 60_000, files: [at("cart.ts", 17, 10, "TypeError: no total")] }));
  expect(marks()).toEqual([]);
  await press(root.querySelector(".ed-lastrun-more"));
  expect(row("no total")?.textContent).toContain("Changed since the run");
}, 20_000);

it("beside Run and fix: one set of errors, the ones of the run that finished last, and one place for it in the status bar", async () => {
  m.settings = { labsRunErrors: true, labsRun: true }; m.asks.length = 0;
  await mount(); await open("cart.ts"); await tell(run("mine", { command: "npx eslint ." }));
  expect(marks()).toEqual(["n", "totl"]);
  const bar = () => [...root.querySelectorAll(".ed-lastrun, .status .ed-run")].map((e) => e.textContent), theirs = () => root.querySelectorAll(".cm-lineNumbers .cm-run-line").length;
  expect(bar()).toEqual(["Last run: 3 errors"]);
  await press(root.querySelector(".ed-lastrun-more"));
  await press(row("Run something else…"));
  await vi.waitFor(() => expect(root.querySelector(".run-res")).not.toBeNull(), slow);
  await press([...root.querySelectorAll(".run-res")].find((r) => r.querySelector(".n")?.textContent === "typecheck"));
  const answer = async (what: string, v: unknown) => { await vi.waitFor(() => expect(m.asks.some((a) => a.action === what)).toBe(true), slow); await act(async () => { m.asks.filter((a) => a.action === what).at(-1)?.answer(v); }); await settle(); };
  await answer("terminal.task.run.v1", { started: true, sessionId: "p", mark: "0:1", cwd: HOME, shellIntegration: true, reused: false });
  expect(item()).toBeNull(); // the bar follows the one that runs, and what is known to be wrong stays marked meanwhile
  expect(marks()).toEqual(["n", "totl"]);
  await answer("terminal.task.follow.v1", { state: "finished", exitCode: 2, output: "cart.ts(11,9): error TS1: no", truncated: false });
  await tell(run("same", { files: [at("cart.ts", 11, 9, "no (TS1)")] })); // Terminal tells of that very run too
  expect(item()).toBeNull(); expect(marks()).toEqual([]);
  expect(theirs()).toBe(1); expect(bar()).toEqual(["Failed: 1 error"]);
  // The same command by hand in Terminal: newer, so its errors take the place of the older ones, and F8 walks those.
  await tell(run("again", { took: 1, endedAt: Date.now() + 5 }));
  expect(bar()).toEqual(["Last run: 3 errors"]); expect(marks()).toEqual(["n", "totl"]); expect(theirs()).toBe(0);
  expect(root.querySelector(".run-panel")).toBeNull();
  await act(async () => { editor().dispatch({ selection: { anchor: 0 } }); });
  await key("F8"); expect(said()).toBe("Type 'string' is not a number");
  // F9 still runs the last command picked here.
  const before = m.asks.length;
  await key("F9");
  expect(m.asks.slice(before).map((a) => a.action)).toEqual(["terminal.task.run.v1"]);
  expect(bar()[0]).toContain("typecheck");
}, 20_000);
