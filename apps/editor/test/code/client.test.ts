// Code help: the client against a pretend program, for what a real one can't be made to do on demand.
import { afterEach, expect, it, vi } from "vitest";
import { createCodeClient } from "../../src/code/client";
import { connect, RpcError, type Transport } from "../../src/code/rpc";
import { languageId, type LanguageServer, projectOf, serverFor, SERVERS, settingAt, withSetting } from "../../src/code/servers";
import { applyChanges, lineStarts, moveRange, posAt, spliceOf } from "../../src/code/text";
import { absOfUri, folderOf, pathOfUri, uriOf } from "../../src/code/uri";
import type { Json } from "./host";
import type { FileChanges } from "../../src/code/types";

type Message = { id?: number; method?: string; params?: Json; result?: Json; error?: Json };
/** A program under the test's hand: `answers` by method, everything it was sent in `got`. */
function pretend(answers: Record<string, (params: Json) => unknown> = {}, capabilities: Record<string, unknown> = {}) {
  const got: Message[] = [];
  let hear = (_: string) => {}, gone = () => {};
  const say = (m: Message) => hear(JSON.stringify({ jsonrpc: "2.0", ...m }));
  const all: Record<string, (params: Json) => unknown> = { initialize: () => ({ capabilities: { textDocumentSync: 2, hoverProvider: true, completionProvider: { triggerCharacters: ["."], resolveProvider: true }, renameProvider: true, codeActionProvider: true, documentFormattingProvider: true, ...capabilities } }), shutdown: () => null, ...answers };
  const transport: Transport = {
    send: (body) => {
      const m = JSON.parse(body) as Message;
      got.push(m);
      const answer = m.method && m.id !== undefined ? all[m.method] : undefined;
      if (answer) queueMicrotask(() => { try { const result = answer(m.params); if (result !== undefined) say({ id: m.id, result }); } catch (e) { say({ id: m.id, error: { code: (e as RpcError).code, message: (e as Error).message } }); } });
    },
    onMessage: (fn) => { hear = fn; }, onClose: (fn) => { gone = fn; }, close: () => {},
  };
  return { transport, got, say, end: () => gone(), sent: (method: string) => got.filter((m) => m.method === method).map((m) => m.params) };
}
const [TS, RUST] = SERVERS as [LanguageServer, LanguageServer];
const start = (program: ReturnType<typeof pretend>, more: object = {}) => createCodeClient({ transport: program.transport, root: "/w/app", server: TS, ...more });
const settled = () => vi.waitFor(() => {});
const range = (l1: number, c1: number, l2: number, c2: number) => ({ start: { line: l1, character: c1 }, end: { line: l2, character: c2 } });
afterEach(() => { vi.useRealTimers(); });

it("sends one small change, in UTF-16 columns, and never half a character", async () => {
  const p = pretend(), c = start(p);
  c.open("a.ts", "typescript", "let a = '😀';\nlet b = 1;\n");
  await vi.waitFor(() => expect(p.sent("textDocument/didOpen")).toHaveLength(1));
  c.change("a.ts", "let a = '😁x';\nlet b = 1;\n");
  expect(p.sent("textDocument/didChange")).toEqual([{ textDocument: { uri: "file:///w/app/a.ts", version: 2 }, contentChanges: [{ range: range(0, 9, 0, 11), text: "😁x" }] }]);
  c.change("a.ts", "let a = '😁x';\nlet b = 1;\n");
  expect(p.sent("textDocument/didChange")).toHaveLength(1);
});

it("sends the whole text when that is what the program takes, and the latest text when it was typed before the program was ready", async () => {
  const p = pretend({}, { textDocumentSync: { openClose: true, change: 1, save: { includeText: true } } }), c = start(p);
  c.open("a.ts", "typescript", "1");
  c.change("a.ts", "12");
  await vi.waitFor(() => expect(p.sent("textDocument/didOpen")[0]?.textDocument).toMatchObject({ text: "12", languageId: "typescript" }));
  c.change("a.ts", "123"); c.saved("a.ts"); c.close("a.ts");
  expect(p.sent("textDocument/didChange")[0].contentChanges).toEqual([{ text: "123" }]);
  expect(p.sent("textDocument/didSave")[0].text).toBe("123");
  expect(p.sent("textDocument/didClose")).toHaveLength(1);
});

it("drops an answer about a text that changed meanwhile; a rename says so", async () => {
  const p = pretend({ "textDocument/hover": () => undefined }), c = start(p);
  c.open("a.ts", "typescript", "abc");
  const hover = c.hover("a.ts", { line: 0, col: 1 }), rename = c.rename("a.ts", { line: 0, col: 1 }, "x");
  rename.catch(() => {});
  await vi.waitFor(() => expect(p.got.filter((m) => m.method?.startsWith("textDocument/hover") || m.method === "textDocument/rename")).toHaveLength(2));
  c.change("a.ts", "abcd");
  for (const m of p.got) if (m.method === "textDocument/hover") p.say({ id: m.id, result: { contents: "old" } }); else if (m.method === "textDocument/rename") p.say({ id: m.id, result: { changes: {} } });
  expect(await hover).toBeNull();
  await expect(rename).rejects.toThrow("The text changed");
});

it("asks once more when the program had something newer to do", async () => {
  let turns = 0;
  const p = pretend({ "textDocument/hover": () => { if (++turns < 3) throw new RpcError(-32801, "content modified"); return { contents: { kind: "plaintext", value: "yes" } }; } }), c = start(p);
  c.open("a.ts", "typescript", "abc");
  expect(await c.hover("a.ts", { line: 0, col: 1 })).toEqual({ parts: [{ kind: "text", text: "yes" }] });
});

it("moves what is known along with edits, and places late words about an older text", async () => {
  const p = pretend(), c = start(p), heard = vi.fn();
  c.onDiagnostics(heard);
  c.open("a.ts", "typescript", "one\ntwo\nthree\n");
  await vi.waitFor(() => expect(p.sent("textDocument/didOpen")).toHaveLength(1));
  p.say({ method: "textDocument/publishDiagnostics", params: { uri: "file:///w/app/a.ts", version: 1, diagnostics: [{ range: range(2, 0, 2, 5), severity: 1, message: "bad", code: 7 }] } });
  expect(heard).toHaveBeenCalledWith("a.ts");
  c.change("a.ts", "one\nand\ntwo\nthree\n");
  expect(c.diagnostics("a.ts")[0]?.range).toEqual({ from: { line: 3, col: 0 }, to: { line: 3, col: 5 } });
  p.say({ method: "textDocument/publishDiagnostics", params: { uri: "file:///w/app/a.ts", version: 1, diagnostics: [{ range: range(1, 0, 1, 3), severity: 2, message: "late" }] } });
  expect(c.diagnostics("a.ts")).toEqual([{ range: { from: { line: 2, col: 0 }, to: { line: 2, col: 3 } }, severity: "warning", message: "late" }]);
  p.say({ method: "textDocument/publishDiagnostics", params: { uri: "file:///elsewhere/a.ts", diagnostics: [] } });
  p.say({ method: "textDocument/publishDiagnostics", params: { uri: "file:///w/app/a.ts", diagnostics: [] } });
  expect(c.diagnostics("a.ts")).toEqual([]);
});

it("answers what the program asks, and refuses to be told to change files", async () => {
  const p = pretend(), c = start(p, { server: RUST, projects: ["crates/a/Cargo.toml"] });
  await vi.waitFor(() => expect(p.sent("initialized")).toHaveLength(1));
  expect(p.sent("initialize")[0].initializationOptions).toMatchObject({ linkedProjects: ["/w/app/crates/a/Cargo.toml"], cargo: { extraEnv: { CARGO_NET_OFFLINE: "true" } } });
  p.say({ id: 90, method: "workspace/configuration", params: { items: [{ section: "rust-analyzer.linkedProjects" }, { section: "nothing.here" }] } });
  p.say({ id: 91, method: "client/registerCapability", params: { registrations: [] } });
  p.say({ id: 92, method: "workspace/applyEdit", params: { edit: { changes: {} } } });
  p.say({ id: 93, method: "window/showMessageRequest", params: { message: "Install it?", actions: [{ title: "Yes" }] } });
  p.say({ id: 94, method: "window/workDoneProgress/create", params: { token: 1 } });
  p.say({ id: 95, method: "something/else", params: {} });
  await settled();
  const answers = Object.fromEntries(p.got.filter((m) => !m.method).map((m) => [m.id, m.error?.code ?? m.result]));
  expect(answers).toMatchObject({ 90: [["/w/app/crates/a/Cargo.toml"], null], 91: null, 92: { applied: false }, 93: null, 94: null, 95: -32601 });
  expect(c.log()).toContain("Install it?");
  c.setProjects(["crates/a/Cargo.toml", "tools/b/Cargo.toml"]);
  expect(p.sent("workspace/didChangeConfiguration").at(-1).settings["rust-analyzer"].linkedProjects).toEqual(["/w/app/crates/a/Cargo.toml", "/w/app/tools/b/Cargo.toml"]);
  c.filesChanged([{ path: "src/x y.rs", kind: "removed" }]);
  expect(p.sent("workspace/didChangeWatchedFiles")).toEqual([{ changes: [{ uri: "file:///w/app/src/x%20y.rs", type: 3 }] }]);
});

it("says how far it is, and ready only once the work is over", async () => {
  vi.useFakeTimers();
  const p = pretend(), c = start(p), said: string[] = [];
  c.onStatus((s) => { said.push(s.phase === "loading" ? `loading ${s.percent ?? "?"}` : s.phase); });
  await vi.advanceTimersByTimeAsync(10);
  const work = (token: string, value: object) => p.say({ method: "$/progress", params: { token, value } });
  work("a", { kind: "begin", title: "Fetching" }); work("a", { kind: "end" });
  await vi.advanceTimersByTimeAsync(100);
  work("b", { kind: "begin", title: "Indexing", percentage: 0 }); work("b", { kind: "report", percentage: 40.4 }); work("b", { kind: "end" });
  await vi.advanceTimersByTimeAsync(1000);
  work("c", { kind: "begin", title: "Checking" });
  expect(said).toEqual(["loading ?", "loading 0", "loading 40", "ready"]);
  p.end();
  await vi.advanceTimersByTimeAsync(1);
  expect(c.status).toMatchObject({ phase: "failed", message: "The program stopped by itself." });
});

it("keeps fixes that are plain edits, the preferred one first, and leaves out commands and file moves", async () => {
  const edit = (uri: string) => ({ changes: { [uri]: [{ range: range(0, 0, 0, 1), newText: "b" }] } });
  const p = pretend({ "textDocument/codeAction": () => [
    { title: "Other", kind: "quickfix", edit: edit("file:///w/app/a.ts") }, { title: "Best", kind: "quickfix", isPreferred: true, edit: edit("file:///w/app/a.ts") },
    { title: "Install a package", command: { command: "npm", title: "" } }, { title: "Outside", kind: "quickfix", edit: edit("file:///other/a.ts") },
    { title: "Big change", kind: "refactor", edit: edit("file:///w/app/a.ts") }, { title: "New file", kind: "quickfix", edit: { documentChanges: [{ kind: "create", uri: "file:///w/app/n.ts" }, { textDocument: { uri: "file:///w/app/a.ts" }, edits: [{ range: range(0, 0, 0, 1), newText: "b" }] }] } },
  ] }), c = start(p);
  c.open("a.ts", "typescript", "abc");
  const at = { from: { line: 0, col: 0 }, to: { line: 0, col: 1 } };
  expect((await c.fixes("a.ts", at, [{ range: at, severity: "error", message: "bad" }])).map((f) => f.title)).toEqual(["Best", "Other"]);
  expect(p.sent("textDocument/codeAction")[0].context.diagnostics).toEqual([{ message: "bad", severity: 1, range: range(0, 0, 0, 1) }]);
});

it("names what a rename leaves", async () => {
  const p = pretend({ "textDocument/rename": () => ({ documentChanges: [
    { textDocument: { uri: "file:///w/app/a.ts", version: 1 }, edits: [{ range: range(0, 0, 0, 1), newText: "b" }] },
    { textDocument: { uri: "file:///usr/lib/x.ts", version: null }, edits: [{ range: range(0, 0, 0, 1), newText: "b" }] },
    { kind: "rename", oldUri: "file:///w/app/old.ts", newUri: "file:///w/app/new.ts" },
  ] }) }), c = start(p);
  c.open("a.ts", "typescript", "abc");
  expect(await c.rename("a.ts", { line: 0, col: 0 }, "b")).toEqual({ files: [{ path: "a.ts", changes: [{ range: { from: { line: 0, col: 0 }, to: { line: 0, col: 1 } }, text: "b" }] }] satisfies FileChanges[], left: ["/usr/lib/x.ts", "new.ts"] });
  expect(await c.prepareRename("a.ts", { line: 0, col: 1 })).toEqual({ range: { from: { line: 0, col: 0 }, to: { line: 0, col: 3 } }, name: "abc" });
});

it("gives up on a slow answer or one no longer wanted, and tells the program", async () => {
  vi.useFakeTimers();
  const p = pretend(), rpc = connect(p.transport, 50), stop = new AbortController();
  const slow = rpc.request("a", {}), dropped = rpc.request("b", {}, { signal: stop.signal });
  const ends = Promise.allSettled([slow, dropped]);
  stop.abort();
  await vi.advanceTimersByTimeAsync(60);
  expect((await ends).map((r) => r.status === "rejected" && (r.reason as RpcError).code)).toEqual([-1, -2]);
  expect(p.sent("$/cancelRequest")).toEqual([{ id: 2 }, { id: 1 }]);
  p.say({ id: 1, result: "late" });
  const left = rpc.request("c", {});
  p.end();
  await expect(left).rejects.toThrow("stopped");
});

it("reads addresses on every system, and nothing outside the folder is inside it", () => {
  const mac = folderOf("/Users/pat/My app/"), win = folderOf("C:\\Users\\Pat\\app"), share = folderOf("\\\\box\\work\\app");
  expect(uriOf("/Users/pat/My app/a#b.ts")).toBe("file:///Users/pat/My%20app/a%23b.ts");
  expect(pathOfUri(mac, "file:///Users/pat/My%20app/src/a.ts")).toBe("src/a.ts");
  expect(pathOfUri(mac, "file:///Users/pat/My%20app2/a.ts")).toBeNull();
  expect(pathOfUri(mac, "file:///Users/pat/My%20app/../x.ts")).toBeNull();
  expect(win.uri).toBe("file:///C:/Users/Pat/app");
  expect(pathOfUri(win, "file:///c%3A/users/pat/app/Src/a.ts")).toBe("Src/a.ts");
  expect(share.uri).toBe("file://box/work/app");
  expect(pathOfUri(share, "file://box/work/app/a.ts")).toBe("a.ts");
  // A Mac or Linux takes a backslash in a name.
  expect([uriOf("/Users/pat/My app/a\\b.ts"), pathOfUri(mac, "file:///Users/pat/My%20app/a%5Cb.ts")]).toEqual(["file:///Users/pat/My%20app/a%5Cb.ts", "a\\b.ts"]);
  expect(absOfUri("zipfile:///x.zip/a.ts")).toBe("zipfile:///x.zip/a.ts");
});

it("knows the program and the project of a file", async () => {
  expect([serverFor("a/b.TSX")?.id, serverFor("go.mod")?.id, serverFor("x.mod"), serverFor("notes.md"), serverFor("Makefile")]).toEqual(["typescript", "go", null, null, null]);
  expect(languageId(TS, "a/b.tsx")).toBe("typescriptreact");
  const files: Record<string, string> = { "crates/a/Cargo.toml": "[package]", "crates/Cargo.toml": "[package]", "Cargo.toml": "[workspace]\nmembers = []", "web/tsconfig.json": "{}", "package.json": "{}" };
  const read = async (path: string) => files[path] ?? null;
  expect(await projectOf(RUST, "crates/a/src/lib.rs", read)).toEqual({ dir: "", mark: "Cargo.toml" });
  delete files["Cargo.toml"];
  expect(await projectOf(RUST, "crates/a/src/lib.rs", read)).toEqual({ dir: "crates/a", mark: "Cargo.toml" });
  expect(await projectOf(TS, "web/src/a.ts", read)).toEqual({ dir: "web", mark: "tsconfig.json" });
  expect(await projectOf(RUST, "x.rs", read)).toBeNull();
  expect(settingAt(withSetting({ a: { b: 1 } }, "a.c.d", 2), "a")).toEqual({ b: 1, c: { d: 2 } });
});

it("works out places, and refuses changes that overlap", () => {
  const a = "one\ntwo\n", s = spliceOf("aXXb", "aXb");
  expect(posAt(lineStarts(a), 5)).toEqual({ line: 1, col: 1 });
  expect(s && s.to - s.from - s.insert.length).toBe(1);
  expect(spliceOf("a😀", "a😁")).toEqual({ from: 1, to: 3, insert: "😁" });
  const pos = (line: number, col: number) => ({ line, col });
  expect(moveRange({ from: pos(3, 2), to: pos(3, 4) }, { from: pos(1, 0), to: pos(3, 1), end: pos(1, 5) })).toEqual({ from: pos(1, 6), to: pos(1, 8) });
  expect(applyChanges(a, [{ range: { from: pos(1, 0), to: pos(1, 3) }, text: "2" }, { range: { from: pos(0, 0), to: pos(0, 0) }, text: "// \n" }])).toBe("// \none\n2\n");
  expect(() => applyChanges(a, [{ range: { from: pos(0, 0), to: pos(0, 3) }, text: "" }, { range: { from: pos(0, 1), to: pos(0, 2) }, text: "" }])).toThrow();
});

it("asks rust-analyzer for its mistakes after each edit, and says one found twice once", async () => {
  let items: object[] = [{ range: range(0, 1, 0, 2), severity: 1, code: "E0308", source: "rust-analyzer", message: "expected i32" }];
  const p = pretend({ "textDocument/diagnostic": () => ({ kind: "full", items }) }, { diagnosticProvider: {} }), c = start(p, { server: RUST });
  c.open("a.rs", "rust", "abc");
  await vi.waitFor(() => expect(c.diagnostics("a.rs")).toHaveLength(1));
  p.say({ method: "textDocument/publishDiagnostics", params: { uri: "file:///w/app/a.rs", version: 1, diagnostics: [{ range: range(0, 1, 0, 2), severity: 1, code: "E0308", source: "rustc", message: "mismatched types\nexpected `i32`" }, { range: range(0, 0, 0, 1), severity: 2, code: "dead_code", message: "never used" }] } });
  expect(c.diagnostics("a.rs").map((d) => d.source ?? d.code)).toEqual(["rustc", "dead_code"]);
  items = [];
  c.change("a.rs", "xabc");
  expect(c.diagnostics("a.rs")).toHaveLength(2);
  await vi.waitFor(() => expect(p.sent("textDocument/diagnostic")).toHaveLength(2));
  p.say({ method: "textDocument/publishDiagnostics", params: { uri: "file:///w/app/a.rs", version: 2, diagnostics: [] } });
  await vi.waitFor(() => expect(c.diagnostics("a.rs")).toEqual([]));
  await c.dispose();
});
