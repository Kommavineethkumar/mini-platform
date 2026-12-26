// Code help: a program's life and the texts it is given, without a screen; and the small pure parts beside it.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { snippet } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { ConsentStore, readConsent } from "../../src/code/consent";
import { askProblemIntent } from "../../src/code/askProblem";
import { CodeEngine, type DocView, IDLE_STOP_MS } from "../../src/code/engine";
import type { Launch, Programs } from "../../src/code/programs";
import { snippetFrom } from "../../src/code/snippet";
import { carry } from "../../src/code/text";
import { counted, LINE_QUIET_MS, type Problem, settledOnly } from "../../src/problems/list";
import { type Json, pretendProgram } from "./host";

type Got = { command: string; method: string; params: Json };
let got: Got[], log: string[], ends: (() => void)[], launch: Launch, places: Record<string, string | null>, kv: Map<string, unknown>, docs: Map<string, { text: Text; saved: Text; dirty: boolean }>, front: string | null, files: Record<string, string>;
const programs: Programs = {
  find: async () => new Map(Object.entries(places)),
  launch: (id, { command }) => {
    const mine: { method: string; params: Json }[] = [];
    const { transport } = pretendProgram((method, params) => { got.push({ command, method, params }); return method === "initialize" ? { capabilities: { textDocumentSync: { openClose: true, change: 2, save: true } } } : null; }, mine);
    return {
      start: async () => { log.push(`start ${id.replace(/-[^-]*$/, "")}`); return launch; },
      transport: { ...transport, onClose: (fn) => { ends.push(fn); } }, logTail: async () => "last words", stop: async () => { log.push(`stop ${command}`); },
    };
  },
};
const make = (workspace = () => "ws") => new CodeEngine({
  programs, consent: new ConsentStore({ get: async (k) => kv.get(k), set: async (k, v) => { kv.set(k, v); }, delete: async (k) => { kv.delete(k); } }), workspace,
  view: () => (front ? { state: { doc: docs.get(front)?.text } } as unknown as EditorView : null), read: async (p) => files[p] ?? null, onLink: () => {},
});
const put = (path: string, text: string, dirty = false) => { const t = Text.of(text.split("\n")); docs.set(path, { text: t, saved: dirty ? docs.get(path)?.saved ?? Text.of([""]) : t, dirty }); };
const views = (): DocView[] => [...docs].map(([path, d]) => ({ path, dirty: d.dirty, text: () => docs.get(path)?.text, saved: () => docs.get(path)?.saved }));
const go = async (e: CodeEngine, path: string | null, visible = true) => { front = path; e.follow(path, views(), visible); await vi.advanceTimersByTimeAsync(600); };
const sent = (method: string) => got.filter((g) => g.method === method).map((g) => g.params);
const yes = (id: string) => kv.set(`editor.code-help.v1:ws:${id}`, { yes: true });

beforeEach(() => {
  vi.useFakeTimers();
  got = []; log = []; ends = []; launch = { ok: true, root: "/w" }; places = { "typescript-language-server": null, vtsls: "/x/vtsls", "rust-analyzer": "/x/ra" }; kv = new Map(); docs = new Map(); front = null; files = {};
});
afterEach(() => { vi.useRealTimers(); });

it("starts only after a yes, with the first program that is there, and gives it the unsaved texts too", async () => {
  put("a.ts", "one"); put("b.ts", "two", true); put("c.ts", "three"); put("notes.md", "x");
  const e = make();
  await go(e, "notes.md");
  expect(e.state()).toMatchObject({ language: null, question: null });
  await go(e, "a.ts");
  expect(e.state().question).toMatchObject({ kind: "start", command: "vtsls" });
  expect(log).toEqual([]);
  await e.answer(true); await vi.advanceTimersByTimeAsync(600);
  expect(log).toEqual(["start code-typescript"]);
  expect(e.state().status).toEqual({ phase: "ready" });
  expect(sent("textDocument/didOpen").map((p) => [p.textDocument.uri, p.textDocument.text])).toEqual([["file:///w/a.ts", "one"], ["file:///w/b.ts", "two"]]);
  // Typing is sent a moment later; a save as a save; a closed tab is closed.
  put("a.ts", "one!", true); e.edited(); e.edited();
  await vi.advanceTimersByTimeAsync(250);
  expect(sent("textDocument/didChange")).toHaveLength(1);
  put("a.ts", "one!"); await go(e, "a.ts");
  expect(sent("textDocument/didSave")).toEqual([{ textDocument: { uri: "file:///w/a.ts" } }]);
  docs.delete("b.ts"); await go(e, "a.ts");
  expect(sent("textDocument/didClose")).toEqual([{ textDocument: { uri: "file:///w/b.ts" } }]);
  e.watched("src", [{ name: "new.ts", kind: "created" }]);
  expect(sent("workspace/didChangeWatchedFiles")).toEqual([{ changes: [{ uri: "file:///w/src/new.ts", type: 1 }] }]);
});

it("ends a program nobody has a file for, hidden panes too, and starts it again on return", async () => {
  put("a.ts", "one"); put("b.rs", "two"); yes("typescript"); yes("rust");
  const e = make();
  await go(e, "a.ts"); await go(e, "b.rs");
  expect(log).toEqual(["start code-typescript", "start code-rust"]);
  await vi.advanceTimersByTimeAsync(IDLE_STOP_MS - 5000);
  await go(e, "a.ts"); // back in time
  await vi.advanceTimersByTimeAsync(IDLE_STOP_MS + 1000);
  expect(log.slice(2)).toEqual(["stop rust-analyzer"]);
  await go(e, "a.ts", false);
  await vi.advanceTimersByTimeAsync(IDLE_STOP_MS + 3000);
  expect(log.slice(3)).toEqual(["stop vtsls"]);
  await go(e, "a.ts");
  expect(log.slice(4)).toEqual(["start code-typescript"]);
  expect(e.state().question).toBeNull();
  e.leave(); await vi.advanceTimersByTimeAsync(2000);
  expect(log.slice(5)).toEqual(["stop vtsls"]);
});

it("starts a program that stops by itself again, once, then says so", async () => {
  put("a.ts", "one"); yes("typescript");
  const e = make();
  await go(e, "a.ts");
  ends[0]?.(); await vi.advanceTimersByTimeAsync(2500);
  expect(log.filter((l) => l.startsWith("start"))).toHaveLength(2);
  expect(e.state().status?.phase).toBe("ready");
  ends[1]?.(); await vi.advanceTimersByTimeAsync(2500);
  expect(e.state().status).toEqual({ phase: "failed", message: "The program stopped by itself.", logTail: "last words" });
  await e.restart(); await vi.advanceTimersByTimeAsync(2500);
  expect(e.state().status?.phase).toBe("ready");
});

it("takes rustup's stand-in for a program that is not there, and names crates below the folder", async () => {
  put("tools/x/src/main.rs", "fn main() {}"); yes("rust"); files["tools/x/Cargo.toml"] = "[package]";
  const e = make();
  launch = { ok: false, missing: false, message: "rust-analyzer stopped as soon as it started.", logTail: "error: Unknown binary 'rust-analyzer' in official toolchain 'stable'." };
  await go(e, "tools/x/src/main.rs");
  expect(e.state()).toMatchObject({ question: { kind: "missing", install: "rustup component add rust-analyzer" }, status: null });
  launch = { ok: true, root: "/w" };
  e.lookAgain(); await vi.advanceTimersByTimeAsync(600);
  expect(sent("initialize")[0].initializationOptions.linkedProjects).toEqual(["/w/tools/x/Cargo.toml"]);
  expect(e.state().question).toBeNull();
});

it("forgets everything of a workspace that is left while a program starts", async () => {
  put("a.ts", "one"); yes("typescript");
  let ws = "ws";
  const e = make(() => ws);
  front = "a.ts"; e.follow("a.ts", views(), true);
  e.leave(); ws = "other"; docs.clear();
  await vi.advanceTimersByTimeAsync(3000);
  expect(got).toEqual([]);
  expect(e.state()).toMatchObject({ language: null, question: null, status: null });
});

it("reads a stored answer with care", () => {
  expect([readConsent(undefined), readConsent("yes"), readConsent({ yes: "true" }), readConsent({ yes: true, folder: 3 }), readConsent({ yes: false })]).toEqual([null, null, null, { yes: true }, { yes: false }]);
});

it("turns the protocol's snippets into CodeMirror's", () => {
  const typed = (source: string) => {
    let state = EditorState.create({ doc: "x" });
    snippet(snippetFrom(source))({ state, dispatch: (tr) => { state = tr.state; } }, null, 0, 1);
    return [state.doc.toString(), state.selection.main.from, state.selection.main.to];
  };
  expect(typed("into()$0")).toEqual(["into()", 6, 6]);
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a snippet as a language program writes it
  expect(typed("push(${1:value})$0")).toEqual(["push(value)", 5, 10]);
  expect(typed("if $1 {\n\t$0\n}")).toEqual(["if  {\n  \n}", 3, 3]);
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a snippet as a language program writes it
  expect(typed("say(\"\\${a}\", ${1|one,two|})")).toEqual(["say(\"${a}\", one)", 12, 15]);
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a snippet as a language program writes it
  expect(typed("for ${1:(${2:k}, v)} in ${TM_SELECTED_TEXT:it} {}")).toEqual(["for (k, v) in it {}", 4, 10]);
  expect(typed("cost $5")).toEqual(["cost ", 5, 5]);
  expect(typed("a $ b")).toEqual(["a $ b", 5, 5]);
});

it("carries an import past what was typed meanwhile, and drops one that was typed over", () => {
  const edits = [{ from: 3, to: 3, insert: "X" }, { from: 12, to: 14, insert: "Y" }];
  expect(carry(edits, "0123456789abcdef", "0123456_789abcdef")).toEqual([edits[0], { from: 13, to: 15, insert: "Y" }]);
  expect(carry(edits, "0123456789abcdef", "0123456789ab__ef")).toEqual([edits[0]]);
  expect(carry(edits, "same", "same")).toEqual(edits);
});

it("waits with a new problem on the line being written, and counts no hints", () => {
  const p = (from: number, words: string, more: Partial<Problem> = {}): Problem => ({ from, to: from + 2, words, program: true, ...more });
  const list = [p(0, "far"), p(10, "new here"), p(12, "known here"), p(14, "own", { program: undefined })], line = { from: 9, to: 20 };
  expect(settledOnly(list, [p(11, "known here")], line, 700)).toEqual({ list: [list[0], list[2], list[3]], held: true });
  expect(settledOnly(list, [], line, LINE_QUIET_MS)).toEqual({ list, held: false });
  expect(counted([p(0, "a", { grade: "hint" }), p(0, "b", { grade: "warning" }), p(0, "c")]).map((x) => x.words)).toEqual(["b", "c"]);
});

it("hands a problem over with its code and its exact words", () => {
  const { data } = askProblemIntent("fix", { path: "a.ts", startLine: 1, endLine: 2, code: "let a = `x`;\n```", lang: "ts", line: 2, message: "Bad ``` thing", name: "ts 1" });
  expect(data.prompt).toContain("Fix the problem at line 2 of `a.ts`");
  expect(data.attachments.map((a) => a.title)).toEqual(["a.ts:1–2", "Message at a.ts:2"]);
  expect(data.attachments[1]?.text).toBe("ts 1\n````\nBad ``` thing\n````");
});
