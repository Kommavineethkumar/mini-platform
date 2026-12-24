// @vitest-environment happy-dom
// Run and fix (Labs, `labsRun`) through the app: off, a run that fails and one that passes, the marks, F8 across files and beside
// the problems lab, asking the agent, saving first, and the switch flipped or the workspace changed in the middle.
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
/** Pick `name` from the list and let Terminal start it. */
const run = async (name = "test") => {
  await key("F9", { shiftKey: true });
  await vi.waitFor(() => expect($(".run-res")).not.toBeNull(), slow);
  await act(async () => { [...root.querySelectorAll<HTMLElement>(".run-res")].find((r) => r.querySelector(".n")?.textContent === name)?.click(); });
  await say("task.run", { started: true, sessionId: "pty_1", mark: "0:1", cwd: "/w", shellIntegration: true, reused: false });
};
const status = () => $(".status .ed-run")?.textContent;
const marked = () => [...root.querySelectorAll(".cm-lineNumbers .cm-run-line")].map((e) => e.textContent);
const saidHere = () => $(".ed-run-says p")?.textContent;
const FAILED = "a.js:2:7: error: wrong name\nb.js:1:1: error: first\nb.js:3:1: warning: third";

beforeEach(() => {
  mocks.heard.clear(); mocks.asks.length = 0; mocks.kv.clear(); mocks.terminal = true; mocks.context.workspace = "ws-run"; mocks.sent.mockClear(); mocks.toast.mockClear();
  vi.spyOn(EditorView.prototype, "focus").mockImplementation(() => {});
  FILES = { "package.json": '{ "scripts": { "test": "node --test" } }', "a.js": "const a = 1;\nconst b = 2;\nconst c = 3;\n", "b.js": "one();\ntwo();\nthree();\n", "bad.json": '{\n  "x": 1\n  "y": 2\n}\n' };
  const path = (p: string) => p.replace(WORKSPACE, "").replace(/^\//, "");
  mocks.list.mockImplementation(async (p: string) => (path(p) ? [] : Object.keys(FILES).map((name) => ({ name, kind: "file" }))));
  mocks.stat.mockImplementation(async (p: string) => ({ kind: "file", size: 1, mtime: 1, exists: path(p) in FILES }));
  mocks.read.mockImplementation(async (p: string) => { const t = FILES[path(p)]; if (t === undefined) throw Object.assign(new Error("gone"), { code: "not_found" }); return t; });
  mocks.write.mockImplementation(async (p: string, text: string) => { FILES[path(p)] = text; });
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

it("off: no button, and the keys are left alone", async () => {
  await mount({}); await open("a.js");
  for (const k of ["F8", "F9"]) expect((await key(k)).defaultPrevented).toBe(false);
  expect($(".ed-run, .run-pick, .run-panel")).toBeNull();
  expect(mocks.asks).toHaveLength(0);
});

it("a run that fails marks the lines, F8 goes through both files, and one that passes takes the marks away", async () => {
  await mount(); await open("a.js");
  expect(status()).toBe("Run…");
  await run();
  expect(asked("task.run")[0]?.input).toEqual({ command: "npm run test", cwd: WORKSPACE });
  expect(status()).toMatch(/^Running “test”, \d s$/);
  await say("task.follow", ended(1, FAILED));
  expect(status()).toBe("Failed: 2 errors");
  expect([...root.querySelectorAll('.status [role="status"]')].map((e) => e.textContent?.trim())).toContain("“test” failed: 2 errors");
  expect([...root.querySelectorAll(".run-row .m")].map((e) => e.textContent)).toEqual(["wrong name", "first", "third"]);
  expect(marked()).toEqual(["2"]);
  await key("F8");
  expect(saidHere()).toBe("wrong name");
  await key("F8");
  await vi.waitFor(() => expect(front()).toBe("b.js"), slow); await settle();
  expect(saidHere()).toBe("first");
  expect(marked()).toEqual(["1", "3"]);
  await open("a.js");
  expect([saidHere(), marked()]).toEqual([undefined, ["2"]]); // what was open over a file goes when the file does
  await open("b.js");
  await act(async () => { editor().dispatch({ selection: { anchor: 0 } }); });
  await key("F8");
  expect(saidHere()).toBe("first");
  await key("F8");
  expect(saidHere()).toBe("third");
  await key("F8", { shiftKey: true });
  expect(saidHere()).toBe("first");
  await key("F8", { shiftKey: true });
  await vi.waitFor(() => expect(front()).toBe("a.js"), slow);
  await key("F9");
  await say("task.run", { started: true, sessionId: "pty_1", mark: "1:1", cwd: "/w", shellIntegration: true, reused: true });
  expect(marked()).toEqual(["2"]); // still there while it runs
  await say("task.follow", ended(0));
  expect(status()).toMatch(/^Passed/);
  expect(marked()).toEqual([]);
}, 20_000);

it("Stop and Run again leave the keyboard where the run is told", async () => {
  await mount(); await open("a.js"); await run();
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  // As a browser does: a control that goes, or is turned off, loses the keyboard (happy-dom leaves it on one that is off).
  const press = async (b: HTMLButtonElement | undefined) => {
    if (!b) throw new Error("nothing to press");
    await act(async () => { b.focus(); b.click(); });
    if (b.disabled) { b.removeAttribute("disabled"); b.blur(); b.setAttribute("disabled", ""); }
    await settle();
  };
  await press($(".ed-run-stop") as HTMLButtonElement);
  expect($(".ed-run-stop")).toBeNull();
  await say("task.follow", ended(130));
  expect(document.activeElement).toBe($(".status .ed-run"));
  await act(async () => { ($(".status .ed-run") as HTMLButtonElement).click(); });
  await vi.waitFor(() => expect($(".run-panel")).not.toBeNull(), slow);
  await press([...root.querySelectorAll<HTMLButtonElement>(".run-acts button")].find((b) => b.textContent === "Run again"));
  await say("task.run", { started: true, sessionId: "pty_1", mark: "1:1", cwd: "/w", shellIntegration: true, reused: true });
  expect(document.activeElement?.closest(".run-acts")).not.toBeNull();
}, 20_000);

it("the marks move with the text, and with a file read again from the disk; what was typed during the run is counted", async () => {
  await mount(); await open("a.js"); await run();
  const v = editor();
  await act(async () => { v.dispatch({ changes: { from: 0, insert: "// new\n" } }); });
  await say("task.follow", ended(1, FAILED));
  expect(marked()).toEqual(["3"]);
  await act(async () => { v.dispatch({ changes: { from: 0, insert: "// more\n" } }); });
  expect(marked()).toEqual(["4"]);
  await act(async () => { v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: "const b = 2;\nx\n" } }); });
  expect(marked()).toEqual(["1"]);
  await act(async () => { v.dispatch({ changes: { from: 0, to: 13 } }); });
  expect(marked()).toEqual([]); // its line is gone
}, 20_000);

it("F8 pressed in Changes is not taken by a run's errors, which lie under it", async () => {
  await mount(); await open("a.js"); await run(); await say("task.follow", ended(1, FAILED));
  const changes = document.createElement("div"); changes.className = "ed-commit"; root.append(changes);
  const e = new KeyboardEvent("keydown", { key: "F8", bubbles: true, cancelable: true });
  await act(async () => { changes.dispatchEvent(e); }); await settle();
  expect([e.defaultPrevented, saidHere()]).toEqual([false, undefined]);
  changes.remove(); await key("F8");
  expect(saidHere()).toBe("wrong name");
});

it("an error's words, open at its line, go when Changes comes over the text", async () => {
  await mount({ labsRun: true, labsCommit: true }); await open("a.js"); await run(); await say("task.follow", ended(1, FAILED));
  await key("F8");
  expect(saidHere()).toBe("wrong name");
  await key("C", { code: "KeyC", altKey: true, shiftKey: true });
  await vi.waitFor(() => expect($(".ed-commit")).not.toBeNull(), slow);
  await settle();
  expect(saidHere()).toBeUndefined();
});

it("F8 walks through the problems of the file's own text and the ones of the run in one order", async () => {
  await mount({ labsRun: true, labsProblems: true }); await open("bad.json");
  await vi.waitFor(() => expect($(".ed-problems-count")).not.toBeNull(), slow);
  await run();
  await say("task.follow", ended(1, "bad.json:4:1: error: last\na.js:1:1: error: other"));
  await act(async () => { editor().dispatch({ selection: { anchor: 0 } }); });
  await key("F8");
  expect($(".ed-problem p")?.textContent).toMatch(/comma missing/);
  expect(saidHere()).toBeUndefined();
  await key("F8");
  expect(saidHere()).toBe("last");
  await key("F8");
  await vi.waitFor(() => expect(front()).toBe("a.js"), slow);
}, 20_000);

it("asks the agent with the lines, the place it stands at now and what was said", async () => {
  await mount(); await open("a.js"); await run(); await say("task.follow", ended(1, FAILED));
  await act(async () => { editor().dispatch({ changes: { from: 0, insert: "// new\n" } }); });
  await act(async () => { $('.run-panel button[aria-label="Ask the agent to fix line 2"]')?.click(); }); await settle();
  await vi.waitFor(() => expect(mocks.sent).toHaveBeenCalled(), slow);
  const sent = mocks.sent.mock.calls[0]?.[0] as { intent: string; data: { prompt: string; attachments: { title: string; text: string }[] } };
  expect(sent.intent).toBe("ask.agent");
  expect(sent.data.prompt).toMatch(/^Fix the error that `npm run test` reports at line 3 of `a.js`\./);
  expect(sent.data.attachments[0]?.text).toContain("// new\nconst a = 1;");
  expect(sent.data.attachments[1]).toMatchObject({ title: "What npm run test said", text: expect.stringContaining("wrong name") });
}, 20_000);

it("saves the open files first; one that changed on disk is asked about and never written over", async () => {
  await mount(); await open("a.js"); await open("b.js");
  await act(async () => { editor().dispatch({ changes: { from: 0, insert: "zero();\n" } }); });
  await open("a.js");
  await act(async () => { editor().dispatch({ changes: { from: 0, insert: "// mine\n" } }); });
  FILES["a.js"] = "theirs\n";
  await key("F9", { shiftKey: true });
  await vi.waitFor(() => expect($(".run-res")).not.toBeNull(), slow);
  await act(async () => { $(".run-res")?.click(); });
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
  await vi.waitFor(() => expect(dialog()?.textContent).toContain("Run “test” without your latest changes?"), slow);
  expect(dialog()?.textContent).toContain("a.js could not be saved");
  expect(FILES["b.js"]).toBe("zero();\none();\ntwo();\nthree();\n");
  expect(FILES["a.js"]).toBe("theirs\n");
  expect(asked("task.run")).toHaveLength(0);
  await act(async () => { [...(dialog()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Run anyway")?.click(); }); await settle();
  expect(asked("task.run")).toHaveLength(1);
}, 20_000);

it("the list to pick from can be used over Changes too", async () => {
  await mount({ labsRun: true, labsCommit: true }); await open("a.js");
  await key("C", { code: "KeyC", altKey: true, shiftKey: true });
  await vi.waitFor(() => expect($(".ed-commit")).not.toBeNull(), slow);
  await key("F9", { shiftKey: true });
  await vi.waitFor(() => expect($(".run-pick input")).not.toBeNull(), slow);
  // What Changes covers takes no key and no press.
  expect([!!$(".run-pick")?.closest("[inert]"), document.activeElement]).toEqual([false, $(".run-pick input")]);
  await key("C", { code: "KeyC", altKey: true, shiftKey: true }); await key("C", { code: "KeyC", altKey: true, shiftKey: true });
  await vi.waitFor(() => expect($(".ed-commit")).not.toBeNull(), slow);
  expect(!!$(".run-pick")?.closest("[inert]")).toBe(false); // it was there first
});

it("results that Changes covers are not reached with Tab; their line in the status bar goes to them", async () => {
  await mount({ labsRun: true, labsCommit: true }); await open("a.js"); await run(); await say("task.follow", ended(1, FAILED));
  await vi.waitFor(() => expect($(".run-panel")).not.toBeNull(), slow);
  await key("C", { code: "KeyC", altKey: true, shiftKey: true });
  await vi.waitFor(() => expect($(".ed-commit")).not.toBeNull(), slow);
  expect([$(".run-panel"), $(".status .ed-run")?.getAttribute("aria-expanded")]).toEqual([null, "false"]);
  await act(async () => { $<HTMLElement>(".status .ed-run")?.click(); });
  await vi.waitFor(() => expect($(".run-panel")).not.toBeNull(), slow);
  expect($(".ed-commit")).toBeNull();
});

it("typed lines run as they are; Terminal missing is said before anything runs", async () => {
  await mount(); await open("a.js");
  await key("F9");
  await vi.waitFor(() => expect($(".run-res")).not.toBeNull(), slow); // nothing was run yet, so F9 shows the list
  const field = $(".run-pick input") as HTMLInputElement;
  await act(async () => { field.value = "ls -la"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await settle();
  expect(asked("task.run")[0]?.input).toMatchObject({ command: "ls -la" });
  mocks.terminal = false;
  await key("F9", { shiftKey: true });
  await vi.waitFor(() => expect($(".run-pick")?.textContent).toContain("Terminal is not installed, or it is turned off."), slow);
  expect($(".run-res")).toBeNull();
  await act(async () => { [...root.querySelectorAll<HTMLElement>(".run-pick button")].find((b) => b.textContent === "Open Library")?.click(); });
  expect(JSON.stringify(mocks.openView.mock.calls[0])).toContain("dev.mini.terminal");
}, 20_000);

it("runs again after a save only when ticked", async () => {
  await mount(); await open("a.js"); await run(); await say("task.follow", ended(1, FAILED));
  const save = async (text: string) => { await act(async () => { editor().dispatch({ changes: { from: 0, insert: text } }); }); await key("s", { ctrlKey: true }); await act(async () => { await new Promise((r) => { setTimeout(r, 600); }); }); };
  await save("// 1\n");
  expect(asked("task.run")).toHaveLength(1);
  await act(async () => { $('.run-panel input[type="checkbox"]')?.click(); });
  await save("// 2\n");
  expect(asked("task.run")).toHaveLength(2);
  expect(asked("task.run")[1]?.input).toMatchObject({ onlyThere: true, sessionId: "pty_1" });
}, 20_000);

it("switched off or taken to another workspace, nothing stays and a late answer changes nothing", async () => {
  await mount(); await open("a.js"); await run(); await say("task.follow", ended(1, FAILED));
  expect(marked()).toEqual(["2"]);
  mocks.settings = {}; await fire("settings", {});
  expect($(".ed-run, .run-panel, .cm-run-line")).toBeNull();
  mocks.settings = { labsRun: true }; await fire("settings", mocks.settings);
  expect(status()).toBe("Run…");
  await run();
  mocks.context.workspace = "ws-other"; await fire("context", { workspace: "ws-other" });
  await say("task.follow", ended(1, FAILED));
  expect(status()).toBe("Run…");
  expect($(".run-panel")).toBeNull();
}, 20_000);
