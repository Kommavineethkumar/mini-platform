// @vitest-environment happy-dom
// Tidy a file the way your project does (Labs, `labsFormat`) through the app: off, the question before the first run, one Undo
// step with the caret kept, Save that formats and Save that does not wait, a missing tool, a mistake, and what happens in the
// middle of a run.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { WORKSPACE } from "../src/paths";

type Call = { op: string; input: Record<string, unknown>; answer(v: unknown): void; refuse(e: unknown): void };
const mocks = vi.hoisted(() => ({
  stat: vi.fn(), read: vi.fn(), list: vi.fn(), write: vi.fn(), toast: vi.fn(), settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(),
  context: { workspace: "ws-f" }, kv: new Map<string, unknown>(), runs: [] as Call[], finds: 0,
  copy: { project: "node_modules/.bin/prettier" as string | null, projectOutside: false, computer: null as string | null }, folder: "/w", refused: null as unknown,
  committed: null as string | null,
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, context: mocks.context, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: mocks.toast, toastError: mocks.toast, openView: () => {} },
  intents: { send: async () => ({ ok: true, status: "opened" }) },
  get settings() { return mocks.settings; },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
  kv: { get: async (k: string) => mocks.kv.get(k), set: async (k: string, v: unknown) => { mocks.kv.set(k, structuredClone(v)); }, delete: async () => {}, list: async () => [] },
  capabilities: async () => ({}), actions: { list: async () => [] }, call: async () => ({}),
  git: { worktrees: async () => { if (mocks.committed === null) throw Object.assign(new Error("no"), { code: "not_found", detail: { reason: "not_a_repository" } }); return { repo: "/w", worktrees: [] }; }, show: async () => ({ kind: "text", text: mocks.committed }) },
  cap: (cap: string, op: string, input: Record<string, unknown>) => {
    if (cap !== "host.process") return Promise.resolve({});
    if (mocks.refused) return Promise.reject(mocks.refused);
    if (op === "find") { mocks.finds++; return Promise.resolve({ found: (input.commands as string[]).map((command) => ({ command, ...mocks.copy })), folder: mocks.folder }); }
    return new Promise((answer, refuse) => { mocks.runs.push({ op, input, answer, refuse }); });
  },
} }));

let FILES: Record<string, string> = {};
const slow = { timeout: 5000 }, KEPT = "editor.format.v1:ws-f";
let root: HTMLDivElement;
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const fire = (name: string, v: unknown) => act(async () => { for (const fn of [...(mocks.heard.get(name) ?? [])]) fn(v); });
const settle = () => act(async () => { await new Promise((r) => { setTimeout(r, 40); }); });
const mount = async (settings: Record<string, unknown> = { labsFormat: true }) => { mocks.settings = settings; root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); };
const open = async (path: string) => {
  await vi.waitFor(() => expect($(`.trow[title="${path}"]`)).not.toBeNull(), slow);
  await act(async () => { $(`.trow[title="${path}"]`)?.click(); });
  await vi.waitFor(() => expect($('.tabs [data-on="true"]')?.title).toBe(path), slow);
  await settle();
};
const editor = () => { const el = $(".cm-editor"), v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return v; };
const text = () => editor().state.doc.toString();
const type = (insert: string, at = 0) => act(async () => { editor().dispatch({ changes: { from: at, insert } }); });
const key = async (k: string, more: KeyboardEventInit = {}) => { await act(async () => { ($(".cm-content") ?? root).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await settle(); };
const formatKey = () => key("F", { code: "KeyF", altKey: true, shiftKey: true });
const save = () => key("s", { ctrlKey: true });
const item = () => $(".status .ed-format"), notice = () => $(".mini-banner, [role='alert'], .error-note, .mini-error")?.textContent ?? root.textContent ?? "";
const press = async (words: string) => { const b = [...document.querySelectorAll<HTMLElement>("button")].find((x) => (x.querySelector(".t") ?? x).textContent?.startsWith(words)); expect(b, words).toBeTruthy(); await act(async () => { b?.click(); }); await settle(); };
const ran = async (more: Record<string, unknown> = {}) => { await vi.waitFor(() => expect(mocks.runs.length).toBeGreaterThan(0), slow); await act(async () => { mocks.runs.at(-1)?.answer({ code: 0, stdout: "", stderr: "", timedOut: false, truncated: {}, ...more }); }); await settle(); };
const allowed = (more = {}) => mocks.kv.set(KEPT, [{ folder: "/w", tool: "prettier", whose: "project", program: "node_modules/.bin/prettier", at: 1, ...more }]);
const toasts = () => mocks.toast.mock.calls.map((c) => c[0]);

const UGLY = "const a=1\nkeep();\nfoo( a,b )\n", NEAT = "const a = 1;\nkeep();\nfoo(a, b);\n";
beforeEach(() => {
  mocks.heard.clear(); mocks.kv.clear(); mocks.runs.length = 0; mocks.finds = 0; mocks.toast.mockClear(); mocks.refused = null; mocks.committed = null; mocks.folder = "/w"; mocks.context.workspace = "ws-f";
  mocks.copy = { project: "node_modules/.bin/prettier", projectOutside: false, computer: null };
  vi.spyOn(EditorView.prototype, "focus").mockImplementation(() => {});
  FILES = { "package.json": '{ "devDependencies": { "prettier": "^3" } }', "pnpm-lock.yaml": "", "a.ts": UGLY, "b.ts": "b()\n", "notes.txt": "hello\n", "data.json": '{"a":1}\n' };
  const path = (p: string) => p.replace(WORKSPACE, "").replace(/^\//, "");
  mocks.list.mockImplementation(async (p: string) => (path(p) ? [] : Object.keys(FILES).map((name) => ({ name, kind: "file" }))));
  mocks.stat.mockImplementation(async (p: string) => ({ kind: "file", size: 1, mtime: 1, exists: path(p) in FILES }));
  mocks.read.mockImplementation(async (p: string) => { const t = FILES[path(p)]; if (t === undefined) throw Object.assign(new Error("gone"), { code: "not_found" }); return t; });
  mocks.write.mockImplementation(async (p: string, t: string) => { FILES[path(p)] = t; });
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; vi.restoreAllMocks(); });

it("off: nothing shows, nothing is asked, and the key does what it did", async () => {
  await mount({}); await open("a.ts");
  expect(item()).toBeNull();
  await formatKey();
  expect(toasts()).toContain("Format document works on JSON files only.");
  await save();
  expect(FILES["a.ts"]).toBe(UGLY);
  expect([mocks.finds, mocks.runs.length]).toEqual([0, 0]);
});

it("looking at a project runs nothing; the first time it asks with the exact command, and no is no", async () => {
  await mount(); await open("a.ts");
  expect(item()?.textContent).toBe("Prettier");
  expect(item()?.title).toContain("from package.json");
  expect(mocks.runs).toHaveLength(0);
  await formatKey();
  expect($('[role="dialog"]')?.textContent).toContain("Let Prettier format files in this project?");
  expect($('[role="dialog"] code')?.textContent).toBe("node_modules/.bin/prettier --stdin-filepath a.ts");
  await press("Not now");
  expect([mocks.runs.length, mocks.kv.has(KEPT), text()]).toEqual([0, false, UGLY]);
  await formatKey();
  await press("Allow and format");
  expect(mocks.runs[0]?.input).toEqual({ command: "prettier", args: ["--stdin-filepath", "a.ts"], cwd: WORKSPACE, from: "project", stdin: UGLY, timeoutMs: 30_000 });
  await ran({ stdout: NEAT });
  expect(text()).toBe(NEAT);
  expect(toasts()).toContain("Formatted a.ts with Prettier");
  await formatKey(); // not asked again
  expect($('[role="dialog"]')).toBeNull();
  await ran({ stdout: NEAT });
  expect(toasts()).toContain("a.ts is already formatted");
});

it("formats the text as it is typed, not as it is saved, in one Undo step with the caret kept", async () => {
  allowed(); await mount(); await open("a.ts");
  await type("// mine\n");
  await act(async () => { editor().dispatch({ selection: { anchor: text().indexOf(",b") } }); });
  await formatKey();
  expect(mocks.runs[0]?.input.stdin).toBe(`// mine\n${UGLY}`);
  expect(item()?.textContent).toContain("Formatting…");
  await ran({ stdout: `// mine\n${NEAT}` });
  expect(text()).toBe(`// mine\n${NEAT}`);
  expect(text().slice(editor().state.selection.main.head)).toBe(", b);\n");
  expect(FILES["a.ts"]).toBe(UGLY); // nothing is written until it is saved
  await act(async () => { undo(editor()); });
  expect(text()).toBe(`// mine\n${UGLY}`);
  await act(async () => { undo(editor()); });
  expect(text()).toBe(UGLY);
});

it("Format when I save: formats, then writes; and a tick is kept for this project alone", async () => {
  await mount(); await open("a.ts");
  await act(async () => { item()?.click(); }); await settle();
  await press("Format when I save");
  await press("Allow when I save");
  expect(mocks.runs).toHaveLength(0); // a yes for later runs nothing now
  expect(mocks.kv.get(KEPT)).toMatchObject([{ folder: "/w", tool: "prettier", onSave: true }]);
  await save();
  expect(mocks.write).not.toHaveBeenCalled();
  expect(mocks.runs[0]?.input.timeoutMs).toBe(4_000);
  await ran({ stdout: NEAT });
  await vi.waitFor(() => expect(FILES["a.ts"]).toBe(NEAT), slow);
  expect(toasts()).toContain("Saved a.ts");
  // The workspace now shows another folder: the yes does not come along.
  mocks.folder = "/other"; mocks.runs.length = 0;
  await type("x");
  await save();
  await vi.waitFor(() => expect(FILES["a.ts"]).toBe(`x${NEAT}`), slow);
  expect(mocks.runs).toHaveLength(0);
});

it("a slow formatter or a mistake in the file never stops a Save, and the bar says why", async () => {
  allowed({ onSave: true }); await mount(); await open("a.ts");
  await type("y"); await save();
  await ran({ code: null, timedOut: true });
  await vi.waitFor(() => expect(FILES["a.ts"]).toBe(`y${UGLY}`), slow);
  expect(toasts()).toContain("Saved a.ts as written. Prettier took too long.");
  expect(item()?.textContent).toBe("Prettier: not formatted");
  await type("z"); await save();
  await ran({ code: 2, stderr: "[error] a.ts: SyntaxError: Expression expected. (3:5)\n" });
  await vi.waitFor(() => expect(FILES["a.ts"]).toBe(`zy${UGLY}`), slow);
  expect(toasts()).toContain("Saved a.ts as written. Prettier can't read a.ts: line 3, expression expected.");
  await act(async () => { item()?.click(); }); await settle();
  await press("Go to line 3");
  expect(editor().state.doc.lineAt(editor().state.selection.main.head).number).toBe(3);
  // Good again: the bar goes back to its name.
  await type("w"); await save(); await ran({ stdout: NEAT });
  await vi.waitFor(() => expect(FILES["a.ts"]).toBe(NEAT), slow);
  expect(item()?.textContent).toBe("Prettier");
});

it("a mistake found with the key: said with its line, the text untouched", async () => {
  allowed(); await mount(); await open("a.ts");
  await formatKey();
  await ran({ code: 2, stderr: "[error] a.ts: SyntaxError: Expression expected. (3:5)\n" });
  expect(notice()).toContain("Prettier can't read a.ts: line 3, expression expected. Nothing was changed.");
  expect(text()).toBe(UGLY);
});

it("what is typed while it works is never written over, and the file a person went to is not the one that is saved", async () => {
  allowed({ onSave: true }); await mount(); await open("b.ts"); await open("a.ts");
  await formatKey();
  await type("typed ");
  await ran({ stdout: NEAT });
  expect(text()).toBe(`typed ${UGLY}`);
  expect(notice()).toContain("a.ts changed while Prettier was working, so its answer was left out.");
  mocks.runs.length = 0;
  await save();
  await open("b.ts"); // while the Save of a.ts waits
  await ran({ stdout: `typed; ${NEAT}` });
  await vi.waitFor(() => expect(FILES["a.ts"]).toBe(`typed; ${NEAT}`), slow);
  expect([FILES["b.ts"], text()]).toEqual(["b()\n", "b()\n"]);
});

it("switched off, or another workspace, in the middle: the answer is dropped", async () => {
  allowed(); await mount(); await open("a.ts");
  await formatKey();
  await fire("settings", { labsFormat: false });
  await ran({ stdout: NEAT });
  expect([text(), item()]).toEqual([UGLY, null]);
  await fire("settings", { labsFormat: true }); await settle();
  expect(item()?.textContent).toBe("Prettier");
});

it("only the lines changed since the last commit", async () => {
  allowed({ mine: true }); mocks.committed = UGLY; FILES[".git"] = ""; await mount(); await open("a.ts");
  await act(async () => { editor().dispatch({ changes: { from: UGLY.indexOf(",b"), to: UGLY.indexOf(",b") + 2, insert: ",c" } }); });
  await formatKey();
  await ran({ stdout: NEAT.replace("b", "c") });
  expect(text()).toBe("const a=1\nkeep();\nfoo(a, c);\n");
  await act(async () => { item()?.click(); }); await settle();
  expect($('.mi[aria-current="true"] .t')?.textContent).toContain("Only the lines I changed");
  await press("Stop running it in this project");
  expect(mocks.kv.get(KEPT)).toEqual([]);
  await formatKey();
  expect($('[role="dialog"]')?.textContent).toContain("Let Prettier format");
});

it("not installed: one line says how to add it, and JSON still gets Mini's own layout", async () => {
  mocks.copy = { project: null, projectOutside: false, computer: null };
  await mount(); await open("a.ts");
  await formatKey();
  expect(notice()).toContain("Prettier, from package.json, is not installed. To add it, run in a terminal: pnpm install");
  await act(async () => { item()?.click(); }); await settle();
  expect($(".ed-format-cmd")?.textContent).toBe("pnpm install");
  await key("Escape");
  await open("data.json"); await formatKey();
  expect(text()).toBe('{\n  "a": 1\n}\n');
  expect(mocks.runs).toHaveLength(0);
  mocks.refused = Object.assign(new Error("no"), { code: "capability_not_granted" });
  await open("b.ts"); await formatKey();
  expect(notice()).toContain("The Editor is not allowed to run programs");
  await open("notes.txt"); await formatKey();
  expect(item()).toBeNull();
  expect(toasts()).toContain("This project names no formatter for notes.txt");
});

it("the copy that was shown is the one that runs: another one is asked about again", async () => {
  await mount(); await open("a.ts"); await formatKey();
  mocks.copy = { project: null, projectOutside: false, computer: "/usr/bin/prettier" };
  await press("Allow and format");
  expect(mocks.runs).toHaveLength(0);
  expect($('[role="dialog"] code')?.textContent).toBe("/usr/bin/prettier --stdin-filepath a.ts");
  expect($('[role="dialog"]')?.textContent).toContain("may be another version");
  await press("Allow and format");
  expect(mocks.runs[0]?.input.from).toBe("computer");
});
