// Code help (Labs, `labsCode`), the Editor's half without a screen: which program the file in front needs, the question before the
// first one starts, its life while it is of use, the open texts it is given, and its answers in the text's own places. One engine
// for a pane; it loads with the first code file while the lab is on. docs/design/code-help.md.
import type { EditorState, Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { basename, extname } from "../paths";
import { type Change, MARKS_MAX, type Note, type Offer, type Problem } from "../problems/list";
import { AROUND, type ProblemAt } from "./askProblem";
import { type CodeClient, createCodeClient } from "./client";
import type { CodeText } from "./codeField";
import type { ConsentStore } from "./consent";
import type { Program, Programs } from "./programs";
import { type Command, languageId, type LanguageServer, projectOf, type Runs, serverFor } from "./servers";
import type { CodeStatus, Diagnostic, FileEvent, Pos, Range, TextChange } from "./types";
import { fixName, isAll, tidyParts, tidyType } from "./tidy";
import { plainWords } from "./words";

export interface DocView { path: string; dirty: boolean; text(): Text | undefined; saved(): Text | undefined }
export interface EngineDeps {
  programs: Programs;
  consent: ConsentStore;
  workspace(): string;
  /** The view, while the file in front is in it. */
  view(): EditorView | null;
  /** The text of a file in the folder, or null when it is not there. */
  read(path: string): Promise<string | null>;
  onLink(href: string): void;
}

/** The question above the text. */
export type Question =
  | { kind: "start"; language: string; command: string; runs: Runs }
  | { kind: "missing"; language: string; command: string; install: string };
/** What the screen shows about the file in front. */
export interface CodeState {
  /** The language of the file in front, when there is a program for it. */
  language: string | null;
  question: Question | null;
  /** The person said not now, or turned it off, in this folder. */
  off: boolean;
  status: CodeStatus | null;
  command: string | null;
  where: string | null;
  /** For a screen reader: what was asked for from the keyboard. */
  said: string;
}
export const NOTHING: CodeState = { language: null, question: null, off: false, status: null, command: null, where: null, said: "" };

/** With no matching file in front this long, a program is ended; it starts again when one is. */
export const IDLE_STOP_MS = 5 * 60_000;
/** A program that stops by itself is started again quietly, but not twice within this long. */
const RESTART_AFTER_MS = 3 * 60_000;
/** Quiet time after a key before the program is given the text (a question gives it at once). */
const SEND_MS = 200;

/** Marks held still are let go this long after the program has the real texts back. */
const HOLD_MS = 1_500;

/** A program whose answers can be asked for by name (names/), about the file in front. */
export interface Exact {
  client: CodeClient; path: string; view: EditorView;
  /** The program's own name, for the words that say where an answer is from; and its id in servers.ts. */
  program: string; server: string;
  /** The protocol's name for a file's language, or null for a file this program does not read. */
  lang(path: string): string | null;
  /** The program has this file from the Editor itself, so whoever gave it to try something out does not close it. */
  owns(path: string): boolean;
  /** Keep the marks in the text still; call the answer when done. */
  hold(): () => void;
}

interface Run {
  server: LanguageServer; command: Command; where: string | null; program: Program; client: CodeClient | null; status: CodeStatus;
  docs: Map<string, { text: Text; saved: Text | undefined }>; marks: Map<string, string>; wasReady: boolean; idle?: ReturnType<typeof setTimeout>;
}

export class CodeEngine implements CodeText {
  private readonly runs = new Map<string, Run>();
  private readonly questions = new Map<string, Question>();
  private readonly offs = new Set<string>();
  private readonly restarted = new Map<string, number>();
  private readonly starting = new Set<string>();
  private readonly states = new Set<() => void>();
  private readonly found = new Set<() => void>();
  private docs: readonly DocView[] = [];
  private front: string | null = null;
  private visible = true;
  /** Counts what makes work begun earlier no longer wanted: another workspace, or the end. */
  private turn = 0;
  private sending: ReturnType<typeof setTimeout> | undefined;
  private places: ReadonlyMap<string, string | null> | null = null;
  private now: CodeState = NOTHING;
  private said = "";

  constructor(private readonly deps: EngineDeps) {}

  // ---------------------------------------------------------------- what the screen shows

  state = (): CodeState => this.now;
  subscribe = (fn: () => void): (() => void) => { this.states.add(fn); return () => { this.states.delete(fn); }; };
  /** Heard when there is something new to say about the file in front. */
  onFound = (fn: () => void): (() => void) => { this.found.add(fn); return () => { this.found.delete(fn); }; };

  private get server(): LanguageServer | null { return this.front ? serverFor(this.front) : null; }
  private get run(): Run | undefined { const s = this.server; return s ? this.runs.get(s.id) : undefined; }
  /** A program watches the file in front. */
  get watches(): boolean { const r = this.run; return !!r?.client && !!this.front && r.client.isOpen(this.front) && r.status.phase !== "failed"; }

  private emit(): void {
    const server = this.server, run = this.run, id = server?.id ?? "";
    const next: CodeState = {
      language: server?.language ?? null, question: run ? null : this.questions.get(id) ?? null, off: !run && this.offs.has(id),
      status: run?.status ?? null, command: run?.command.command ?? null, where: run?.where ?? null, said: this.said,
    };
    if (JSON.stringify(next) === JSON.stringify(this.now)) return;
    this.now = next;
    for (const fn of [...this.states]) fn();
  }

  // ---------------------------------------------------------------- the file in front

  /** The open files and the one in front, as they are now. Called whenever any of it changes. */
  follow(front: string | null, docs: readonly DocView[], visible: boolean): void {
    if (front !== this.front) this.said = "";
    this.front = front; this.docs = docs; this.visible = visible;
    const server = visible ? this.server : null;
    for (const [id, run] of this.runs) {
      if (id === server?.id) { clearTimeout(run.idle); run.idle = undefined; }
      else run.idle ??= setTimeout(() => { void this.end(run); this.emit(); }, IDLE_STOP_MS);
    }
    if (server) void this.engage(server);
    this.sync();
    this.emit();
    this.tell();
  }

  /** Look again at what is installed: the person may have come back from installing it. */
  lookAgain(): void { this.places = null; const s = this.server; if (s && this.visible && this.questions.get(s.id)?.kind === "missing") void this.engage(s); }

  private async engage(server: LanguageServer): Promise<void> {
    if (this.runs.has(server.id) || this.starting.has(server.id) || this.offs.has(server.id) || (this.questions.has(server.id) && this.places)) return;
    const turn = this.turn, ws = this.deps.workspace();
    this.starting.add(server.id);
    try {
      const said = await this.deps.consent.get(ws, server.id);
      if (turn !== this.turn) return;
      if (said && !said.yes) { this.offs.add(server.id); this.questions.delete(server.id); return; }
      const command = await this.installed(server);
      if (turn !== this.turn) return;
      if (command === undefined) return; // Mini could not say: asked again with the next file
      if (!command) this.missing(server);
      else if (!said) {
        const runs = await this.runsOf(server);
        if (turn === this.turn) this.ask(server, command, runs);
      }
      else await this.start(server, command);
    } finally { this.starting.delete(server.id); if (turn === this.turn) this.emit(); }
  }
  private ask(server: LanguageServer, command: Command, runs: Runs): void { this.questions.set(server.id, { kind: "start", language: server.language, command: command.command, runs }); }
  /** What a yes would let run here: the project's own copy of a tool, or this computer's. */
  private async runsOf(server: LanguageServer): Promise<Runs> {
    const { own } = server;
    for (const path of own?.at ?? []) {
      const major = Number(/"version"\s*:\s*"(\d+)/.exec(await this.deps.read(path).catch(() => null) ?? "")?.[1] ?? Number.NaN);
      if (own && major < own.below) return own.runs;
    }
    return server.runs;
  }
  private missing(server: LanguageServer): void {
    const [first] = server.commands;
    if (first) this.questions.set(server.id, { kind: "missing", language: server.language, command: first.command, install: server.install });
  }
  /** The first of its programs that is on this computer, null for none, undefined when Mini could not say. */
  private async installed(server: LanguageServer): Promise<Command | null | undefined> {
    try { this.places ??= await this.deps.programs.find(); } catch { return undefined; }
    const { places } = this;
    return server.commands.find((c) => places.get(c.command)) ?? null;
  }

  /** The answer to the question above the text. */
  async answer(yes: boolean): Promise<void> {
    const server = this.server, turn = this.turn;
    if (!server) return;
    this.questions.delete(server.id);
    if (yes) this.offs.delete(server.id); else this.offs.add(server.id);
    this.emit();
    await this.deps.consent.set(this.deps.workspace(), server.id, { yes });
    if (yes && turn === this.turn) await this.engage(server);
  }
  /** "Turn on code help", after a no: the question is put again, with what would run. */
  async askAgain(): Promise<void> {
    const server = this.server;
    if (!server) return;
    this.offs.delete(server.id);
    this.places = null;
    await this.deps.consent.set(this.deps.workspace(), server.id, null);
    await this.engage(server);
  }
  /** "Turn off for this folder". */
  async turnOff(): Promise<void> {
    const { run } = this;
    await this.answer(false);
    if (run) await this.end(run);
    this.emit();
    this.tell();
  }
  async restart(): Promise<void> {
    const { run } = this;
    if (!run) return;
    const turn = this.turn;
    await this.end(run);
    if (turn === this.turn) { this.places = null; await this.engage(run.server); }
  }

  // ---------------------------------------------------------------- a program's life

  private async start(server: LanguageServer, command: Command): Promise<void> {
    const turn = this.turn, ws = this.deps.workspace();
    // The random part keeps two Editor panes, and a new start after an old one, apart.
    const program = this.deps.programs.launch(`code-${server.id}-${Math.random().toString(36).slice(2, 10)}`, command);
    const run: Run = { server, command, where: this.places?.get(command.command) ?? null, program, client: null, status: { phase: "starting" }, docs: new Map(), marks: new Map(), wasReady: false };
    this.runs.set(server.id, run);
    this.emit();
    const launched = await program.start();
    if (turn !== this.turn || this.runs.get(server.id) !== run) { void program.stop(); return; }
    if (!launched.ok) {
      if (launched.missing || server.absent?.test(launched.logTail)) { this.runs.delete(server.id); this.missing(server); void program.stop(); }
      else run.status = { phase: "failed", message: launched.message, logTail: launched.logTail };
      return;
    }
    // A yes is for one folder. The program has been told nothing yet, and does nothing until it is.
    const said = await this.deps.consent.get(ws, server.id);
    if (turn !== this.turn || this.runs.get(server.id) !== run) { void program.stop(); return; }
    if (!said?.yes || (said.folder && said.folder !== launched.root)) {
      this.runs.delete(server.id);
      void program.stop();
      void this.deps.consent.set(ws, server.id, null);
      const runs = await this.runsOf(server);
      if (turn === this.turn && !this.runs.has(server.id)) this.ask(server, command, runs);
      return;
    }
    if (!said.folder) void this.deps.consent.set(ws, server.id, { yes: true, folder: launched.root });
    for (const d of this.wanted(run)) await this.addProject(run, d.path);
    if (turn !== this.turn || this.runs.get(server.id) !== run) { void program.stop(); return; }
    const client = createCodeClient({ transport: program.transport, root: launched.root, server, projects: [...run.marks.values()], logTail: () => program.logTail() });
    run.client = client;
    client.onStatus((s) => { this.onStatus(run, s); });
    client.onDiagnostics((path) => { if (path === this.front && this.run === run) this.tell(); });
    this.sync();
    this.tell();
  }

  private onStatus(run: Run, status: CodeStatus): void {
    if (this.runs.get(run.server.id) !== run || status.phase === "stopped") return;
    run.status = status;
    if (status.phase === "ready") run.wasReady = true;
    if (status.phase === "failed") {
      const { id } = run.server;
      if (run.server.absent?.test(status.logTail)) { void this.end(run); this.missing(run.server); }
      else if (run.wasReady && Date.now() - (this.restarted.get(id) ?? 0) > RESTART_AFTER_MS) {
        this.restarted.set(id, Date.now());
        const turn = this.turn;
        void this.end(run).then(() => { if (turn === this.turn && this.server === run.server && this.visible) return this.engage(run.server); });
        return; // "starting" comes at once: a stop nobody needs to hear of
      }
      this.tell();
    }
    this.emit();
  }

  private async end(run: Run): Promise<void> {
    clearTimeout(run.idle);
    if (this.runs.get(run.server.id) === run) this.runs.delete(run.server.id);
    this.tell();
    await run.client?.dispose();
    await run.program.stop();
  }
  /** The workspace was left, the folder was taken back or the lab turned off: every program ends, and what was asked is forgotten. */
  leave(): void {
    this.turn++;
    clearTimeout(this.sending);
    const all = [...this.runs.values()];
    this.runs.clear(); this.questions.clear(); this.offs.clear(); this.starting.clear(); this.restarted.clear();
    this.places = null; this.front = null; this.docs = []; this.said = "";
    for (const run of all) void this.end(run);
    this.emit();
  }

  // ---------------------------------------------------------------- the open texts

  private wanted(run: Run): DocView[] {
    return this.docs.filter((d) => serverFor(d.path) === run.server && (d.path === this.front || d.dirty || run.docs.has(d.path)));
  }
  /** The text in front was edited. */
  edited(): void {
    if (!this.run) return;
    clearTimeout(this.sending);
    this.sending = setTimeout(() => this.sync(), SEND_MS);
  }
  /** Give each program the texts as they are in the tabs. Cheap when nothing changed: a text that is the same object is not read. */
  private sync(): void {
    clearTimeout(this.sending);
    for (const run of this.runs.values()) {
      const { client } = run;
      if (!client) continue;
      const wanted = this.wanted(run), open = new Set(wanted.map((d) => d.path));
      for (const path of [...run.docs.keys()]) if (!open.has(path)) { run.docs.delete(path); run.marks.delete(path); client.close(path); }
      for (const d of wanted) {
        const text = d.text(), saved = d.saved(), had = run.docs.get(d.path);
        if (!text) continue;
        if (!had) { client.open(d.path, languageId(run.server, d.path), text.toString()); void this.addProject(run, d.path); }
        else if (had.text !== text) client.change(d.path, text.toString());
        if (had && saved && had.saved !== saved) client.saved(d.path);
        run.docs.set(d.path, { text, saved });
      }
    }
  }
  private async addProject(run: Run, path: string): Promise<void> {
    if (!run.server.projectsSetting || run.marks.has(path)) return;
    const found = await projectOf(run.server, path, this.deps.read).catch(() => null);
    if (!found) return;
    run.marks.set(path, found.dir ? `${found.dir}/${found.mark}` : found.mark);
    run.client?.setProjects([...run.marks.values()]);
  }
  /** Something changed in a folder the Editor watches: the Agent, a terminal, or a save here. */
  watched(folder: string, changes: readonly { name?: string; kind: FileEvent["kind"] }[]): void {
    const events = changes.flatMap((c) => (c.name ? [{ path: folder ? `${folder}/${c.name}` : c.name, kind: c.kind }] : []));
    for (const run of this.runs.values()) {
      run.client?.filesChanged(events);
      // A project may have begun or ended here.
      if (run.server.projectsSetting && events.some((e) => e.kind !== "modified" && run.server.project.marks.includes(basename(e.path)))) { run.marks.clear(); for (const path of run.docs.keys()) void this.addProject(run, path); }
    }
  }

  // ---------------------------------------------------------------- answers, in the places of the text

  /** The client and the text in front, given to it as it is this moment. */
  private at(): { client: CodeClient; path: string; view: EditorView; run: Run } | null {
    const { run, front } = this, view = this.deps.view();
    if (!run?.client || !front || !view) return null;
    this.sync();
    return run.client.isOpen(front) ? { client: run.client, path: front, view, run } : null;
  }
  private tell(): void { for (const fn of [...this.found]) fn(); }

  problems = (view: EditorView): Problem[] => {
    if (this.held && this.held.view === view && this.held.doc === view.state.doc) return this.held.list;
    const here = this.at();
    if (!here || here.view !== view) return [];
    const { doc } = view.state, { server } = here.run, all = here.client.diagnostics(here.path);
    const list = all.length > MARKS_MAX ? [...all].sort((a, b) => ORDER[a.severity] - ORDER[b.severity]).slice(0, MARKS_MAX) : all;
    return together(list.map((d) => ({ d, p: problemOf(server, d, doc, here.path) }))).sort((a, b) => a.from - b.from || a.to - b.to);
  };
  /** The program's own words for a problem that is marked in the text. */
  private diagnosticsOf(p: Problem, doc: Text, client: CodeClient, path: string): Diagnostic[] {
    const line = doc.lineAt(p.from).number - 1, all = client.diagnostics(path);
    return [p, ...(p.also ?? [])].flatMap(({ exact, words }) => all.filter((d) => d.message === (exact ?? words)).sort((a, b) => Math.abs(a.range.from.line - line) - Math.abs(b.range.from.line - line)).slice(0, 1));
  }
  offers = async (view: EditorView, p: Problem): Promise<Offer[]> => {
    const here = this.at(), { doc } = view.state;
    if (!here || here.view !== view) return [];
    const fixes = await Promise.all(this.diagnosticsOf(p, doc, here.client, here.path).map((d) => here.client.fixes(here.path, d.range, [d])));
    const seen = new Set<string>();
    // One that would change another file too is left out: only what is on screen can be seen before it is done.
    return fixes.flat().flatMap((f): Offer[] => {
      const [only] = f.files;
      if (!only || f.files.length !== 1 || only.path !== here.path) return [];
      const offer = { label: fixName(f.title), changes: changesIn(doc, only.changes), preferred: f.preferred, ...(isAll(f.title) ? { all: true } : {}) }, key = JSON.stringify([offer.label, offer.changes]);
      if (seen.has(key)) return [];
      seen.add(key);
      return [offer];
    });
  };
  problemAt = (view: EditorView, p: Problem): ProblemAt | null => {
    if (!this.front) return null;
    const { doc } = view.state, at = doc.lineAt(p.from).number, startLine = Math.max(1, at - AROUND), endLine = Math.min(doc.lines, doc.lineAt(p.to).number + AROUND), lang = extname(basename(this.front));
    return { path: this.front, startLine, endLine, code: doc.sliceString(doc.line(startLine).from, doc.line(endLine).to), ...(lang ? { lang } : {}), line: at, message: [p, ...(p.also ?? [])].map((x) => x.exact ?? x.words).join("\n\n"), ...(p.name ? { name: p.name } : {}) };
  };

  file = (): string | null => this.front;
  onLink = (href: string): void => { this.deps.onLink(href); };
  say = (words: string): void => { this.said = words; this.emit(); };
  suggests = (): boolean => { const { run } = this; return run?.status.phase === "ready" && !!run.client?.can("complete"); };
  /** The program can say what a name is. */
  explains = (): boolean => { const { run } = this; return run?.status.phase === "ready" && this.watches && !!run.client?.can("hover"); };
  signs = (): { complete: readonly string[]; signature: readonly string[] } => this.run?.client?.triggers ?? { complete: [], signature: [] };

  hover: CodeText["hover"] = async (_view, at, signal) => {
    const here = this.at();
    if (!here) return null;
    const { doc } = here.view.state, hover = await here.client.hover(here.path, posIn(doc, at), signal ? { signal } : {});
    if (!hover) return null;
    const { from, to } = hover.range ? rangeIn(doc, hover.range) : { from: at, to: at };
    return { hover: { ...hover, parts: tidyParts(hover.parts) }, from, to };
  };
  complete: CodeText["complete"] = async (_view, state: EditorState, at, trigger, signal) => {
    const here = this.at();
    if (!here || here.view.state.doc !== state.doc) return null;
    const { doc } = state, list = await here.client.completeList(here.path, posIn(doc, at), trigger, { signal });
    const word = /[\p{L}\p{N}_$]*$/u.exec(doc.sliceString(doc.lineAt(at).from, at))?.[0].length ?? 0;
    return { incomplete: list.incomplete, items: list.items.map((item) => ({ item, from: item.range ? Math.min(at, offsetIn(doc, item.range.from)) : at - word })) };
  };
  more: CodeText["more"] = async (item) => {
    const here = this.at(), before = here?.view.state.doc;
    if (!here || !before) throw new Error("No program");
    const got = await here.client.completionMore(item);
    return { ...(got.detail ? { detail: tidyType(got.detail) } : {}), ...(got.docs ? { docs: tidyParts(got.docs) } : {}), also: changesIn(before, got.also), before };
  };
  signature: CodeText["signature"] = async (_view, at, signal) => {
    const here = this.at();
    return here ? here.client.signature(here.path, posIn(here.view.state.doc, at), { signal }) : null;
  };
  /** The program's last lines. */
  log = (): string[] => this.run?.client?.log() ?? [];
  /** For names/: the program that can answer for the file in front now, why it can't yet, or null when none has a say here. */
  exact = (): Exact | { why: string } | null => {
    const { run } = this, here = run && this.at();
    if (!run || !this.front || run.status.phase === "stopped") return null;
    if (run.status.phase === "failed") return { why: "Code help has stopped." };
    if (run.status.phase !== "ready" || !here) return { why: "Code help is still reading the project." };
    return { client: here.client, path: here.path, view: here.view, program: run.command.command, server: run.server.id, lang: (path) => (serverFor(path) === run.server ? languageId(run.server, path) : null), owns: (path) => run.docs.has(path), hold: () => this.hold(here.view) };
  };
  private held: { doc: Text; view: EditorView; list: Problem[] } | null = null;
  /** The marks stay as they are while the program is given texts to try out; the answer lets them go, once it has had time to look at the real ones again. */
  private hold(view: EditorView): () => void {
    const mine = { doc: view.state.doc, view, list: this.held?.view === view && this.held.doc === view.state.doc ? this.held.list : this.problems(view) };
    this.held = mine;
    return () => { setTimeout(() => { if (this.held === mine) { this.held = null; this.tell(); } }, HOLD_MS); };
  }
  /** The client for the file in front, for what is asked by name (going to a definition, renaming): null while there is none. */
  client = (): { client: CodeClient; path: string; view: EditorView } | null => this.at();
}

// ---------------------------------------------------------------- places

export const posIn = (doc: Text, at: number): Pos => { const line = doc.lineAt(at); return { line: line.number - 1, col: at - line.from }; };
export const offsetIn = (doc: Text, pos: Pos): number => { if (pos.line >= doc.lines) return doc.length; const line = doc.line(pos.line + 1); return Math.min(line.to, line.from + pos.col); };
export const rangeIn = (doc: Text, r: Range): { from: number; to: number } => { const from = offsetIn(doc, r.from); return { from, to: Math.max(from, offsetIn(doc, r.to)) }; };
export const changesIn = (doc: Text, changes: readonly TextChange[]): Change[] => changes.map((c) => ({ ...rangeIn(doc, c.range), insert: c.text }));

const ORDER = { error: 0, warning: 1, hint: 2 };
/** Several messages of one source about one place are one problem: the most serious says it, and the others stand under it. */
function together(list: readonly { d: Diagnostic; p: Problem }[]): Problem[] {
  const at = new Map<string, Problem>();
  for (const { d, p } of [...list].sort((a, b) => ORDER[a.d.severity] - ORDER[b.d.severity])) {
    const key = `${p.from}:${p.to}:${p.unused ? "unused" : ""}:${d.source ?? ""}`, had = at.get(key);
    if (!had) { at.set(key, p); continue; }
    if ([had, ...(had.also ?? [])].some((x) => x.words === p.words)) continue;
    at.set(key, { ...had, also: [...(had.also ?? []), { words: p.words, ...(p.exact ? { exact: p.exact } : {}) }], ...(had.notes || p.notes ? { notes: [...(had.notes ?? []), ...(p.notes ?? [])] } : {}) });
  }
  return [...at.values()];
}
/** This text first, then the project's other files, then what is outside it. */
const far = (n: Note): number => (n.from !== undefined ? 0 : n.path ? 1 : 2);
function notesOf(d: Diagnostic, doc: Text, path: string): Note[] {
  const seen = new Set<string>();
  return (d.related ?? []).flatMap(({ place, message }) => {
    const { from } = place.range, words = message.split("\n")[0] ?? "", key = `${place.abs}:${from.line}:${words}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ words, line: from.line + 1, col: from.col + 1, ...(place.path === path ? { from: offsetIn(doc, from) } : { path: place.path, file: basename(place.path ?? place.abs) }) }];
  }).sort((a, b) => far(a) - far(b));
}
export function problemOf(server: LanguageServer, d: Diagnostic, doc: Text, path = ""): Problem {
  let { from, to } = rangeIn(doc, d.range);
  // A place between two signs (something is missing there) is drawn on the sign beside it.
  if (from === to) { const line = doc.lineAt(from); if (to < line.to) to++; else if (from > line.from) from--; }
  const words = plainWords(server.id, d.code, d.message), name = [d.source, d.code].filter(Boolean).join(" "), notes = notesOf(d, doc, path);
  return { from, to, program: true, grade: d.severity, words: words ?? d.message, ...(words ? { exact: d.message } : {}), ...(name ? { name } : {}), ...(d.unused ? { unused: true } : {}), ...(notes.length ? { notes } : {}) };
}
