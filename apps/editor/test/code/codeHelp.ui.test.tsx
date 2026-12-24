// @vitest-environment happy-dom
// Code help (Labs, `labsCode`) through the whole Editor: the switch, the question, the answers in the text, and the way out. Most
// of it against a pretend program; the last one against the real TypeScript one, through the SDK's own helper and a socket.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { currentCompletions, startCompletion, acceptCompletion } from "@codemirror/autocomplete";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { MiniApiError } from "../../../../sdk/js/src/errors";
import { App } from "../../src/App";
import { WORKSPACE } from "../../src/paths";
import { type FakeHost, type Json, pretendProgram, serviceOf } from "./host";
import { programAt, type Project, projectWith, runProgram } from "./program";

const mocks = vi.hoisted(() => ({ stat: vi.fn(), read: vi.fn(), list: vi.fn(), write: vi.fn(), watch: vi.fn(), send: vi.fn(), call: vi.fn(), openView: vi.fn(), cap: vi.fn(), toast: vi.fn(), settings: {} as Record<string, unknown>, colours: false, heard: new Map<string, Set<(v: unknown) => void>>(), kv: new Map<string, unknown>() }));
vi.mock("../../src/lang", async (real) => { const own = await real<typeof import("../../src/lang")>(); return { loadLang: async (lang: Parameters<typeof own.loadLang>[0]) => (mocks.colours ? own.loadLang(lang) : null) }; });
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, context: { workspace: "ws-code" }, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: mocks.toast, toastError: mocks.toast, openView: mocks.openView }, intents: { send: mocks.send }, call: mocks.call,
  get settings() { return mocks.settings; },
  cap: mocks.cap, wsUrl: (path: string) => `ws://mini${path}`,
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
  kv: { get: async (k: string) => mocks.kv.get(k), set: async (k: string, v: unknown) => { mocks.kv.set(k, v); }, delete: async (k: string) => { mocks.kv.delete(k); }, list: async () => [] },
} }));

const MAIN = "import { greet } from \"./greet\";\nconst n: number = greet(\"a\");\nn.toFixd(2);\nconst old = 1;\n";
let files: Record<string, string>, root: HTMLDivElement, host: FakeHost, got: { method: string; params: Json }[], say: (m: object) => void = () => {}, project: Project | undefined;
const service = serviceOf(() => host);
const slow = { timeout: 8000, interval: 30 };
const at = (l1: number, c1: number, l2: number, c2: number) => ({ start: { line: l1, character: c1 }, end: { line: l2, character: c2 } });
const found = (version: number, diagnostics: object[]) => say({ method: "textDocument/publishDiagnostics", params: { uri: "file:///w/app/main.ts", version, diagnostics } });
const TWO = [
  { range: at(1, 6, 1, 7), severity: 1, code: 2322, source: "typescript", message: "Type 'string' is not assignable to type 'number'." },
  { range: at(2, 2, 2, 8), severity: 1, code: 2551, source: "typescript", message: "Property 'toFixd' does not exist on type 'number'. Did you mean 'toFixed'?" },
  { range: at(3, 6, 3, 9), severity: 4, code: 6133, source: "typescript", message: "'old' is declared but its value is never read.", tags: [1] },
];
const emit = (name: string, v: unknown) => act(async () => { for (const fn of [...(mocks.heard.get(name) ?? [])]) fn(v); });
const flip = async (on: boolean) => { mocks.settings = { labsCode: on }; await emit("settings", mocks.settings); };
const mount = async () => { root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); };
const open = async (name: string) => {
  const row = () => root.querySelector<HTMLElement>(`.trow[title="${name}"]`);
  await vi.waitFor(() => expect(row()).not.toBeNull(), slow);
  await act(async () => { row()?.click(); });
  await vi.waitFor(() => expect(root.querySelector(`.tabs [data-on="true"][title="${name}"]`)).not.toBeNull(), slow);
};
const editor = () => { const el = root.querySelector<HTMLElement>(".cm-editor"), v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return v; };
const button = (words: string) => [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.startsWith(words));
const press = async (words: string) => { await vi.waitFor(() => expect(button(words)).toBeTruthy(), slow); await act(async () => { button(words)?.click(); }); };
const key = (k: string, more: KeyboardEventInit = {}) => act(async () => { editor().contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); });
const wait = (ms: number) => act(async () => { await new Promise((r) => { setTimeout(r, ms); }); });
const state = () => root.querySelector(".ed-code-state")?.textContent;
const count = () => root.querySelector(".ed-problems-count")?.textContent;
const type = (text: string, from = editor().state.selection.main.head) => act(async () => { editor().dispatch({ changes: { from, insert: text }, selection: { anchor: from + text.length }, userEvent: "input.type" }); });
const sent = (method: string) => got.filter((m) => m.method === method).map((m) => m.params);

beforeEach(() => {
  mocks.colours = false; mocks.heard.clear(); mocks.kv.clear(); mocks.toast.mockClear(); got = []; files = { "main.ts": MAIN, "greet.ts": "export const greet = (s: string) => s;\n", "notes.md": "# Hi\n" };
  vi.stubGlobal("WebSocket", service.Socket);
  vi.spyOn(EditorView.prototype, "focus").mockImplementation(() => {});
  mocks.list.mockImplementation(async (p: string) => (p === WORKSPACE ? Object.keys(files).map((name) => ({ name, kind: "file" })) : []));
  mocks.stat.mockResolvedValue({ kind: "file", exists: true, size: 1, mtime: 1 });
  mocks.read.mockImplementation(async (p: string) => { const t = files[p.replace(`${WORKSPACE}/`, "")]; if (t === undefined) throw Object.assign(new Error("gone"), { code: "not_found" }); return t; });
  mocks.write.mockImplementation(async (p: string, text: string) => { files[p.replace(`${WORKSPACE}/`, "")] = text; });
  mocks.watch.mockResolvedValue(() => {}); mocks.send.mockResolvedValue({ ok: true, status: "ok" });
  mocks.cap.mockImplementation((id: string, op: string, args: object) => service.cap(id, op, args, (e) => new MiniApiError(e.code as "conflict", e.message, 409, e.detail)));
  host = {
    kv: mocks.kv, root: "/w/app", log: [], installed: { "typescript-language-server": "/usr/bin/typescript-language-server", vtsls: null },
    run: () => pretendProgram((method, params, tell) => {
      say = (m) => { void act(async () => tell(m)); };
      switch (method) {
        case "initialize": return { capabilities: { textDocumentSync: 2, hoverProvider: true, codeActionProvider: true, completionProvider: { triggerCharacters: ["."], resolveProvider: true }, signatureHelpProvider: { triggerCharacters: ["(", ","] } } };
        case "textDocument/hover": return { contents: { kind: "markdown", value: "```typescript\nconst greet: (s: string) => string\n```\nSays <b onclick=\"x\">hello</b>, see [docs](https://example.com) or [this](javascript:alert(1))." }, range: at(0, 9, 0, 14) };
        case "textDocument/codeAction": return params.context.diagnostics[0]?.code === 2551 ? [
          { title: "Change spelling to 'toFixed'", kind: "quickfix", isPreferred: true, edit: { changes: { "file:///w/app/main.ts": [{ range: at(2, 2, 2, 8), newText: "toFixed" }] } } },
          { title: "Fix all spelling", kind: "quickfix", edit: { changes: { "file:///w/app/main.ts": [{ range: at(2, 2, 2, 8), newText: "toFixed" }] } } },
          { title: "Declare it", kind: "quickfix", edit: { changes: { "file:///w/app/main.ts": [{ range: at(2, 0, 2, 0), newText: "// x\n" }] } } },
          { title: "Two files", kind: "quickfix", edit: { changes: { "file:///w/app/main.ts": [{ range: at(2, 0, 2, 0), newText: "x" }], "file:///w/app/greet.ts": [{ range: at(0, 0, 0, 0), newText: "x" }] } } },
        ] : [];
        // biome-ignore lint/suspicious/noTemplateCurlyInString: a snippet as a language program writes it
        case "textDocument/completion": return { isIncomplete: false, items: [{ label: "gridley", kind: 3, sortText: "1", data: 1 }, { label: "groupBy", kind: 3, sortText: "0", insertTextFormat: 2, insertText: "groupBy(${1:list}, $2)$0" }] };
        case "completionItem/resolve": return { ...params, detail: "function gridley(): void", documentation: "Makes a grid.", additionalTextEdits: [{ range: at(0, 14, 0, 14), newText: ", gridley" }] };
        case "textDocument/signatureHelp": return { signatures: [{ label: "greet(s: string): string", parameters: [{ label: "s: string" }] }], activeSignature: 0, activeParameter: 0 };
      }
    }, got),
  };
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); service.endAll(); project?.remove(); project = undefined; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const running = async () => { mocks.settings = { labsCode: true }; await mount(); await open("main.ts"); await press("Turn on"); await vi.waitFor(() => expect(state()).toBe("Code help: ready"), slow); };

it("off: nothing is asked, looked for or started, and no key is taken", async () => {
  mocks.settings = {};
  await mount(); await open("main.ts"); await wait(300);
  expect(root.querySelector(".ed-code-ask")).toBeNull();
  expect(state()).toBeUndefined();
  expect(mocks.cap).not.toHaveBeenCalled();
  const e = new KeyboardEvent("keydown", { key: "F1", bubbles: true, cancelable: true });
  editor().contentDOM.dispatchEvent(e);
  expect(e.defaultPrevented).toBe(false);
});

it("asks once before anything starts; not now stays quiet and can be taken back from More", async () => {
  mocks.settings = { labsCode: true };
  await mount(); await open("notes.md"); await wait(100);
  expect(root.querySelector(".ed-code-ask")).toBeNull();
  await open("main.ts");
  await vi.waitFor(() => expect(root.querySelector(".ed-code-ask")?.textContent).toContain("Turn on code help for this folder?"), slow);
  expect(root.querySelector(".ed-code-ask")?.textContent).toContain("typescript-language-server");
  expect(host.log).toEqual([]);
  await press("Not now");
  expect(root.querySelector(".ed-code-ask")).toBeNull();
  await open("greet.ts"); await wait(100);
  expect(root.querySelector(".ed-code-ask")).toBeNull();
  await act(async () => { root.querySelector<HTMLElement>("[aria-label='More']")?.click(); });
  if (!button("Turn on code help")) await press("More…");
  await press("Turn on code help");
  await press("Turn on");
  await vi.waitFor(() => expect(state()).toBe("Code help: ready"), slow);
  expect(host.log).toEqual(["start typescript-language-server"]);
  expect([...mocks.kv].filter(([k]) => k.includes("code-help"))).toEqual([["editor.code-help.v1:ws-code:typescript", { yes: true, folder: "/w/app" }]]);
}, 20_000);

it("shows what it finds, in plain words with the exact ones, and repairs it as one Undo step", async () => {
  await running();
  found(1, TWO);
  await vi.waitFor(() => expect(count()).toBe("2 problems"), slow);
  expect(root.querySelectorAll(".cm-problem").length).toBe(2);
  expect(root.querySelector(".cm-unused")?.textContent).toBe("old");
  await key("F8");
  expect(root.querySelector(".ed-problem p")?.textContent).toBe("This is string, but number is needed here.");
  expect(root.querySelector(".ed-problem-exact")?.textContent).toBe("Type 'string' is not assignable to type 'number'.");
  await key("F8");
  await vi.waitFor(() => expect([...root.querySelectorAll(".ed-problem button")].map((b) => b.firstChild?.textContent)).toEqual(["Change to toFixed", "Declare it", "Explain", "Fix with Agent"]), slow);
  await key("Enter", { altKey: true });
  expect(document.activeElement?.textContent).toContain("Change to");
  expect(document.activeElement?.className).toContain("primary");
  expect(button("Two files")).toBeUndefined();
  expect(button("Fix all spelling")).toBeUndefined(); // "all" is this one alone
  await key(".", { ctrlKey: true });
  await vi.waitFor(() => expect(editor().state.doc.line(3).text).toBe("n.toFixed(2);"), slow);
  await act(async () => { undo(editor()); });
  expect(editor().state.doc.toString()).toBe(MAIN);
  await key("F8"); await key("F8");
  await press("Explain");
  const asked = mocks.send.mock.calls.at(-1)?.[0] as { intent: string; data: { prompt: string; attachments: { title: string; text: string }[] } };
  expect(asked.intent).toBe("ask.agent");
  expect(asked.data.prompt).toMatch(/line \d of `main\.ts`/);
  expect(asked.data.attachments[0]?.text).toContain("n.toFixd(2);");
  expect(asked.data.attachments[1]?.text).toMatch(/typescript \d+\n```\n/);
}, 30_000);

it("takes the repair's key everywhere, and says quietly when there is nothing to fix", async () => {
  await running();
  const fixKey = async () => { const e = new KeyboardEvent("keydown", { key: ".", ctrlKey: true, bubbles: true, cancelable: true }); await act(async () => { editor().contentDOM.dispatchEvent(e); }); return e.defaultPrevented; };
  expect(await fixKey()).toBe(true);
  expect(root.querySelector(".ed-problem-nothing")?.textContent).toBe("Nothing to fix here");
  expect(mocks.toast).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(root.querySelector(".ed-problem-nothing")).toBeNull(), slow);
  await open("greet.ts");
  await act(async () => { root.querySelector<HTMLElement>(".ed-code-state")?.click(); });
  await press("Turn off for this folder");
  await vi.waitFor(() => expect(state()).toBeUndefined(), slow);
  expect(await fixKey()).toBe(true); // no program watches the file: still not the window's
  await open("notes.md");
  expect(await fixKey()).toBe(false);
}, 20_000);

it("shows the places that belong to a mistake in its card, goes to them, and folds a long message", async () => {
  await running();
  const tall = vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(200);
  found(1, [{ ...TWO[0], message: `Type 'string' is not assignable to type 'number'.\n${"  more\n".repeat(20)}`, relatedInformation: [
    { location: { uri: "file:///w/app/main.ts", range: at(3, 6, 3, 9) }, message: "Declared here." },
    { location: { uri: "file:///w/app/greet.ts", range: at(0, 13, 0, 18) }, message: "'greet' is declared here." },
    { location: { uri: "file:///usr/lib/lib.d.ts", range: at(8, 0, 8, 1) }, message: "In the library." },
  ] }, { ...TWO[0], code: 9999, message: "Something more about it." }]);
  await vi.waitFor(() => expect(count()).toBe("1 problem"), slow);
  await key("F8");
  const notes = () => [...root.querySelectorAll<HTMLElement>(".ed-problem-note")].map((e) => [e.tagName, [...e.children].map((c) => c.textContent).join(" ")]);
  expect(notes()).toEqual([["BUTTON", "Line 4 Declared here."], ["BUTTON", "greet.ts:1 'greet' is declared here."], ["P", "lib.d.ts:9 In the library."]]);
  expect(root.querySelector(".ed-problem")?.textContent).toContain("Something more about it.");
  await press("Show all");
  expect(root.querySelector(".ed-problem-exact.whole")).not.toBeNull();
  tall.mockRestore();
  await press("Line 4");
  expect(editor().state.selection.main.head).toBe(MAIN.indexOf("old"));
  expect(root.querySelector(".ed-problem")).toBeNull();
  await key("F8");
  await press("greet.ts:1");
  await vi.waitFor(() => expect(root.querySelector('.tabs [data-on="true"]')?.getAttribute("title")).toBe("greet.ts"), slow);
}, 20_000);

it("counts unused code only when the project makes it an error, and marks it the same way", async () => {
  await running();
  found(1, [{ ...TWO[2], severity: 2 }]);
  await vi.waitFor(() => expect(root.querySelector(".cm-unused")).not.toBeNull(), slow);
  expect([count(), root.querySelector(".cm-problem")]).toEqual([undefined, null]);
  found(1, [{ ...TWO[2], severity: 1 }]);
  await vi.waitFor(() => expect(count()).toBe("1 problem"), slow);
  expect(root.querySelector(".cm-unused.cm-problem")?.textContent).toBe("old");
}, 20_000);

it("says whose TypeScript a yes would run", async () => {
  mocks.settings = { labsCode: true };
  await mount(); await open("main.ts");
  await vi.waitFor(() => expect(root.querySelector(".ed-code-ask")?.textContent).toContain("with the TypeScript on this computer"), slow);
  await act(async () => { render(null, root); }); root.remove();
  files["node_modules/typescript/package.json"] = '{"name":"typescript","version":"5.9.3"}';
  await mount(); await open("main.ts");
  await vi.waitFor(() => expect(root.querySelector(".ed-code-ask")?.textContent).toContain("runs the project's own copy of TypeScript"), slow);
}, 20_000);

it("leaves the line being written alone for longer than the rest", async () => {
  await running();
  await type("\nconst x = ", editor().state.doc.length);
  await vi.waitFor(() => expect(sent("textDocument/didChange").length).toBe(1), slow);
  found(2, [...TWO.slice(0, 1), { range: at(5, 10, 5, 10), severity: 1, code: 1109, source: "typescript", message: "Expression expected." }]);
  await wait(900);
  expect(count()).toBe("1 problem");
  await vi.waitFor(() => expect(count()).toBe("2 problems"), slow);
}, 20_000);

it("says what a name is from the keyboard, and nothing in it becomes markup", async () => {
  await running();
  await act(async () => { editor().dispatch({ selection: { anchor: 11 } }); });
  await key("F1");
  await vi.waitFor(() => expect(root.querySelector(".ed-code-hover")).not.toBeNull(), slow);
  const card = root.querySelector(".ed-code-hover");
  expect(card?.querySelector(".ed-code-type")?.textContent).toBe("const greet: (s: string) => string");
  expect(card?.querySelector("b")).toBeNull();
  expect(card?.textContent).toContain("<b onclick=\"x\">hello</b>");
  expect([...(card?.querySelectorAll("a") ?? [])].map((a) => a.textContent)).toEqual(["docs"]);
  await key("Escape");
  expect(root.querySelector(".ed-code-hover")).toBeNull();
}, 20_000);

it("suggests from the program, brings the import along, and shows a call's parameters", async () => {
  await running();
  await type("gr", editor().state.doc.length);
  await act(async () => { startCompletion(editor()); });
  await vi.waitFor(() => expect(currentCompletions(editor().state).map((c) => c.label)).toEqual(["groupBy", "gridley"]), slow);
  await type("i");
  await vi.waitFor(() => expect(currentCompletions(editor().state).map((c) => c.label)).toEqual(["gridley"]), slow);
  await wait(200); // CodeMirror takes no key for a moment after the list moves
  await act(async () => { acceptCompletion(editor()); });
  await vi.waitFor(() => expect(editor().state.doc.toString()).toBe(`${MAIN.replace("{ greet }", "{ greet, gridley }")}gridley`), slow);
  await type("(");
  await vi.waitFor(() => expect(root.querySelector(".ed-code-call b")?.textContent).toBe("s: string"), slow);
  await wait(200); // the list's own Escape comes first while it is still being asked for
  await key("Escape");
  expect(root.querySelector(".ed-code-call")).toBeNull();
}, 20_000);

it("offers the install line when the program is not there, typed and not run", async () => {
  host.installed = { "typescript-language-server": null, vtsls: null };
  mocks.settings = { labsCode: true };
  await mount(); await open("main.ts");
  await press("Put it in Terminal");
  await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledWith({ intent: "open.terminal", data: { cwd: `${WORKSPACE}/`, command: "npm install -g typescript-language-server typescript", name: "Install for TypeScript and JavaScript" } }), slow);
  expect(mocks.openView).not.toHaveBeenCalled();
  expect(host.log).toEqual([]);
  // It has been installed meanwhile: coming back asks the first question.
  host.installed = { "typescript-language-server": "/x" };
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  await vi.waitFor(() => expect(root.querySelector(".ed-code-ask")?.textContent).toContain("Turn on code help for this folder?"), slow);
}, 20_000);

it("says why it did not start, and stops with the button, the switch and the workspace", async () => {
  host.refuse = { code: "conflict", message: "Too many helpers running (at most 4 per app, 16 in all). Stop one first." };
  mocks.settings = { labsCode: true };
  await mount(); await open("main.ts"); await press("Turn on");
  await vi.waitFor(() => expect(state()).toBe("Code help: stopped"), slow);
  await act(async () => { root.querySelector<HTMLElement>(".ed-code-state")?.click(); });
  expect(document.querySelector(".ed-code-panel")?.textContent).toContain("Mini runs four of these programs");
  host.refuse = undefined;
  await press("Restart");
  await vi.waitFor(() => expect(state()).toBe("Code help: ready"), slow);
  found(1, TWO);
  await vi.waitFor(() => expect(count()).toBe("2 problems"), slow);
  await flip(false);
  await vi.waitFor(() => expect(host.log).toEqual(["start typescript-language-server", "stop typescript-language-server"]), slow);
  expect(state()).toBeUndefined();
  expect(count()).toBeUndefined();
  expect(root.querySelector(".cm-problem, .cm-unused")).toBeNull();
  await flip(true); // the yes is still there
  await vi.waitFor(() => expect(state()).toBe("Code help: ready"), slow);
  await act(async () => { root.querySelector<HTMLElement>(".ed-code-state")?.click(); });
  await press("Turn off for this folder");
  await vi.waitFor(() => expect(host.log.at(-1)).toBe("stop typescript-language-server"), slow);
  expect(state()).toBeUndefined();
  expect(mocks.kv.get("editor.code-help.v1:ws-code:typescript")).toEqual({ yes: false });
}, 30_000);

it("asks again when the workspace has another folder than the one the yes was for", async () => {
  mocks.kv.set("editor.code-help.v1:ws-code:typescript", { yes: true, folder: "/w/other" });
  mocks.settings = { labsCode: true };
  await mount(); await open("main.ts");
  await vi.waitFor(() => expect(root.querySelector(".ed-code-ask")).not.toBeNull(), slow);
  expect(sent("initialize")).toEqual([]);
  expect(host.log).toEqual(["start typescript-language-server", "stop typescript-language-server"]);
}, 20_000);

it("beside Go to where a name is defined: with the key held the program's words are the only card, and F12 is still that lab's", async () => {
  vi.spyOn(EditorView.prototype, "posAtCoords").mockImplementation(() => 11);
  vi.spyOn(EditorView.prototype, "coordsAtPos").mockImplementation(() => null);
  const move = (more: MouseEventInit) => act(async () => { editor().contentDOM.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 5, clientY: 5, ...more })); });
  const held = async () => {
    await vi.waitFor(async () => { await move({ ctrlKey: true }); expect(root.querySelector(".cm-name-link")?.textContent).toBe("greet"); }, slow);
    const until = Date.now() + 2500;
    while (!root.querySelector(".ed-name-card") && Date.now() < until) await wait(50);
    const shown = !!root.querySelector(".ed-name-card");
    await move({});
    return shown;
  };
  mocks.colours = true;
  mocks.stat.mockImplementation(async (p: string) => ({ kind: "file", exists: p.replace(`${WORKSPACE}/`, "") in files, size: 1, mtime: 1 }));
  mocks.settings = { labsNames: true };
  await mount(); await open("main.ts");
  expect(await held()).toBe(true);
  mocks.settings = { labsNames: true, labsCode: true }; await emit("settings", mocks.settings);
  await press("Turn on"); await vi.waitFor(() => expect(state()).toBe("Code help: ready"), slow);
  expect(await held()).toBe(false);
  await act(async () => { editor().dispatch({ selection: { anchor: 11 } }); });
  await key("F12");
  await vi.waitFor(() => expect(root.querySelector('.tabs [data-on="true"]')?.getAttribute("title")).toBe("greet.ts"), slow);
}, 20_000);

it("More stays short with many labs on, and opens the rest in place", async () => {
  mocks.settings = { labsCode: true, labsNames: true, labsRun: true, labsFileParts: true, labsTwoFiles: true, labsParts: true, labsLines: true };
  await mount(); await open("main.ts"); await press("Not now");
  const rows = () => [...document.querySelectorAll('[role="menuitem"] .t')].map((e) => e.textContent);
  await act(async () => { root.querySelector<HTMLElement>("[aria-label='More']")?.click(); });
  const before = rows();
  expect(before).toContain("More…");
  expect(before).not.toContain("Turn on code help");
  await press("More…");
  expect(rows()).toEqual(expect.arrayContaining([...before.filter((r) => r !== "More…"), "Run…", "Turn on code help"]));
}, 20_000);

const ts = programAt("typescript-language-server");
it.skipIf(!ts)("works with the real TypeScript program: found, repaired, suggested and saved", async () => {
  project = projectWith({ "tsconfig.json": "{\"compilerOptions\":{\"strict\":true,\"target\":\"es2022\",\"module\":\"esnext\",\"moduleResolution\":\"bundler\"}}", "main.ts": MAIN, "greet.ts": "/** Says hello. */\nexport const greet = (s: string) => s;\nexport const goodbye = 1;\n" });
  const dir = project.root;
  mocks.list.mockImplementation(async (p: string) => (p === WORKSPACE ? readdirSync(dir).map((name) => ({ name, kind: "file", size: statSync(`${dir}/${name}`).size })) : []));
  mocks.read.mockImplementation(async (p: string) => readFileSync(p.replace(WORKSPACE, dir), "utf8"));
  host.root = dir;
  host.run = (_, args) => ({ transport: runProgram(ts ?? "", args, dir) });
  await running();
  await vi.waitFor(() => expect(count()).toBe("2 problems"), { timeout: 20_000 });
  expect(root.querySelector(".cm-unused")?.textContent).toBe("old");
  await key("F8"); await key("F8");
  await vi.waitFor(() => expect(button("Change to toFixed")).toBeTruthy(), slow);
  await key(".", { ctrlKey: true });
  await vi.waitFor(() => expect(count()).toBe("1 problem"), slow);
  await act(async () => { editor().dispatch({ selection: { anchor: 11 } }); });
  await key("F1");
  await vi.waitFor(() => expect(root.querySelector(".ed-code-hover")?.textContent).toContain("Says hello."), slow);
  await type("goodb", editor().state.doc.length);
  await act(async () => { startCompletion(editor()); });
  await vi.waitFor(() => expect(currentCompletions(editor().state).map((c) => c.label)).toContain("goodbye"), slow);
  await wait(200);
  await act(async () => { acceptCompletion(editor()); });
  await vi.waitFor(() => expect(editor().state.doc.toString()).toContain("import { goodbye, greet } from \"./greet\";"), slow);
  expect(editor().state.doc.toString().endsWith("goodbye")).toBe(true);
}, 60_000);
