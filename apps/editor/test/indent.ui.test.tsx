// @vitest-environment happy-dom
// Indentation, the project's .editorconfig and the language, through the app: what the status bar says, what its menus do, what
// a paste and a Save write, and that a file nobody edited is never changed.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { undo } from "@codemirror/commands";
import { indentUnit, language } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { WORKSPACE } from "../src/paths";

const mocks = vi.hoisted(() => ({ stat: vi.fn(), read: vi.fn(), list: vi.fn(), write: vi.fn(), toast: vi.fn(), settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>() }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, context: { workspace: "ws-indent" }, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: mocks.toast }, intents: { send: async () => ({}) },
  get settings() { return mocks.settings; },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
  kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] },
} }));

let FILES: Record<string, string> = {};
const slow = { timeout: 8000 };
let root: HTMLDivElement;
const say = async (name: string, v: unknown) => { await act(async () => { for (const fn of [...(mocks.heard.get(name) ?? [])]) fn(v); }); };
const editor = () => { const el = root.querySelector<HTMLElement>(".cm-editor"), v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return v; };
const open = async (path: string) => {
  const row = () => root.querySelector<HTMLElement>(`.trow[title="${path}"]`);
  await vi.waitFor(() => expect(row()).not.toBeNull(), slow);
  await act(async () => { row()?.click(); });
  await vi.waitFor(() => expect(root.querySelector(`.tabs [data-on="true"][title="${path}"]`)).not.toBeNull(), slow);
  await new Promise((r) => { requestAnimationFrame(r); });
  root.querySelector<HTMLElement>(".cm-content")?.blur();
};
const mount = async (files: Record<string, string>) => { FILES = files; root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); };
const bar = (cls: string) => root.querySelector<HTMLElement>(`.status .${cls}`);
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); };
const menu = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const row = (words: string) => menu().find((b) => b.querySelector(".t")?.textContent?.startsWith(words));
const save = async () => { await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true })); }); };
const paste = async (v: EditorView, text: string) => {
  const e = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(e, "clipboardData", { value: { getData: (t: string) => (t === "text/plain" || t === "Text" ? text : ""), items: [], files: [] } });
  await act(async () => { v.contentDOM.dispatchEvent(e); });
};
const PY = "def f():\n    a = 1\n    if a:\n        return a\n";

beforeEach(() => {
  mocks.heard.clear(); mocks.settings = {}; mocks.write.mockReset(); mocks.toast.mockReset(); localStorage.clear();
  vi.spyOn(EditorView.prototype, "focus").mockImplementation(() => {});
  mocks.list.mockImplementation(async (p: string) => {
    const dir = p === WORKSPACE ? "" : `${p.slice(WORKSPACE.length + 1)}/`, names = new Map<string, string>();
    for (const f of Object.keys(FILES)) if (f.startsWith(dir)) { const rest = f.slice(dir.length); names.set(rest.split("/")[0] ?? "", rest.includes("/") ? "dir" : "file"); }
    return [...names].map(([name, kind]) => ({ name, kind, size: 1, mtime: 1 }));
  });
  mocks.stat.mockResolvedValue({ kind: "file", size: 1, mtime: 1 });
  mocks.read.mockImplementation(async (p: string) => { const t = FILES[p.replace(`${WORKSPACE}/`, "")]; if (t === undefined) throw Object.assign(new Error("not found"), { code: "not_found" }); return t; });
  mocks.write.mockImplementation(async (p: string, t: string) => { FILES[p.replace(`${WORKSPACE}/`, "")] = t; return {}; });
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

it("says how each file is indented, and writes it that way", async () => {
  await mount({ "a.py": PY, "b.go": "func a() {\n\tb()\n}\n", "c.ts": "", "Makefile": "all:\n", "notes.txt": "hello\n" });
  for (const [f, words, unit, lang] of [["a.py", "Spaces: 4", "    ", "Python"], ["b.go", "Tabs", "\t", "Go"], ["c.ts", "Spaces: 2", "  ", "TypeScript"], ["Makefile", "Tabs", "\t", "Makefile"], ["notes.txt", "Spaces: 2", "  ", "Plain text"]] as const) {
    await open(f);
    expect(bar("indent")?.textContent, f).toBe(words);
    expect(bar("lang")?.textContent, f).toBe(lang);
    expect(editor().state.facet(indentUnit), f).toBe(unit);
  }
  expect(mocks.write).not.toHaveBeenCalled();
}, 30_000);

it("an untouched file with Windows endings and tabs is saved byte for byte; an edited one keeps its endings", async () => {
  const text = "all: a\r\n\tcc a.c  \r\n\techo\r\nend";
  await mount({ "x/Makefile": text, "x/.editorconfig": "[*]\ntrim_trailing_whitespace = true\ninsert_final_newline = true\nend_of_line = lf\n" });
  await press(root.querySelector('.trow[title="x"]')); await open("x/Makefile");
  await vi.waitFor(() => expect(mocks.read).toHaveBeenCalledWith(`${WORKSPACE}/x/.editorconfig`), slow);
  await act(async () => { await new Promise((r) => { setTimeout(r, 50); }); });
  await save();
  await vi.waitFor(() => expect(mocks.write).toHaveBeenCalledOnce(), slow);
  expect(mocks.write.mock.calls[0]?.[1]).toBe(text);
  FILES["x/.editorconfig"] = "";
  await say("visibility", false); await say("visibility", true);
  await act(async () => { await new Promise((r) => { setTimeout(r, 50); }); });
  await act(async () => { editor().dispatch({ changes: { from: 0, to: 3, insert: "ALL" } }); });
  await save();
  await vi.waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(2), slow);
  expect(mocks.write.mock.calls[1]?.[1]).toBe(text.replace("all", "ALL"));
}, 30_000);

it("a .tsv keeps the empty cells its rows end with, whatever the project says about spaces at line ends", async () => {
  await mount({ ".editorconfig": "[*]\ntrim_trailing_whitespace = true\ninsert_final_newline = true\n", "a.tsv": "name\tnote\tdue\nLamp\t\t\nDesk\tnew\t" });
  await open("a.tsv");
  await vi.waitFor(() => expect(mocks.read).toHaveBeenCalledWith(`${WORKSPACE}/.editorconfig`), slow);
  await act(async () => { await new Promise((r) => { setTimeout(r, 50); }); });
  await act(async () => { editor().dispatch({ changes: { from: 0, to: 4, insert: "item" } }); });
  await save();
  await vi.waitFor(() => expect(mocks.write).toHaveBeenCalledOnce(), slow);
  expect(mocks.write.mock.calls[0]?.[1]).toBe("item\tnote\tdue\nLamp\t\t\nDesk\tnew\t\n");
}, 30_000);

it("the project's settings win over the file's own lines, and a Save of an edited file follows them", async () => {
  await mount({ ".editorconfig": "root = true\n[*.ts]\nindent_style = tab\ntrim_trailing_whitespace = true\ninsert_final_newline = true\n", "a.ts": "if (a) {\n  b();  \n}" });
  await open("a.ts");
  await vi.waitFor(() => expect(bar("indent")?.textContent).toBe("Tabs"), slow);
  expect(bar("indent")?.title).toContain("project's settings");
  expect(editor().state.doc.toString()).toBe("if (a) {\n  b();  \n}"); // nothing is rewritten by opening it
  expect(root.querySelector(".tabs .dirty")).toBeNull();
  await act(async () => { editor().dispatch({ changes: { from: 0, insert: "// x\n" } }); });
  await save();
  await vi.waitFor(() => expect(mocks.write).toHaveBeenCalledOnce(), slow);
  expect(mocks.write.mock.calls[0]?.[1]).toBe("// x\nif (a) {\n  b();\n}\n");
  await vi.waitFor(() => expect(root.querySelector(".tabs .dirty")).toBeNull(), slow);
  // Changed while the file is open: followed at once.
  FILES[".editorconfig"] = "[*.ts]\nindent_style = space\nindent_size = 8\n";
  await say("visibility", false); await say("visibility", true);
  await vi.waitFor(() => expect(bar("indent")?.textContent).toBe("Spaces: 8"), slow);
}, 30_000);

it("the menu changes new lines, then the whole file as one Undo step", async () => {
  await mount({ "a.py": PY });
  await open("a.py");
  const v = editor();
  await press(bar("indent"));
  await vi.waitFor(() => expect(row("Tabs")).toBeTruthy(), slow);
  expect(row("4 spaces")?.getAttribute("aria-current")).toBe("true");
  expect(row("Change the file")).toBeUndefined();
  await press(row("Tabs"));
  expect(bar("indent")?.textContent).toBe("Tabs");
  expect(v.state.doc.toString()).toBe(PY); // only what is written from now on
  await vi.waitFor(() => expect(row("Change the file to tabs")?.textContent).toContain("3 lines"), slow);
  await press(row("Change the file to tabs"));
  expect(v.state.doc.toString()).toBe("def f():\n\ta = 1\n\tif a:\n\t\treturn a\n");
  expect(menu().length).toBe(0);
  expect(mocks.toast).toHaveBeenCalledWith("Changed 3 lines to tabs");
  await act(async () => { undo(v); });
  expect(v.state.doc.toString()).toBe(PY);
  expect(mocks.write).not.toHaveBeenCalled();
}, 30_000);

it("another language for this file, found as it is called, and back to the file's own", async () => {
  await mount({ deploy: "#!/usr/bin/env python3\nprint(1)\n", "b.txt": "x\n" });
  await open("deploy");
  expect(bar("lang")?.textContent).toBe("Python");
  await vi.waitFor(() => expect(editor().state.facet(language)?.name).toBe("python"), slow);
  await press(bar("lang"));
  const field = () => document.querySelector<HTMLInputElement>('input[aria-label="Find a language"]');
  await vi.waitFor(() => expect(field()).toBeTruthy(), slow);
  const said = field()?.closest(".lang-pick")?.querySelector('[role="status"]'); // there before there is anything to say
  await act(async () => { const f = field(); if (f) { f.value = "zzzz"; f.dispatchEvent(new Event("input", { bubbles: true })); } });
  expect(said?.textContent).toBe("No language matches.");
  await act(async () => { const f = field(); if (f) { f.value = "bash"; f.dispatchEvent(new Event("input", { bubbles: true })); } });
  await act(async () => { field()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(bar("lang")?.textContent).toBe("Shell script");
  await vi.waitFor(() => expect(editor().state.facet(language)?.name).toBe("shell"), slow);
  await open("b.txt"); await open("deploy");
  expect(bar("lang")?.textContent).toBe("Shell script"); // kept while it is open
  await press(bar("lang"));
  await vi.waitFor(() => expect(document.querySelector(".lang-row")?.textContent).toContain("Python"), slow);
  await press(document.querySelector(".lang-row"));
  expect(bar("lang")?.textContent).toBe("Python");
}, 30_000);

it("pasted code goes as far in as the place it lands; one Undo gives it as it was copied", async () => {
  await mount({ "a.py": PY, "empty.py": "" });
  await open("a.py");
  const v = editor();
  await act(async () => { v.dispatch({ changes: { from: 18, insert: "\n    " }, selection: { anchor: 23 } }); });
  expect(v.state.doc.line(3).text).toBe("    ");
  const before = v.state.doc.toString(), code = "  for x in y:\n    print(x)";
  await paste(v, code);
  expect(v.state.doc.toString()).toBe(before.replace("    \n", "    for x in y:\n        print(x)\n"));
  await act(async () => { undo(v); });
  expect(v.state.doc.toString()).toBe(before.replace("    \n", `    ${code}\n`));
  await act(async () => { undo(v); });
  expect(v.state.doc.toString()).toBe(before);
  // Text pasted into an empty file is that file's own way of indenting.
  await open("empty.py");
  expect(bar("indent")?.textContent).toBe("Spaces: 4");
  await paste(editor(), "def f():\n  if a:\n    b\n");
  expect(editor().state.doc.toString()).toBe("def f():\n  if a:\n    b\n");
  expect(bar("indent")?.textContent).toBe("Spaces: 2");
}, 30_000);

it("More lists the Editor's keys", async () => {
  await mount({ "a.py": PY });
  await open("a.py");
  await press(root.querySelector('[aria-label="More"]'));
  await press(row("More…"));
  await press(row("Keyboard shortcuts"));
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Select the next one like it"), slow);
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Ctrl+D");
}, 30_000);
