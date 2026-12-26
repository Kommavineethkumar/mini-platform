// @vitest-environment happy-dom
// Exact answers for names through the whole Editor, with Code help on and "Go to where a name is defined" off: F12, the uses, a new
// name across files with what it would break, one Undo, and the hand-off to the Agent. With the real TypeScript program over files
// in a folder; and with a pretend one that is slow, late or has nothing to say.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";
import { MiniApiError } from "../../../../sdk/js/src/errors";
import { App } from "../../src/App";
import { WORKSPACE } from "../../src/paths";
import { type FakeHost, type Json, pretendProgram, serviceOf } from "./host";
import { programAt, type Project, projectWith, runProgram } from "./program";

const mocks = vi.hoisted(() => ({ stat: vi.fn(), read: vi.fn(), list: vi.fn(), write: vi.fn(), watch: vi.fn(), send: vi.fn(), call: vi.fn(), openView: vi.fn(), cap: vi.fn(), toast: vi.fn(), settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(), kv: new Map<string, unknown>() }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, context: { workspace: "ws-code" }, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: mocks.toast, toastError: mocks.toast, openView: mocks.openView }, intents: { send: mocks.send }, call: mocks.call,
  get settings() { return mocks.settings; },
  cap: mocks.cap, wsUrl: (path: string) => `ws://mini${path}`,
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
  kv: { get: async (k: string) => mocks.kv.get(k), set: async (k: string, v: unknown) => { mocks.kv.set(k, v); }, delete: async (k: string) => { mocks.kv.delete(k); }, list: async () => [] },
} }));
document.addEventListener("selectionchange", (e) => e.stopImmediatePropagation(), true);

const FILES = {
  "tsconfig.json": "{\"compilerOptions\":{\"strict\":true,\"target\":\"es2022\",\"module\":\"esnext\",\"moduleResolution\":\"bundler\"},\"exclude\":[\"script.ts\"]}",
  "prices.ts": "/** The total of it. */\r\nexport function total(n: number) { return n; }\r\nexport const all = { total };\r\n",
  "orders.ts": "import { total } from \"./prices\";\nconst sum = 1;\nexport const x = total(sum);\nconst local = 2; // told\nconsole.log(local, x);\n",
  "more.ts": "import * as P from \"./prices\";\nexport const f = (sum: number) => P.total(sum) + P.all.total(2);\n",
  "prices.test.ts": "import { total } from \"./prices\";\ntotal(3); // total of three\n",
  // The program does not read this one: its project leaves it out.
  "script.ts": "import { total } from \"./prices\";\nconsole.log({ total }, total(4));\n",
  "notes.md": "# How\n\nCall `total` with a number.\n",
};
let root: HTMLDivElement, host: FakeHost, project: Project, late: (() => void)[] = [];
const service = serviceOf(() => host), slow = { timeout: 15_000, interval: 30 };
const disk = (name: string) => readFileSync(`${project.root}/${name}`, "utf8");
const until = <T,>(fn: () => T) => vi.waitFor(async () => { await act(async () => {}); return fn(); }, slow);
const q = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel);
const front = () => q('.tabs [data-on="true"]')?.getAttribute("title");
const editor = () => { const el = q(".cm-host .cm-editor"), v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return v; };
const button = (words: string, inside: ParentNode = document) => [...inside.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.startsWith(words));
const press = async (words: string) => { const b = await until(() => { const found = button(words); if (!found || found.disabled) throw new Error(`no ${words}`); return found; }); await act(async () => { b.click(); }); };
const key = async (k: string, more: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more }); await act(async () => { window.dispatchEvent(e); await new Promise((r) => { setTimeout(r, 0); }); }); return e.defaultPrevented; };
const caret = async (word: string, nth = 0) => { const text = editor().state.doc.toString(); let at = -1; for (let i = 0; i <= nth; i++) at = text.indexOf(word, at + 1); expect(at).toBeGreaterThanOrEqual(0); await act(async () => { editor().focus(); editor().dispatch({ selection: { anchor: at + 1 } }); }); };
const caretLine = () => { const s = editor().state; return s.doc.lineAt(s.selection.main.head).text; };
const card = () => q(".ed-name-card"), sheet = () => q(".rename"), main = () => sheet()?.querySelector<HTMLButtonElement>(".rep-main"), tried = () => sheet()?.querySelector(".ren-tried")?.textContent;
const rows = (sel: string) => [...root.querySelectorAll(`${sel} .fif-hit`)].map((r) => r.getAttribute("aria-label"));
const open = async (name: string) => { await until(() => expect(q(`.trow[title="${name}"]`)).not.toBeNull()); await act(async () => { q(`.trow[title="${name}"]`)?.click(); }); await until(() => expect(front()).toBe(name)); };
const start = async (name: string) => { await open(name); await press("Turn on"); await until(() => expect(q(".ed-code-state")?.textContent).toBe("Code help: ready")); };
const name = async (to: string) => {
  await key("F2");
  const field = await until(() => { const i = card()?.querySelector("input"); if (!i) throw new Error("no field"); return i; });
  await act(async () => { field.value = to; field.dispatchEvent(new Event("input", { bubbles: true })); });
  return field;
};
const enter = (el: HTMLElement) => act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });

beforeEach(async () => {
  mocks.heard.clear(); mocks.kv.clear(); mocks.toast.mockClear(); mocks.write.mockReset(); mocks.send.mockClear(); late = [];
  vi.stubGlobal("WebSocket", service.Socket);
  project = projectWith(FILES);
  const real = (p: string) => p.replace(WORKSPACE, project.root), gone = () => Object.assign(new Error("gone"), { code: "not_found" });
  mocks.list.mockImplementation(async (p: string) => (p === WORKSPACE ? readdirSync(project.root).map((n) => { const s = statSync(`${project.root}/${n}`); return { name: n, kind: "file", size: s.size, mtime: s.mtimeMs }; }) : []));
  mocks.stat.mockImplementation(async (p: string) => { try { const s = statSync(real(p)); return { kind: "file", exists: true, size: s.size, mtime: s.mtimeMs }; } catch { return { exists: false, kind: "file", size: 0, mtime: 0 }; } });
  mocks.read.mockImplementation(async (p: string) => { try { return readFileSync(real(p), "utf8"); } catch { throw gone(); } });
  mocks.write.mockImplementation(async (p: string, text: string) => { writeFileSync(real(p), text); });
  mocks.watch.mockResolvedValue(() => {}); mocks.send.mockResolvedValue({ ok: true, status: "ok" });
  mocks.cap.mockImplementation((id: string, op: string, args: object) => service.cap(id, op, args, (e) => new MiniApiError(e.code as "conflict", e.message, 409, e.detail)));
  host = { kv: mocks.kv, root: project.root, log: [], installed: { "typescript-language-server": "/x" }, run: (_, args) => ({ transport: runProgram(ts ?? "", args, project.root) }) };
  mocks.settings = { labsCode: true };
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); });
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); service.endAll(); project.remove(); vi.unstubAllGlobals(); localStorage.clear(); });

const ts = programAt("typescript-language-server");
it.skipIf(!ts)("F12, the peek and the uses are the program's, with where they are from; a library is named and not opened", async () => {
  await start("orders.ts"); await caret("total(");
  expect(await key("F12")).toBe(true);
  await until(() => { expect(front()).toBe("prices.ts"); expect(caretLine()).toContain("function total"); });
  await open("orders.ts"); await caret("log(");
  await key("F12");
  await until(() => expect(card()?.textContent).toContain("“log” is defined in the browser, as TypeScript describes it, outside this folder, so it can’t be opened here."));
  expect(card()?.querySelector(".ed-name-by")?.textContent).toMatch(/^lib\.dom\.d\.ts, line [\d,]+\. Exact, from typescript-language-server\.$/);
  expect(card()?.querySelector("pre")?.textContent).toContain("log(");
  expect(front()).toBe("orders.ts");
  await caret("total("); await key("F12", { altKey: true });
  await until(() => expect(card()?.textContent).toContain("Exact, from typescript-language-server."));
  await key("F12", { shiftKey: true });
  await until(() => expect(q(".names-by")?.textContent).toBe("Exact, from typescript-language-server."));
  await until(() => expect([...root.querySelectorAll(".names-tests")].at(-1)?.textContent).toBe("Found by its import, in a file that typescript-language-server does not read"));
  expect(rows(".names")).toEqual(["prices.ts line 2: export function total(n: number) { return n; }", "orders.ts line 1: import { total } from \"./prices\";", "orders.ts line 3: export const x = total(sum);",
    "more.ts line 2: export const f = (sum: number) => P.total(sum) + P.all.total(2);", "prices.ts line 3: export const all = { total };", "prices.test.ts line 1: import { total } from \"./prices\";", "prices.test.ts line 2: total(3); // total of three", "script.ts line 1: import { total } from \"./prices\";", "script.ts line 2: console.log({ total }, total(4));"]);
  expect([...root.querySelectorAll(".names-tests")].find((t) => t.textContent === "In tests")?.nextElementSibling?.textContent).toContain("prices.test.ts");
  await press("Ask the Agent");
  const asked = mocks.send.mock.calls.at(-1)?.[0] as { intent: string; data: { prompt: string; attachments: { text: string }[] } };
  expect(asked.intent).toBe("ask.agent");
  expect(asked.data.prompt).toContain("`total`, defined at `prices.ts:2`");
  expect(asked.data.attachments[0]?.text).toContain("more.ts:2: export const f");
  expect(q(".names")).toBeNull();
}, 40_000);

it.skipIf(!ts)("a new name across files: said what it breaks, made in one press, put back in one", async () => {
  await open("more.ts");
  await start("orders.ts"); await caret("total(");
  const field = await name("2x");
  expect(card()?.textContent).toContain("starts with a letter");
  await until(() => expect(card()?.textContent).toContain("Exact, from typescript-language-server."));
  // A name that is taken: tried out in the program's copies, nothing on disk.
  await act(async () => { field.value = "sum"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await until(() => expect(card()?.textContent).toContain("7 places in 4 files. You see each one before it changes."));
  await enter(field);
  await until(() => expect(main()?.textContent).toBe("Rename 10 in 5 files"));
  await until(() => expect(tried()).toMatch(/This would cause \d+ new errors?\./));
  expect(sheet()?.querySelector(".ren-tried li")?.textContent).toMatch(/^orders\.ts line 1 /);
  expect(mocks.write).not.toHaveBeenCalled();
  await press("Another name");
  const again = await until(() => { const i = card()?.querySelector("input"); if (!i) throw new Error("no field"); return i; });
  expect(again.value).toBe("sum");
  await act(async () => { again.value = "addUp"; again.dispatchEvent(new Event("input", { bubbles: true })); });
  await enter(again);
  await until(() => expect(tried()).toBe("No new errors."));
  // What only says the word, listed apart and not ticked.
  await until(() => expect([...(sheet()?.querySelectorAll(".rep-title") ?? [])].map((t) => t.getAttribute("aria-label"))).toEqual(["Also used in 1 file that typescript-language-server does not read, 3 of 3 ticked", "Also written in 3 comments and texts, 0 of 3 ticked"]));
  const said = rows(".rename");
  expect(said).toContain("Line 3: total becomes total: addUp, in export const all = { total };");
  // One place left out would break: said, with the place. Ticked again, it is not.
  const row = [...root.querySelectorAll<HTMLElement>(".rename .fif-hit")].find((r) => r.getAttribute("aria-label")?.includes("total(3)"));
  await act(async () => { row?.click(); });
  expect(main()?.textContent).toBe("Rename 9 in 5 files");
  await until(() => expect(tried()).toMatch(/^This would cause 1 new error\.prices\.test\.ts line 2/));
  await act(async () => { row?.click(); });
  await until(() => expect(tried()).toBe("No new errors."));
  await act(async () => { main()?.click(); });
  await until(() => expect(sheet()?.querySelector(".rep-sum")?.textContent).toBe("Renamed 10 in 5 files."));
  expect(disk("prices.ts")).toBe(FILES["prices.ts"].replace("function total", "function addUp").replace("{ total }", "{ total: addUp }"));
  expect(disk("more.ts")).toBe(FILES["more.ts"].replace("P.total", "P.addUp"));
  expect(disk("orders.ts")).toBe(FILES["orders.ts"].replaceAll("total", "addUp"));
  expect(disk("script.ts")).toBe("import { addUp } from \"./prices\";\nconsole.log({ total: addUp }, addUp(4));\n");
  expect(disk("notes.md")).toBe(FILES["notes.md"]);
  await press("Ask the Agent");
  const data = (mocks.send.mock.calls.at(-1)?.[0] as { data: { prompt: string; attachments: { title: string; text: string }[] } } | undefined)?.data;
  expect(data?.prompt).toContain("I renamed `total` to `addUp` in 10 places in 5 files.");
  expect(data?.attachments[1]?.title).toBe("Still say total");
  expect(data?.attachments[1]?.text).toContain("notes.md:3: Call `total` with a number.");
  // The program knows the new texts, also of files that are not open.
  await caret("addUp("); await key("F12", { shiftKey: true });
  await until(() => expect(rows(".names").length).toBe(9));
  await key("Escape"); await act(async () => { q(".names [role=listbox]")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await act(async () => { q("[aria-label='More']")?.click(); });
  await press("Undo the last rename");
  await until(() => expect(mocks.toast).toHaveBeenCalledWith("Put back 5 files."));
  for (const f of ["prices.ts", "more.ts", "orders.ts", "prices.test.ts", "script.ts"] as const) expect(disk(f)).toBe(FILES[f]);
}, 60_000);

it.skipIf(!ts)("a name of this file alone changes at once, as one step to undo; one from a library can't", async () => {
  await start("orders.ts"); await caret("local,");
  const field = await name("here"), before = editor().state.doc.toString();
  await until(() => expect(card()?.textContent).toContain("All 2 places are in this file."));
  await enter(field);
  await until(() => expect(editor().state.doc.toString()).toBe(before.replaceAll("local", "here")));
  expect(sheet()).toBeNull();
  await act(async () => { undo(editor()); });
  expect(editor().state.doc.toString()).toBe(before);
  await caret("log(");
  await key("F2");
  await until(() => expect(card()?.textContent).toBe("“log” comes from outside this folder, so it can’t be given a new name here."));
}, 40_000);

it("a slow program: what is found by name is shown and said to be, and the exact list is offered when it comes", async () => {
  const uri = (f: string) => `file://${project.root}/${f}`, range = (line: number, a: number, b: number) => ({ start: { line, character: a }, end: { line, character: b } });
  const got: { method: string; params: Json }[] = [];
  host.run = () => {
    const p = pretendProgram((method) => (method === "initialize" ? { capabilities: { textDocumentSync: 2, definitionProvider: true, referencesProvider: true, renameProvider: true } } : null), got), send = p.transport.send.bind(p.transport);
    let hear = (_: string) => {};
    const listen = p.transport.onMessage.bind(p.transport);
    p.transport.onMessage = (fn) => { hear = fn; listen(fn); };
    p.transport.send = (body) => {
      const m = JSON.parse(body) as { id?: number; method?: string };
      if (m.method === "textDocument/references") { late.push(() => hear(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: [{ uri: uri("orders.ts"), range: range(2, 17, 22) }, { uri: uri("prices.ts"), range: range(1, 16, 21) }] }))); return; }
      send(body);
    };
    return p;
  };
  await start("orders.ts"); await caret("total(");
  // It has nothing to say about the definition: today's answer is used.
  await key("F12");
  await until(() => expect(front()).toBe("prices.ts"));
  await open("orders.ts"); await caret("total(");
  await key("F12", { shiftKey: true });
  await until(() => expect(q(".names .qo-list")?.textContent).toContain("Asking typescript-language-server…"));
  await until(() => expect(q(".names-by")?.textContent).toBe("Found by name. typescript-language-server is taking longer."));
  const byName = 9; // all that is found by name; on a busy computer the last ones come after the line above
  await until(() => expect(rows(".names").length).toBe(byName));
  await act(async () => { for (const go of late) go(); });
  await until(() => expect(button("Show the exact 2 from typescript-language-server")).toBeTruthy());
  expect(rows(".names").length).toBe(byName); // nothing moves by itself
  await press("Show the exact 2");
  await until(() => expect(q(".names-by")?.textContent).toBe("Exact, from typescript-language-server."));
  expect(rows(".names").length).toBe(2);
  expect(got.some((m) => m.method === "textDocument/references")).toBe(false);
}, 40_000);
