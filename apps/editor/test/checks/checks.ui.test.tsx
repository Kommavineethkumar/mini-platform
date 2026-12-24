// @vitest-environment happy-dom
// "Check as I write" (Labs, `labsCheck`) through the app: off, the one question, problems in the text and in the bar, Fix this and
// Fix all as one Undo step, one walk with F8 across files, a run's error that is not said twice, and the switch taken back.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { App } from "../../src/App";
import { WORKSPACE } from "../../src/paths";

type Call = { input: Record<string, unknown>; answer(v: unknown): void };
const mocks = vi.hoisted(() => ({
  stat: vi.fn(), read: vi.fn(), list: vi.fn(), write: vi.fn(), toast: vi.fn(), settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(),
  kv: new Map<string, unknown>(), runs: [] as Call[], finds: 0, mtime: 1_000, link: new Map<string, (v: unknown) => void>(), asked: [] as unknown[],
}));
vi.mock("../../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, context: { workspace: "ws-c" }, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: mocks.toast, toastError: mocks.toast, openView: () => {} },
  intents: { send: async (i: unknown) => { mocks.asked.push(i); return { ok: true, status: "opened" }; } }, onActive: (fn: (a: boolean) => void) => { fn(true); return () => {}; },
  link: { consume: () => ({ on: (name: string, fn: (v: unknown) => void) => { mocks.link.set(name, fn); return () => { mocks.link.delete(name); }; }, close: () => {}, call: async () => ({ ok: true }) }) },
  get settings() { return mocks.settings; },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
  kv: { get: async (k: string) => mocks.kv.get(k), set: async (k: string, v: unknown) => { mocks.kv.set(k, structuredClone(v)); }, delete: async () => {}, list: async () => [] },
  capabilities: async () => ({}), actions: { list: async () => [] }, call: async () => ({}), git: { worktrees: async () => { throw Object.assign(new Error("no"), { code: "not_found", detail: { reason: "not_a_repository" } }); } },
  cap: (cap: string, op: string, input: Record<string, unknown>) => {
    if (cap !== "host.process") return Promise.resolve({});
    if (op === "find") { mocks.finds++; return Promise.resolve({ folder: "/w", found: (input.commands as string[]).map((command) => ({ command, project: `node_modules/.bin/${command}`, projectOutside: false, computer: null })) }); }
    return new Promise((answer) => { mocks.runs.push({ input, answer }); });
  },
} }));

// The first one also loads the whole Editor.
vi.setConfig({ testTimeout: 20_000 });
let FILES: Record<string, string> = {}, root: HTMLDivElement;
const slow = { timeout: 8000 }, KEPT = "editor.format.v1:ws-c";
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const settle = (ms = 40) => act(async () => { await new Promise((r) => { setTimeout(r, ms); }); });
const mount = async (more: Record<string, unknown> = {}) => { mocks.settings = { labsCheck: true, ...more }; root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); };
const open = async (path: string) => {
  await vi.waitFor(() => expect($(`.trow[title="${path}"]`)).not.toBeNull(), slow);
  await act(async () => { $(`.trow[title="${path}"]`)?.click(); });
  await vi.waitFor(() => expect($('.tabs [data-on="true"]')?.title).toBe(path), slow);
  await settle();
};
const editor = () => { const el = $(".cm-editor"), v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return v; };
const text = () => editor().state.doc.toString();
const key = async (k: string, more: KeyboardEventInit = {}) => { await act(async () => { ($(".cm-content") ?? root).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await settle(); };
const bar = () => $(".status .ed-problems")?.textContent ?? "";
const press = async (words: string) => { const b = [...document.querySelectorAll<HTMLElement>("button")].find((x) => (x.querySelector(".t") ?? x).textContent?.startsWith(words)); expect(b, words).toBeTruthy(); await act(async () => { b?.click(); }); await settle(); };
/** The next run of this program, answered. */
const answer = async (command: string, more: Record<string, unknown>) => {
  await vi.waitFor(() => expect(mocks.runs.some((r) => r.input.command === command)).toBe(true), slow);
  const i = mocks.runs.findIndex((r) => r.input.command === command), [run] = mocks.runs.splice(i, 1);
  await act(async () => { run?.answer({ code: 0, stdout: "", stderr: "", timedOut: false, truncated: {}, ...more }); });
  await settle(60);
  return run?.input;
};
const yes = (...tools: string[]) => mocks.kv.set(KEPT, tools.map((tool) => ({ folder: "/w", tool, whose: "project", program: `node_modules/.bin/${tool}`, at: 1, check: true })));
const tsc = (...lines: string[]) => ({ code: lines.length ? 2 : 0, stdout: lines.join("\n") });
interface Msg { rule: string; line: number; from: number; to: number; words: string; fix?: { range: [number, number]; text: string } }
const eslint = (...msgs: Msg[]) => ({ code: msgs.length ? 1 : 0, stdout: JSON.stringify([{ messages: msgs.map((m) => ({ ruleId: m.rule, severity: 2, message: m.words, line: m.line, column: m.from, endLine: m.line, endColumn: m.to, ...(m.fix ? { fix: m.fix } : {}) })) }]) });
const VARS = "var a = 1;\nvar b = 2;\nuse(a, q);\n";
const NO_VAR = [1, 2].map((line): Msg => ({ rule: "no-var", line, from: 1, to: 4, words: "Unexpected var, use let or const instead.", fix: { range: [(line - 1) * 11, (line - 1) * 11 + 3], text: "let" } }));

beforeEach(() => {
  mocks.heard.clear(); mocks.kv.clear(); mocks.link.clear(); mocks.runs.length = 0; mocks.asked.length = 0; mocks.finds = 0; mocks.toast.mockClear();
  vi.spyOn(EditorView.prototype, "focus").mockImplementation(() => {});
  FILES = { "tsconfig.json": "{}", "eslint.config.js": "", "a.ts": VARS, "b.ts": "b()\n", "notes.txt": "hello\n", "bad.json": '{"a":1,}\n' };
  const path = (p: string) => p.replace(WORKSPACE, "").replace(/^\//, "").replace(/^\/?w\//, "");
  mocks.list.mockImplementation(async (p: string) => (path(p) ? [] : Object.keys(FILES).map((name) => ({ name, kind: "file" }))));
  mocks.stat.mockImplementation(async (p: string) => (p === WORKSPACE || p === "/w" ? { kind: "dir", name: "w", exists: true } : { kind: "file", name: p.split("/").pop(), size: 1, mtime: mocks.mtime, exists: path(p) in FILES }));
  mocks.read.mockImplementation(async (p: string) => { const t = FILES[path(p)]; if (t === undefined) throw Object.assign(new Error("gone"), { code: "not_found" }); return t; });
  mocks.write.mockImplementation(async (p: string, t: string) => { FILES[path(p)] = t; mocks.mtime = Date.now(); });
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; vi.restoreAllMocks(); });

it("off: nothing shows, nothing is looked for and nothing runs", async () => {
  await mount({ labsCheck: false }); await open("a.ts"); await settle(200);
  expect($(".ed-problems")).toBeNull();
  expect([mocks.finds, mocks.runs.length]).toEqual([0, 0]);
});
it("asks once for all of them, with the commands and the formatter's, and a yes starts them", async () => {
  FILES["package.json"] = '{ "devDependencies": { "prettier": "3" } }';
  await mount({ labsFormat: true }); await open("a.ts");
  await vi.waitFor(() => expect(bar()).toBe("Check for problems…"), slow);
  await vi.waitFor(() => expect($(".ed-format")).not.toBeNull(), slow);
  await settle(1500);
  expect(mocks.runs).toHaveLength(0);
  await press("Check for problems…");
  await vi.waitFor(() => expect($('[role="dialog"]')?.textContent).toContain("node_modules/.bin/eslint --format json --stdin --stdin-filename a.ts"), slow);
  const said = $('[role="dialog"]')?.textContent ?? "";
  expect(said).toContain("node_modules/.bin/tsc -p tsconfig.json --noEmit --pretty false");
  expect(said).toContain("node_modules/.bin/prettier --stdin-filepath a.ts");
  expect(said).toContain("Say yes only if you trust the people who made it.");
  await press("Not now");
  expect(mocks.kv.get(KEPT)).toBeUndefined(); expect(bar()).toBe("Check for problems…");
  await press("Check for problems…"); await press("Allow and check");
  await answer("eslint", eslint()); await answer("tsc", tsc());
  await vi.waitFor(() => expect(bar()).toBe("No problems"), slow);
  expect((mocks.kv.get(KEPT) as { tool: string; check?: boolean }[]).map((a) => [a.tool, a.check]).sort()).toEqual([["eslint", true], ["prettier", undefined], ["tsc", true]]);
});
it("marks what is typed, says who found it, and Fix all of these is one Undo step", async () => {
  yes("eslint", "tsc"); await mount(); await open("a.ts");
  expect((await answer("eslint", eslint(...NO_VAR)))?.stdin).toBe(VARS);
  await answer("tsc", tsc("a.ts(3,8): error TS2304: Cannot find name 'q'."));
  await vi.waitFor(() => expect(bar()).toBe("3 problems"), slow);
  await key("F8");
  await vi.waitFor(() => expect($(".ed-problem")?.textContent).toContain("ESLint: no-var"), slow);
  const all = [...document.querySelectorAll<HTMLElement>(".ed-problem button")].map((b) => b.textContent);
  expect(all[1]).toBe("Fix all 2 of these in this file");
  await act(async () => { document.querySelectorAll<HTMLElement>(".ed-problem button")[1]?.click(); }); await settle();
  expect(text()).toBe("let a = 1;\nlet b = 2;\nuse(a, q);\n");
  expect(bar()).toBe("3 problems"); // until ESLint has looked again its marks stay where they are
  await answer("eslint", eslint());
  await vi.waitFor(() => expect(bar()).toBe("1 problem"), slow);
  await act(async () => { undo(editor()); });
  expect(text()).toBe(VARS);
});
it("one from the last save goes when its line is written anew, and its neighbour stays", async () => {
  yes("tsc"); FILES = { "tsconfig.json": "{}", "a.ts": VARS }; await mount(); await open("a.ts");
  await answer("tsc", tsc("a.ts(1,5): error TS2322: Wrong kind.", "a.ts(3,8): error TS2304: Cannot find name 'q'."));
  await vi.waitFor(() => expect(bar()).toBe("2 problems"), slow);
  await act(async () => { editor().dispatch({ changes: { from: 4, to: 5, insert: "sum" } }); }); await settle();
  expect(bar()).toBe("1 problem");
  await key("s", { ctrlKey: true });
  await answer("tsc", tsc());
  await vi.waitFor(() => expect(bar()).toBe("No problems"), slow);
});
it("F8 walks on into the next file, and the list names every file", async () => {
  yes("tsc"); FILES = { "tsconfig.json": "{}", "a.ts": VARS, "b.ts": "b()\n" }; await mount(); await open("a.ts");
  await answer("tsc", tsc("a.ts(3,8): error TS2304: Cannot find name 'q'.", "b.ts(1,1): error TS2304: Cannot find name 'b'."));
  await vi.waitFor(() => expect(bar()).toBe("2 problems"), slow);
  await key("F8"); expect($(".ed-problem")?.textContent).toContain("'q'");
  await key("F8");
  await vi.waitFor(() => expect($('.tabs [data-on="true"]')?.title).toBe("b.ts"), slow);
  await vi.waitFor(() => expect($(".ed-problem")?.textContent).toContain("'b'"), slow);
  await act(async () => { $(".ed-problems-more")?.click(); }); await settle();
  await vi.waitFor(() => expect([...document.querySelectorAll(".ed-lastrun-file")].map((e) => e.textContent)).toEqual(["b.ts", "a.ts"]), slow);
  expect($(".mini-pop, .popover, [role=menu]")?.textContent).toContain("Line 3, found by TypeScript");
});
it("what the last run in Terminal said too is there once; what only it said is counted along", async () => {
  yes("eslint"); FILES = { "eslint.config.js": "", "a.ts": VARS };
  await mount({ labsRunErrors: true }); await open("a.ts");
  await answer("eslint", eslint({ rule: "no-undef", line: 3, from: 8, to: 9, words: "'q' is not defined." }));
  await act(async () => { mocks.link.get("state")?.({ v: 1, run: { id: "r1", command: "npm test", folder: "/w", exit: 1, endedAt: Date.now() + 10, took: 5, errors: 2, warnings: 0, files: [{ path: "/w/a.ts", problems: [{ line: 3, column: 8, words: "Cannot find name 'q'. (TS2304)" }, { line: 1, column: 5, words: "expected 1 to be 2" }] }] } }); });
  await vi.waitFor(() => expect(bar()).toBe("2 problems"), slow);
  expect($(".ed-lastrun")).toBeNull();
  expect(document.querySelectorAll(".cm-lastrun-mark")).toHaveLength(1);
});
it("this file's own look goes on beside it: one count, and its sure repair", async () => {
  yes("eslint"); await mount({ labsProblems: true }); await open("bad.json");
  await vi.waitFor(() => expect(bar()).toBe("1 problem"), slow);
  await key("F8");
  expect($(".ed-problem button")?.textContent).toContain("Remove the comma");
  expect($(".ed-problems-count")).toBeNull();
});
it("one that breaks says so in the bar, and each can be switched off for the project", async () => {
  yes("eslint", "tsc"); await mount(); await open("a.ts");
  await answer("eslint", { code: 2, stderr: "Error: Cannot find module 'plugin'\n" }); await answer("tsc", tsc());
  await vi.waitFor(() => expect(bar()).toBe("ESLint: not checked"), slow);
  await act(async () => { $(".ed-problems-next")?.click(); }); await settle();
  await vi.waitFor(() => expect($("[role=menu]")?.textContent).toContain("Cannot find module 'plugin'"), slow);
  await press("ESLint, from eslint.config.js");
  await vi.waitFor(() => expect(bar()).toBe("No problems"), slow);
  expect((mocks.kv.get(KEPT) as { tool: string; check?: boolean }[]).find((a) => a.tool === "eslint")?.check).toBe(false);
});
it("switched off in the middle: the marks and the count go, and a late answer goes nowhere", async () => {
  yes("eslint"); await mount(); await open("a.ts");
  await answer("eslint", eslint(...NO_VAR));
  await vi.waitFor(() => expect(document.querySelectorAll(".cm-problem").length).toBe(2), slow);
  mocks.settings = {}; await act(async () => { for (const fn of [...(mocks.heard.get("settings") ?? [])]) fn({}); }); await settle();
  expect(document.querySelectorAll(".cm-problem")).toHaveLength(0);
  expect($(".ed-problems")).toBeNull();
});
