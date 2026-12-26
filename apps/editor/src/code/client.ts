// Code help (Labs, `labsCode`): the client of one language program (LSP 3.17), without a view and without a language of its own.
// It keeps the program's copy of the open texts, asks its questions, and hands back plain shapes (types.ts, read.ts). Nothing it
// is sent can change a file: an edit is always an answer the caller decides about, and `workspace/applyEdit` is refused.
import { isRaw, pointsBack, type Raw, readChanges, readCompletions, readDiagnostic, readHover, readPlaces, readRange, readSignature, readTsMistakes, readTsWrites, readWords, readWorkspaceEdit, readWritten, writePos, writeRange } from "./read";
import { askAgain, connect, METHOD_NOT_FOUND, RpcError, type Transport } from "./rpc";
import { type LanguageServer, settingAt, withSetting } from "./servers";
import { type Moved, comparePos, lineStarts, moveRange, offsetAt, posAt, spliceOf } from "./text";
import type { AskOptions, CodeAbility, CodeClient, CodeStatus, Completion, Diagnostic, FileEvent, Fix, Place, Pos } from "./types";
import { absOf, folderOf, pathOfUri, uriOf } from "./uri";

export type { CodeClient, CodeStatus } from "./types";

export interface ClientOptions {
  transport: Transport;
  /** The workspace folder's absolute path. */
  root: string;
  server: LanguageServer;
  /** Marks of the projects known at the start (`crates/a/Cargo.toml`). */
  projects?: readonly string[];
  /** The program's last printed lines, for when it ends by itself. */
  logTail?: () => Promise<string>;
}

interface Doc { lang: string; text: string; starts: number[]; version: number; sent: boolean; /** The edits since each earlier version, so late words about it still find their place. */ moves: { version: number; move: Moved }[] }
/** What is known of a file: what the program said of its own accord, and what it answered when asked (`asks` in servers.ts). */
interface Known { told: Diagnostic[]; asked: Diagnostic[]; all: Diagnostic[] }

const ABILITY: Record<CodeAbility, string> = {
  hover: "hoverProvider", definition: "definitionProvider", typeDefinition: "typeDefinitionProvider", references: "referencesProvider", rename: "renameProvider", complete: "completionProvider",
  fixes: "codeActionProvider", format: "documentFormattingProvider", symbols: "documentSymbolProvider", signature: "signatureHelpProvider",
};
const WORDS = ["markdown", "plaintext"];
/** What this client can take. Only what is said here may be sent to it. */
const CAPABILITIES = {
  general: { positionEncodings: ["utf-16"] },
  window: { workDoneProgress: true, showMessage: { messageActionItem: { additionalPropertiesSupport: false } } },
  workspace: {
    configuration: true, workspaceFolders: true, applyEdit: false, workspaceEdit: { documentChanges: true }, didChangeConfiguration: { dynamicRegistration: true },
    // Said plainly to be no: the Editor sees only the folders it shows, so a program that can watch the rest of the project does that itself.
    didChangeWatchedFiles: { dynamicRegistration: false },
  },
  textDocument: {
    synchronization: { didSave: true },
    publishDiagnostics: { relatedInformation: true, versionSupport: true, tagSupport: { valueSet: [1, 2] }, codeDescriptionSupport: false, dataSupport: true },
    hover: { contentFormat: WORDS },
    definition: { linkSupport: true }, typeDefinition: { linkSupport: true }, references: {},
    rename: { prepareSupport: true, prepareSupportDefaultBehavior: 1 },
    formatting: {},
    codeAction: { codeActionLiteralSupport: { codeActionKind: { valueSet: ["quickfix"] } }, isPreferredSupport: true, disabledSupport: true, dataSupport: true, resolveSupport: { properties: ["edit"] } },
    completion: {
      contextSupport: true,
      completionItem: {
        snippetSupport: true, deprecatedSupport: true, preselectSupport: true, labelDetailsSupport: true, documentationFormat: WORDS, tagSupport: { valueSet: [1] },
        resolveSupport: { properties: ["documentation", "detail", "additionalTextEdits"] },
      },
      completionList: { itemDefaults: ["editRange", "insertTextFormat", "data"] },
    },
    signatureHelp: { contextSupport: false, signatureInformation: { documentationFormat: WORDS, parameterInformation: { labelOffsetSupport: true }, activeParameterSupport: true } },
  },
  experimental: { serverStatusNotification: true },
};
/** For a program that is asked for its mistakes (servers.ts `asks`): it then no longer tells them all by itself. */
const ASKED = { textDocument: { diagnostic: { dynamicRegistration: false, relatedDocumentSupport: false } }, workspace: { diagnostics: { refreshSupport: true } } };
const ASK_MS = 250;
/** Quiet between two parts of getting ready, before "ready" is said. */
const SETTLE_MS = 400;
/** What a TypeScript program lets its own questions be asked through: its mistakes in one answer, and which uses give a value. */
const TS_ASK = "typescript.tsserverRequest";
/** So many files are asked one by one which places in them give a name its value. */
const WRITES_IN = 24;
const MOVES_KEPT = 60, LOG_KEPT = 60;
const MOVED = "The text changed while the answer was on its way. Try again.";

export function createCodeClient({ transport, root, server, projects = [], logTail }: ClientOptions): CodeClient {
  const folder = folderOf(root), rpc = connect(transport);
  const docs = new Map<string, Doc>(), known = new Map<string, Known>();
  /** Each diagnostic as the program wrote it: it wants its own words back when it is asked for fixes. */
  const raw = new WeakMap<Diagnostic, Raw>();
  const heard = new Set<(path: string) => void>(), watching = new Set<(s: CodeStatus) => void>();
  const behind = new WeakMap<Completion, { path: string; raw: Raw }>();
  const lines: string[] = [];
  let status: CodeStatus = { phase: "starting" }, abilities: Raw = {}, sync = { kind: 1, openClose: true, save: false, saveText: false }, disposed = false;
  let marks = [...projects], settings: Record<string, unknown> = { ...server.settings };

  const uriFor = (path: string) => uriOf(absOf(folder, path));
  const setStatus = (next: CodeStatus) => { if (JSON.stringify(next) === JSON.stringify(status)) return; status = next; for (const fn of [...watching]) fn(status); };
  const say = (path: string) => { for (const fn of [...heard]) fn(path); };

  // ---------------------------------------------------------------- settings

  /** Projects below the folder are named; one that is the folder itself is what the program looks for anyway. */
  const linked = () => (marks.every((m) => !m.includes("/")) ? [] : marks.map((m) => absOf(folder, m)));
  const arrange = () => { if (server.projectsSetting) settings = withSetting({ ...server.settings }, server.projectsSetting, linked()); };
  const firstOptions = (): unknown => {
    const section = server.projectsSetting?.split(".")[0];
    return section && linked().length ? settingAt(settings, section) : server.init;
  };
  arrange();

  // ---------------------------------------------------------------- getting ready

  const works = new Map<unknown, { title: string; percent?: number }>();
  let settle: ReturnType<typeof setTimeout> | undefined, ownWord = false, wasReady = false, note: string | undefined;
  const readyNow = () => { if (!wasReady) for (const path of docs.keys()) askSoon(path); wasReady = true; setStatus({ phase: "ready", ...(note ? { note } : {}) }); };
  /** Work after the first "ready" (a check on save, one more file) is not said: the program answers meanwhile. */
  const progress = () => {
    if (wasReady || status.phase === "failed" || status.phase === "stopped" || !initialized) return;
    clearTimeout(settle);
    const now = [...works.values()].pop();
    if (now) setStatus({ phase: "loading", words: now.title, ...(now.percent !== undefined && (server.measured?.test(now.title) ?? true) ? { percent: now.percent } : {}) });
    else if (!ownWord) settle = setTimeout(readyNow, SETTLE_MS);
    else setStatus({ phase: "loading" });
  };
  const onProgress = (p: Raw) => {
    const v = isRaw(p.value) ? p.value : {};
    if (v.kind === "end") works.delete(p.token);
    else if (v.kind === "begin" || v.kind === "report") {
      const was = works.get(p.token);
      if (v.kind === "report" && !was) return;
      const percent = typeof v.percentage === "number" ? Math.max(0, Math.min(100, Math.round(v.percentage))) : was?.percent;
      works.set(p.token, { title: typeof v.title === "string" ? v.title : was?.title ?? "", ...(percent !== undefined ? { percent } : {}) });
    }
    progress();
  };
  const onServerStatus = (p: Raw) => {
    ownWord = true;
    note = p.health !== "ok" && typeof p.message === "string" && p.message.trim() ? p.message.trim() : undefined;
    if (p.quiescent === true || wasReady) { clearTimeout(settle); if (initialized && status.phase !== "failed" && status.phase !== "stopped") readyNow(); }
    else progress();
  };

  // ---------------------------------------------------------------- what the program says and asks

  /** The two lists as one. The same mistake found twice (by rust-analyzer and by rustc) is said once, in the fuller words. */
  const joined = (told: readonly Diagnostic[], asked: readonly Diagnostic[]): Diagnostic[] => {
    if (!told.length || !asked.length) return [...told, ...asked];
    const byPlace = new Map<string, Diagnostic>();
    for (const d of [...told, ...asked]) {
      const { from, to } = d.range, key = d.code === undefined ? `${byPlace.size}` : `${d.severity} ${d.code} ${from.line}:${from.col}-${to.line}:${to.col}`, had = byPlace.get(key);
      if (!had) { byPlace.set(key, d); continue; }
      const fuller = d.message.length > had.message.length ? d : had, other = fuller === d ? had : d;
      if (fuller.related || !other.related) { byPlace.set(key, fuller); continue; }
      const both = { ...fuller, related: other.related }, was = raw.get(fuller);
      if (was) raw.set(both, was);
      byPlace.set(key, both);
    }
    return [...byPlace.values()];
  };
  const learn = (path: string, now: Partial<Pick<Known, "told" | "asked">>) => {
    const had = known.get(path), told = now.told ?? had?.told ?? [], asked = now.asked ?? had?.asked ?? [];
    if (!told.length && !asked.length) { if (!known.delete(path)) return; }
    else known.set(path, { told, asked, all: joined(told, asked) });
    say(path);
  };
  /** A diagnostic after edits of its file: its own place, and the ones that belong to it there. */
  const carried = (path: string, d: Diagnostic, moves: readonly Moved[]): Diagnostic => ({
    ...d, range: moves.reduce(moveRange, d.range), ...(d.related ? { related: d.related.map((r) => (r.place.path === path ? { ...r, place: { ...r.place, range: moves.reduce(moveRange, r.place.range) } } : r)) } : {}),
  });
  const readAll = (path: string, items: readonly unknown[], moves: readonly Moved[]): Diagnostic[] => items.flatMap((x) => {
    const d = readDiagnostic(x, folder);
    // A place that belongs to a mistake in this file is said in that mistake's card.
    if (!d || pointsBack(folder, x)?.path === path) return [];
    const at = moves.length ? carried(path, d, moves) : d;
    raw.set(at, x as Raw);
    return [at];
  });
  const onDiagnosed = (p: Raw) => {
    const path = typeof p.uri === "string" ? pathOfUri(folder, p.uri) : null;
    if (path === null || !Array.isArray(p.diagnostics)) return;
    const doc = docs.get(path), version = typeof p.version === "number" ? p.version : doc?.version ?? 0;
    const moves = doc?.moves.filter((m) => m.version > version).map((m) => m.move) ?? [];
    if (doc && version < doc.version && moves.length < doc.version - version) return; // too old to place
    learn(path, { told: readAll(path, p.diagnostics, moves) });
  };
  const asking = new Map<string, ReturnType<typeof setTimeout>>();
  const askSoon = (path: string, wait = ASK_MS) => {
    if (!server.asks) return;
    clearTimeout(asking.get(path));
    asking.set(path, setTimeout(() => { asking.delete(path); void askMistakes(path); }, wait));
  };
  const askMistakes = async (path: string) => {
    const doc = docs.get(path);
    if (!doc?.sent || !abilities.diagnosticProvider || rpc.closed) return;
    const { version } = doc;
    try {
      const answer = await rpc.request("textDocument/diagnostic", { textDocument: { uri: uriFor(path) } }, { timeoutMs: 30_000 });
      // Changed since: that change has asked again.
      if (docs.get(path) === doc && doc.version === version && isRaw(answer) && Array.isArray(answer.items)) learn(path, { asked: readAll(path, answer.items, []) });
    } catch { if (docs.get(path) === doc && doc.version === version && !rpc.closed) askSoon(path, 1000); }
  };
  rpc.onNotify((method, params) => {
    const p = isRaw(params) ? params : {};
    if (method === "textDocument/publishDiagnostics") onDiagnosed(p);
    else if (method === "$/progress") onProgress(p);
    else if (method === "experimental/serverStatus") onServerStatus(p);
    else if ((method === "window/logMessage" || method === "window/showMessage") && typeof p.message === "string") { lines.push(...p.message.split("\n").slice(-20)); lines.splice(0, lines.length - LOG_KEPT); }
  });
  rpc.onRequest((method, params) => {
    const p = isRaw(params) ? params : {};
    switch (method) {
      case "workspace/configuration": return (Array.isArray(p.items) ? p.items : []).map((i) => settingAt(settings, isRaw(i) && typeof i.section === "string" ? i.section : undefined) ?? null);
      case "workspace/workspaceFolders": return [workspaceFolder];
      // Nothing is asked of the person for a program: no choice is the answer. Its words are kept with the log.
      case "window/showMessageRequest": if (typeof p.message === "string") lines.push(p.message); return null;
      case "workspace/applyEdit": return { applied: false, failureReason: "Mini changes a file only when the person asks for it." };
      case "client/registerCapability": case "client/unregisterCapability": case "window/workDoneProgress/create":
      case "workspace/semanticTokens/refresh": case "workspace/inlayHint/refresh": case "workspace/codeLens/refresh": return null;
      case "workspace/diagnostic/refresh": for (const path of docs.keys()) askSoon(path); return null;
      case "window/showDocument": return { success: false };
      default: throw new RpcError(METHOD_NOT_FOUND, "Not supported");
    }
  });
  rpc.onClose(() => {
    clearTimeout(settle);
    if (disposed || status.phase === "failed") return;
    void fail("The program stopped by itself.");
  });
  const fail = async (message: string) => {
    setStatus({ phase: "failed", message, logTail: lines.slice(-20).join("\n") });
    const tail = await logTail?.().catch(() => "");
    if (tail && !disposed) setStatus({ phase: "failed", message, logTail: tail });
  };

  // ---------------------------------------------------------------- the open texts

  const sendOpen = (path: string, doc: Doc) => {
    doc.sent = true;
    if (sync.openClose) rpc.notify("textDocument/didOpen", { textDocument: { uri: uriFor(path), languageId: doc.lang, version: doc.version, text: doc.text } });
    askSoon(path);
  };
  const change = (path: string, next: string) => {
    const doc = docs.get(path), splice = doc && spliceOf(doc.text, next);
    if (!doc || !splice) return;
    const range = { from: posAt(doc.starts, splice.from), to: posAt(doc.starts, splice.to) };
    doc.text = next; doc.starts = lineStarts(next); doc.version++;
    const move: Moved = { ...range, end: posAt(doc.starts, splice.from + splice.insert.length) };
    doc.moves.push({ version: doc.version, move });
    if (doc.moves.length > MOVES_KEPT) doc.moves.shift();
    const had = known.get(path);
    if (had) {
      const along = (list: readonly Diagnostic[]) => list.map((d) => { const at = carried(path, d, [move]), was = raw.get(d); if (was) raw.set(at, was); return at; });
      const told = along(had.told), asked = along(had.asked);
      known.set(path, { told, asked, all: joined(told, asked) });
    }
    askSoon(path);
    if (!doc.sent || !sync.kind) return;
    rpc.notify("textDocument/didChange", { textDocument: { uri: uriFor(path), version: doc.version }, contentChanges: [sync.kind === 2 ? { range: writeRange(range), text: splice.insert } : { text: next }] });
  };

  // ---------------------------------------------------------------- starting

  const workspaceFolder = { uri: folder.uri, name: folder.abs.slice(folder.abs.lastIndexOf("/") + 1) || folder.abs };
  let initialized = false;
  const started = (async () => {
    const init = firstOptions();
    const answer = await rpc.request("initialize", {
      processId: null, clientInfo: { name: "Mini Editor" }, rootUri: folder.uri, rootPath: folder.abs, workspaceFolders: [workspaceFolder], capabilities: server.asks ? { ...CAPABILITIES, textDocument: { ...CAPABILITIES.textDocument, ...ASKED.textDocument }, workspace: { ...CAPABILITIES.workspace, ...ASKED.workspace } } : CAPABILITIES, ...(init ? { initializationOptions: init } : {}),
    }, { timeoutMs: server.startMs ?? 30_000 });
    abilities = isRaw(answer) && isRaw(answer.capabilities) ? answer.capabilities : {};
    const s = abilities.textDocumentSync;
    if (typeof s === "number") sync = { kind: s, openClose: true, save: true, saveText: false };
    else if (isRaw(s)) sync = { kind: typeof s.change === "number" ? s.change : 0, openClose: s.openClose === true, save: !!s.save, saveText: isRaw(s.save) && s.save.includeText === true };
    rpc.notify("initialized", {});
    rpc.notify("workspace/didChangeConfiguration", { settings });
    initialized = true;
    for (const [path, doc] of docs) sendOpen(path, doc);
    progress();
  })();
  started.catch((e: unknown) => { if (!disposed && status.phase !== "failed") void fail(e instanceof RpcError && e.code > 0 || e instanceof RpcError && e.code <= -32000 ? e.message : "The program did not get ready."); rpc.close(); });

  // ---------------------------------------------------------------- questions

  const provider = (what: CodeAbility): unknown => abilities[ABILITY[what]];
  const can = (what: CodeAbility): boolean => initialized && !rpc.closed && !!provider(what);
  const option = (what: CodeAbility, key: string): unknown => { const p = provider(what); return isRaw(p) ? p[key] : undefined; };
  const signs = (what: CodeAbility, key: string): string[] => { const v = option(what, key); return Array.isArray(v) ? v.filter((c): c is string => typeof c === "string" && c.length > 0) : []; };

  /** Ask about an open text. `undefined` when it changed before the answer came, unless `late` says that is for the caller to see to. */
  const ask = async (what: CodeAbility, method: string, path: string, params: Raw, o: AskOptions & { timeoutMs?: number; late?: boolean } = {}): Promise<unknown> => {
    await started.catch(() => { throw new RpcError(-3, "The program is not running."); });
    const doc = docs.get(path);
    if (!can(what) || !doc) return undefined;
    const version = doc.version, still = () => docs.get(path) === doc && doc.version === version;
    for (let turn = 0; ; turn++) {
      try {
        const answer = await rpc.request(method, { textDocument: { uri: uriFor(path) }, ...params }, { ...(o.signal ? { signal: o.signal } : {}), ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}) });
        return o.late || still() ? answer : undefined;
      } catch (e) {
        if (!askAgain(e) || turn >= 3 || !still()) { if (askAgain(e)) return undefined; throw e; }
        await new Promise((r) => { setTimeout(r, 120 * (turn + 1)); });
        if (!still() || o.signal?.aborted) return undefined;
      }
    }
  };
  const at = (pos: Pos): Raw => ({ position: writePos(pos) });
  /** A question whose failure is the same as no answer: the person did not ask for it in so many words, or "nothing found" is true enough. */
  const quiet = (work: Promise<unknown>): Promise<unknown> => work.catch(() => undefined);
  const places = async (what: CodeAbility, method: string, path: string, pos: Pos, o?: AskOptions, more: Raw = {}): Promise<Place[]> => readPlaces(folder, await ask(what, method, path, { ...at(pos), ...more }, { ...o, timeoutMs: 30_000 }));
  const wordAt = (doc: Doc, pos: Pos) => {
    const from = doc.starts[pos.line] ?? 0, next = doc.starts[pos.line + 1], line = doc.text.slice(from, next === undefined ? undefined : next - 1);
    for (const m of line.matchAll(/[\p{L}\p{N}_$]+/gu)) if (m.index <= pos.col && pos.col <= m.index + m[0].length) return { range: { from: { line: pos.line, col: m.index }, to: { line: pos.line, col: m.index + m[0].length } }, name: m[0] };
    return null;
  };

  const asksTs = (): boolean => { const p = abilities.executeCommandProvider; return isRaw(p) && Array.isArray(p.commands) && p.commands.includes(TS_ASK); };
  const askTs = (command: string, args: Raw, options: { timeoutMs: number; signal?: AbortSignal }) => rpc.request("workspace/executeCommand", { command: TS_ASK, arguments: [command, args] }, options);

  const client: CodeClient = {
    get status() { return status; },
    onStatus(fn) { watching.add(fn); return () => { watching.delete(fn); }; },
    can,
    get triggers() { return { complete: signs("complete", "triggerCharacters"), signature: [...signs("signature", "triggerCharacters"), ...signs("signature", "retriggerCharacters")] }; },
    log: () => [...lines],

    open(path, lang, text) {
      if (docs.has(path)) { change(path, text); return; }
      const doc: Doc = { lang, text, starts: lineStarts(text), version: 1, sent: false, moves: [] };
      docs.set(path, doc);
      if (initialized) sendOpen(path, doc);
    },
    change,
    saved(path) {
      const doc = docs.get(path);
      if (doc?.sent && sync.save) rpc.notify("textDocument/didSave", { textDocument: { uri: uriFor(path) }, ...(sync.saveText ? { text: doc.text } : {}) });
    },
    close(path) {
      const doc = docs.get(path);
      if (!docs.delete(path)) return;
      clearTimeout(asking.get(path));
      asking.delete(path);
      learn(path, { asked: [] });
      if (doc?.sent && sync.openClose) rpc.notify("textDocument/didClose", { textDocument: { uri: uriFor(path) } });
    },
    isOpen: (path) => docs.has(path),
    filesChanged(events: readonly FileEvent[]) {
      const changes = events.map((e) => ({ uri: uriFor(e.path), type: e.kind === "created" ? 1 : e.kind === "modified" ? 2 : 3 }));
      if (!initialized || !changes.length) return;
      rpc.notify("workspace/didChangeWatchedFiles", { changes });
      const [open] = docs.keys();
      if (server.looksOnSave && open) client.saved(open);
      for (const path of docs.keys()) askSoon(path);
    },
    setProjects(next) {
      const sorted = [...new Set(next)].sort();
      if (sorted.join("\n") === [...marks].sort().join("\n")) return;
      const was = JSON.stringify(linked());
      marks = sorted;
      if (!server.projectsSetting || JSON.stringify(linked()) === was) return;
      arrange();
      if (initialized) rpc.notify("workspace/didChangeConfiguration", { settings });
    },

    diagnostics: (path) => known.get(path)?.all ?? [],
    onDiagnostics(fn) { heard.add(fn); return () => { heard.delete(fn); }; },

    hover: async (path, pos, o) => readHover(await quiet(ask("hover", "textDocument/hover", path, at(pos), o))),
    definition: (path, pos, o) => places("definition", "textDocument/definition", path, pos, o),
    typeDefinition: (path, pos, o) => places("typeDefinition", "textDocument/typeDefinition", path, pos, o),
    references: (path, pos, o) => places("references", "textDocument/references", path, pos, o, { context: { includeDeclaration: true } }),
    async prepareRename(path, pos, o) {
      await started.catch(() => {});
      const doc = docs.get(path);
      if (!doc || !can("rename")) return null;
      if (option("rename", "prepareProvider") !== true) return wordAt(doc, pos);
      const answer = await quiet(ask("rename", "textDocument/prepareRename", path, at(pos), o));
      if (!isRaw(answer)) return null;
      if (answer.defaultBehavior === true) return wordAt(doc, pos);
      const range = readRange(answer.range) ?? readRange(answer);
      if (!range) return null;
      return { range, name: typeof answer.placeholder === "string" && answer.placeholder ? answer.placeholder : doc.text.slice(offsetAt(doc.text, doc.starts, range.from), offsetAt(doc.text, doc.starts, range.to)) };
    },
    async rename(path, pos, name, o) {
      const answer = await ask("rename", "textDocument/rename", path, { ...at(pos), newName: name }, { ...o, timeoutMs: 60_000 });
      if (answer === undefined) throw new Error(can("rename") ? MOVED : "Code help can't rename here.");
      return readWorkspaceEdit(folder, answer);
    },
    complete: async (path, pos, trigger, o) => (await client.completeList(path, pos, trigger, o)).items,
    async completeList(path, pos, trigger, o) {
      const context = trigger && signs("complete", "triggerCharacters").includes(trigger) ? { triggerKind: 2, triggerCharacter: trigger } : { triggerKind: 1 };
      // Typing on while the list comes is the usual case, and the list is still right for the word it began at.
      return readCompletions(await quiet(ask("complete", "textDocument/completion", path, { ...at(pos), context }, { ...o, late: true })), (item, raw) => { behind.set(item, { path, raw }); }, server.far);
    },
    async completionMore(item, o) {
      const from = behind.get(item), have = { ...(item.detail ? { detail: item.detail } : {}), ...(item.docs ? { docs: item.docs } : {}), also: item.also ?? [] };
      if (!from || option("complete", "resolveProvider") !== true || rpc.closed) return have;
      const answer = await quiet(rpc.request("completionItem/resolve", from.raw, { timeoutMs: 5_000, ...(o?.signal ? { signal: o.signal } : {}) }));
      if (!isRaw(answer)) return have;
      const docsNow = readWords(typeof answer.documentation === "string" ? { kind: "markdown", value: answer.documentation } : answer.documentation), also = readChanges(answer.additionalTextEdits);
      return { ...have, ...(typeof answer.detail === "string" && answer.detail ? { detail: answer.detail } : {}), ...(docsNow.length ? { docs: docsNow } : {}), also: also.length ? also : have.also };
    },
    signature: async (path, pos, o) => readSignature(await quiet(ask("signature", "textDocument/signatureHelp", path, at(pos), { ...o, late: true }))),
    async fixes(path, range, diagnostics, o) {
      const about = diagnostics.map((d) => ({ ...(raw.get(d) ?? { message: d.message, ...(d.code ? { code: d.code } : {}), ...(d.source ? { source: d.source } : {}), severity: d.severity === "error" ? 1 : d.severity === "warning" ? 2 : 4 }), range: writeRange(d.range) }));
      const answer = await quiet(ask("fixes", "textDocument/codeAction", path, { range: writeRange(range), context: { diagnostics: about, only: ["quickfix"], triggerKind: 1 } }, o));
      const out: Fix[] = [];
      for (const a of Array.isArray(answer) ? answer : []) {
        if (!isRaw(a) || typeof a.title !== "string" || a.disabled || (typeof a.kind === "string" && !/^quickfix(\.|$)/.test(a.kind))) continue;
        let edit: unknown = a.edit;
        if (!edit && a.data !== undefined && option("fixes", "resolveProvider") === true) {
          const whole = await quiet(rpc.request("codeAction/resolve", a, { timeoutMs: 5_000, ...(o?.signal ? { signal: o.signal } : {}) }));
          edit = isRaw(whole) ? whole.edit : undefined;
        }
        // A fix that is a command of the program's own (install a package, say) is not offered: what it would do can't be shown.
        const { files, left } = readWorkspaceEdit(folder, edit);
        if (files.length && !left.length) out.push({ title: a.title, files, preferred: a.isPreferred === true });
      }
      return out.sort((a, b) => Number(b.preferred) - Number(a.preferred));
    },
    async format(path, options, o) {
      const answer = await ask("format", "textDocument/formatting", path, { options: { ...options, trimTrailingWhitespace: true } }, { ...o, timeoutMs: 20_000 });
      if (answer === undefined) throw new Error(can("format") ? MOVED : "Code help can't tidy up this file.");
      return readChanges(answer).sort((a, b) => comparePos(a.range.from, b.range.from));
    },
    async mistakes(path, o) {
      const doc = docs.get(path), options = { timeoutMs: 15_000, ...(o?.signal ? { signal: o.signal } : {}) };
      if (!doc?.sent || rpc.closed) return null;
      if (asksTs()) {
        const said = await Promise.all(["syntacticDiagnosticsSync", "semanticDiagnosticsSync"].map(async (command) => readTsMistakes(await quiet(askTs(command, { file: absOf(folder, path), includeLinePosition: true }, options)))));
        return said.some((s) => !s) ? null : said.flatMap((s) => s ?? []);
      }
      for (let turn = 0; ; turn++) {
        try {
          const answer = await rpc.request("textDocument/diagnostic", { textDocument: { uri: uriFor(path) } }, options);
          return isRaw(answer) && Array.isArray(answer.items) ? answer.items.flatMap((x) => readDiagnostic(x) ?? []) : null;
        } catch (e) {
          if (!askAgain(e) || turn >= 3) return null;
          await new Promise((r) => { setTimeout(r, 120 * (turn + 1)); });
        }
      }
    },
    async writes(path, pos, places, o) {
      const options = { timeoutMs: 5_000, ...(o?.signal ? { signal: o.signal } : {}) };
      if (rpc.closed) return [];
      if (asksTs()) return readTsWrites(folder, await quiet(askTs("references", { file: absOf(folder, path), line: pos.line + 1, offset: pos.col + 1 }, options)));
      if (!abilities.documentHighlightProvider) return [];
      const first = new Map<string, Place>();
      for (const p of places) if (p.path !== null && !first.has(p.path) && first.size < WRITES_IN) first.set(p.path, p);
      return (await Promise.all([...first].map(async ([file, p]) => readWritten(await quiet(rpc.request("textDocument/documentHighlight", { textDocument: { uri: uriFor(file) }, ...at(p.range.from) }, options))).map((range) => ({ path: file, abs: absOf(folder, file), range }))))).flat();
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      for (const timer of asking.values()) clearTimeout(timer);
      clearTimeout(settle);
      if (!rpc.closed && initialized) await quiet(rpc.request("shutdown", null, { timeoutMs: 1_500 }));
      rpc.notify("exit");
      setStatus({ phase: "stopped" });
      rpc.close();
      heard.clear(); watching.clear(); docs.clear(); known.clear();
    },
  };
  return client;
}
