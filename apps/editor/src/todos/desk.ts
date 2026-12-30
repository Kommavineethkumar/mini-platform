// To-dos in your code (Labs, `labsCodeTodos`), the part that holds everything together while the switch is on: which comment has which
// task (./model.ts), what the Board says of them, the marks in the file in front (./todosField.ts), the list, and the line that asks
// whether a to-do that is gone is done. Loaded with the switch; the views draw from `snap`. No task is ever moved but on a press.
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { blameAt } from "@mini/types";
import { mini } from "@mini/sdk";
import { formatShortcut } from "@mini/kit";
import { loadedEditorCore } from "../editorCoreLazy";
import { explain, fsx, walkFiles } from "../files";
import { basename, langOf } from "../paths";
import { gitHere } from "../repos/here";
import { askBoard, type Board, madeTask } from "../tasks/board";
import type { TaskDesk } from "../tasks/desk";
import { isShared, offered } from "../tasks/done";
import { addByHand, hueOf, mayKeep, type TaskRef } from "../tasks/model";
import { spansOf } from "../tasks/spans";
import { BoardStore, TaskStore } from "../tasks/store";
import { asTask, MAY_HOLD, type Todo, todosIn, wordsOf } from "./find";
import { afterSave, edit, type Held, hold, LINKS, type Links, match, MOST_AGES, renamed, type Row, rowsOf } from "./model";
import { type Scanned, scan, todosOf } from "./scan";
import { type Shown, showTodos, type TodosCallbacks, todosNow } from "./todosField";
import "../tasks/tasks.css";
import "./todos.css";

/** What the desk needs of the Editor. */
export interface TodosHost {
  view(): EditorView | null;
  /** The file in front whose to-dos may be read, or null: a draft, a picture, a file that may hold secrets, nothing open. */
  front(): string | null;
  /** False while another file is on its way to the front. */
  settled(): boolean;
  docOf(path: string): Text | undefined;
  /** The open files with their text. */
  paths(): string[];
  /** The text of an open file with edits that are not saved, with the line ends it has on disk. */
  unsaved(path: string): string | undefined;
  open(path: string, line?: number): Promise<unknown>;
  makeRoom(): void;
  /** Work on a task, while its switch is on too: a task's lines are kept through it, so its marks show at once. */
  tasks(): TaskDesk | null;
}
export interface Snap {
  links: Links;
  board: Board | null;
  open: boolean;
  scanned: Scanned | null;
  reading: boolean;
  failed: string | null;
  rows: Row[];
  /** When each row's line was last changed: null for one that is not committed yet. */
  ages: ReadonlyMap<string, number | null>;
  /** git can't say when lines were written here. */
  noAges: boolean;
  /** Tasks are being made: how many are left. */
  making: number;
  card: { task: TaskRef; stands: string; done: boolean; line: number; x: number; y: number; up: boolean } | null;
  /** To-dos that are gone while their task is open, the first one asked about. */
  gone: readonly GoneTodo[];
  fresh: ReadonlySet<string>;
}
/** `onBoard`: its board lets nobody finish a task from here, so the task is opened there. */
export type GoneTodo = Held & { onBoard?: true };
/** Where a task stands, in the words its line carries. */
export interface Stands { words: string; done: boolean }

const EDIT_MS = 250, AGAIN_MS = 1000, FRESH_MS = 600, TREE_MS = 60, BLAMES = 4, BLAME_SPAN = 400;
const seed = (): string => Math.random().toString(36).slice(2, 8).padEnd(6, "0");

export class TodoDesk {
  snap: Snap;
  private subs = new Set<() => void>();
  private store: BoardStore<Links>;
  private ui: Omit<Snap, "links" | "rows"> = { board: null, open: false, scanned: null, reading: false, failed: null, ages: new Map(), noAges: false, making: 0, card: null, gone: [], fresh: new Set() };
  private stopped = false;
  private turn = 0;
  private reads = 0;
  private asks = 0;
  private looked = 0;
  private asked = new Set<string>();
  private work: Promise<void> = Promise.resolve();
  private ready: Promise<void> = Promise.resolve();
  private timers: Record<string, ReturnType<typeof setTimeout> | undefined> = {};
  private offs: (() => void)[];
  /** The to-dos of the text in front, as they were last read. */
  private here: { doc: Text; todos: Todo[]; by: Map<string, number> } | null = null;

  constructor(private readonly host: TodosHost) {
    this.store = new BoardStore(LINKS, mini.kv ?? null, () => { this.say(); this.draw(); });
    this.snap = this.make();
    const focus = () => { void this.look(); }, hide = () => { void this.store.flush(); };
    window.addEventListener("focus", focus);
    window.addEventListener("pagehide", hide);
    this.offs = [
      mini.on("context", () => this.enter()),
      mini.on("visibility", (seen) => { if (!seen) { hide(); return; } void this.store.look(); void this.look(); }),
      () => window.removeEventListener("focus", focus), () => window.removeEventListener("pagehide", hide),
    ];
    this.enter();
  }
  subscribe = (fn: () => void): (() => void) => { this.subs.add(fn); return () => { this.subs.delete(fn); }; };
  private make(): Snap {
    const { kept } = this.store, { scanned } = this.ui, was = this.snap as Snap | undefined;
    // The rows are only worked out again when what they are made of is another one.
    const links = this.live(kept), rows = !scanned ? [] : was?.scanned === scanned && was.links === kept && was.board === this.ui.board ? was.rows : rowsOf(scanned.files, links);
    return { ...this.ui, links: kept, rows };
  }
  private say(ui: Partial<TodoDesk["ui"]> = {}): void {
    if (this.stopped) return;
    this.ui = { ...this.ui, ...ui };
    this.snap = this.make();
    for (const fn of [...this.subs]) fn();
  }
  private enter(): void {
    this.turn++; this.looked = 0; this.here = null; this.asked.clear();
    this.ui = { ...this.ui, board: null, open: false, scanned: null, reading: false, failed: null, ages: new Map(), making: 0, card: null, gone: [], fresh: new Set() };
    this.ready = this.store.open(mini.context, mini.context.workspace);
    void this.ready.then(() => this.look());
  }
  stop(): void {
    void this.store.flush();
    this.stopped = true; this.turn++;
    for (const off of this.offs) off();
    for (const t of Object.values(this.timers)) clearTimeout(t);
    this.subs.clear();
    const v = this.host.view();
    if (v) showTodos(v, null, null);
  }
  private later(name: string, ms: number, fn: () => void): void { clearTimeout(this.timers[name]); this.timers[name] = setTimeout(() => { if (!this.stopped) fn(); }, ms); }

  // ---------------------------------------------------------------- the Board

  /** Asked while something here has a task, or the list opens. Never on a timer. */
  async look(now = false): Promise<void> {
    if (this.stopped || (!now && (!this.store.kept.held.length || Date.now() - this.looked < AGAIN_MS))) return;
    this.looked = Date.now();
    const turn = this.turn, mine = ++this.asks, board = await askBoard();
    if (turn !== this.turn || mine !== this.asks || this.stopped) return;
    this.say({ board });
    if (board.kind === "tasks") {
      const titles = new Map(board.tasks.map((t) => [t.id, t.title]));
      this.store.change((k) => edit(k, new Map(k.held.flatMap((h) => { const title = titles.get(h.task.id); return title && title !== h.task.title ? [[h.task.id, { task: { id: h.task.id, title } }] as const] : []; }))));
    }
    this.draw();
  }
  /** A task that was taken off the board holds nothing any more. */
  private live(k: Links): Links {
    const { board } = this.ui;
    if (board?.kind !== "tasks" || !board.all) return k;
    const ids = new Set(board.tasks.map((t) => t.id));
    return { v: 1, held: k.held.filter((h) => ids.has(h.task.id)) };
  }
  stands(id: string): Stands {
    const { board } = this.ui, t = board?.kind === "tasks" ? board.tasks.find((x) => x.id === id) : undefined;
    if (!t) return { words: "On your board", done: false };
    return t.done ? { words: "Done on the Board", done: true } : { words: [t.column || "On your board", t.who].filter(Boolean).join(", "), done: false };
  }
  /** Where a new task goes, for the button that makes it. */
  where(): string { return isShared(mini.context) ? "It goes on this team's board, seen by its people." : "It goes on your Board."; }

  // ---------------------------------------------------------------- the file in front

  frontChanged(): void { this.here = null; if (this.ui.card) this.say({ card: null }); this.draw(); }
  private calls: TodosCallbacks = {
    onMake: (_v, from) => { void this.makeHere(from); },
    onCard: (_v, task, at) => this.showCard(task, at),
    onChange: () => { if (this.ui.card) queueMicrotask(this.closeCard); this.later("edit", EDIT_MS, () => this.draw()); },
  };
  /** The to-dos of the text in front, and which task each has. */
  private read(v: EditorView, path: string): NonNullable<TodoDesk["here"]> {
    const { state } = v, { doc } = state, held = this.live(this.store.kept).held.filter((h) => h.path === path);
    const lang = langOf(basename(path)), text = doc.toString(), todos = MAY_HOLD.test(text) ? todosIn(text, ensureSyntaxTree(state, doc.length, TREE_MS) ?? syntaxTree(state), lang) : [];
    // A comment that is being written keeps its task by where it is.
    const were = new Map(todosNow(state).flatMap((s) => { const i = s.task ? todos.findIndex((t) => t.mark.from === s.from) : -1; return s.task && i >= 0 ? [[s.task.id, i] as const] : []; }));
    this.here = { doc, todos, by: match(held, todos, were) };
    return this.here;
  }
  private draw(): void {
    const v = this.host.view(), path = this.host.front();
    if (!v || this.stopped || !this.host.settled()) return;
    if (v.composing) { this.later("edit", EDIT_MS, () => this.draw()); return; }
    if (!path) { if (todosNow(v.state).length) showTodos(v, [], this.calls); return; }
    const { todos, by } = this.read(v, path), of = new Map([...by].map(([id, i]) => [i, id])), where = this.where();
    showTodos(v, todos.map((t, i): Shown => {
      const id = of.get(i), h = id ? this.store.kept.held.find((x) => x.task.id === id) : undefined, s = h && this.stands(h.task.id), words = wordsOf(t);
      return { from: t.mark.from, to: t.mark.to, words, where, ...(h && s ? { task: { ...h.task, hue: hueOf(h.task.id), stands: s.words, done: s.done, fresh: this.ui.fresh.has(h.task.id) } } : {}) };
    }), this.calls);
  }
  /** The to-do on the caret's line, for More: a task to make, the one it has, or, once that is done, its comment to take out. */
  row(): { words: string; sub: string; press(): void } | null {
    const v = this.host.view(), path = this.host.front();
    if (!v || !path) return null;
    const line = v.state.doc.lineAt(v.state.selection.main.head).number, { todos, by } = this.read(v, path), i = todos.findIndex((t) => t.line <= line && line <= t.toLine), t = todos[i];
    if (!t) return null;
    const id = [...by].find(([, n]) => n === i)?.[0], h = this.store.kept.held.find((x) => x.task.id === id);
    if (!h) return { words: "Make a task of this to-do", sub: this.where(), press: () => { v.focus(); void this.makeHere(t.mark.from); } };
    const s = this.stands(h.task.id);
    if (s.done) return { words: "Take the comment out", sub: `“${h.task.title}” is done on the Board`, press: () => { void this.takeOut(h.task.id); } };
    return { words: "Show the task of this to-do", sub: s.words, press: () => { const at = v.coordsAtPos(v.state.selection.main.head); if (at) this.showCard(h.task.id, at); } };
  }
  private showCard(id: string, at: { left: number; top: number; bottom: number }): void {
    const h = this.store.kept.held.find((x) => x.task.id === id), v = this.host.view(), i = this.here?.by.get(id), t = i === undefined ? undefined : this.here?.todos[i];
    if (!h || !v) return;
    v.focus(); // the card gives the focus back to where it was: the text
    const up = at.bottom + 160 > window.innerHeight && at.top > 160, s = this.stands(id);
    this.say({ card: { task: h.task, stands: s.words, done: s.done, line: t?.line ?? h.line, x: Math.max(8, Math.min(at.left, window.innerWidth - 336)), y: up ? at.top - 4 : at.bottom + 4, up } });
  }
  closeCard = (): void => { if (this.ui.card) this.say({ card: null }); };

  // ---------------------------------------------------------------- making a task

  /** Of the to-do that begins at `from` in the text in front. */
  async makeHere(from: number): Promise<void> {
    const v = this.host.view(), path = this.host.front(), todo = v && path ? this.read(v, path).todos.find((t) => t.mark.from === from) : undefined;
    if (!v || !path || !todo) return;
    await this.makeAll([{ path, todo, lines: v.state.doc.toJSON() }]);
  }
  async makeRows(rows: readonly Row[]): Promise<number> {
    const files = new Map(this.ui.scanned?.files.map((f) => [f.path, f.lines]));
    return this.makeAll(rows.filter((r) => !r.held).map((r) => ({ path: r.path, todo: r.todo, lines: files.get(r.path) ?? [] })));
  }
  /** One after another through Mini's own hand-off, which asks about each unless the person chose an app for tasks: one that is not made stops the rest. Answers how many were made. */
  private async makeAll(all: readonly { path: string; todo: Todo; lines: readonly string[] }[]): Promise<number> {
    if (this.ui.making || !all.length) return 0;
    const turn = this.turn;
    let made = 0, why: { say: string; error: boolean } | null = null;
    await this.ready;
    for (const [i, { path, todo, lines }] of all.entries()) {
      this.say({ making: all.length - i });
      const { title, notes } = asTask(todo, path);
      let r: Awaited<ReturnType<typeof mini.intents.send>> | null = null;
      try { r = await mini.intents.send({ intent: "create.task", data: { title, notes } }); } catch { /* said below */ }
      if (turn !== this.turn || this.stopped) return made;
      const task = r?.ok ? madeTask(r.output) : null;
      if (task) { made++; await this.took(task, path, todo, lines); continue; }
      if (r?.status === "pending") why = { say: "The task waits for your approval in Mini. It will not be tied to its comment.", error: false };
      else if (r?.ok) why = { say: "The task was handed on. The app that took it does not say which one it is, so it is not tied to its comment.", error: false };
      else if (r?.status !== "cancelled") why = { say: r?.status === "none" ? "No app here can take a task. Board can, once it is installed." : r?.error?.message ?? "The task was not made. Try again.", error: true };
      break;
    }
    this.say({ making: 0 });
    if (made) void this.look(true);
    const some = made > 0 && made < all.length ? `${made} of ${all.length} tasks ${made === 1 ? "was" : "were"} made.` : "";
    if (why) (why.error ? mini.ui.toastError : mini.ui.toast)([some, why.say].filter(Boolean).join(" ")); else if (some) mini.ui.toast(some);
    return made;
  }
  private async took(task: TaskRef, path: string, todo: Todo, lines: readonly string[]): Promise<void> {
    const { board } = this.ui, at = { line: todo.line, to: todo.toLine };
    this.say({ fresh: new Set([...this.ui.fresh, task.id]), ...(board?.kind === "tasks" && !board.tasks.some((t) => t.id === task.id) ? { board: { ...board, tasks: [...board.tasks, { ...task, column: "", done: false, under: false }] } } : {}) });
    this.later("fresh", FRESH_MS, () => { this.say({ fresh: new Set() }); this.draw(); });
    this.store.change((k) => hold(k, { task, path, line: todo.line, words: wordsOf(todo), at: Date.now() }));
    // Its lines are kept with it as "Work on a task" keeps lines, so the Board says where its code is.
    const tasks = this.host.tasks();
    if (tasks) { await tasks.keep(task, path, lines, at); return; }
    const store = new TaskStore(mini.kv ?? null, () => {}), s = { path, lines, spans: await spansOf(basename(path), lines.join("\n")).catch(() => []), at: Date.now(), seed: seed() };
    await store.open(mini.context, mini.context.workspace);
    store.change((k) => addByHand(k, task, s, at).kept);
    await store.flush();
  }

  // ---------------------------------------------------------------- when the comment goes, or the task is done

  /** A file was saved from this pane: `before` is what was last known to be on disk. */
  saved(path: string, before: Text | null, after: Text): void {
    const turn = this.turn;
    this.work = this.work.then(async () => {
      await this.ready;
      const held = this.live(this.store.kept).held.filter((h) => h.path === path);
      if (turn !== this.turn || !held.length || !before || !mayKeep(path)) return;
      const [was, now] = [await todosOf(path, before), await todosOf(path, after)], { here } = this;
      const r = afterSave({ held, before: was, after: now, text: after.toString(), ...(here?.doc.eq(after) && this.host.front() === path ? { were: here.by } : {}) });
      if (turn !== this.turn) return;
      const asks: GoneTodo[] = [];
      for (const h of r.gone) {
        // Cut here and put in another open file: it goes on there.
        const there = await this.elsewhere(h);
        if (there) { r.now.set(h.task.id, there); continue; }
        r.now.set(h.task.id, { told: true });
        const stands = await offered(h.task);
        if (stands) asks.push(stands.onBoard ? { ...h, onBoard: true } : h);
      }
      if (turn !== this.turn || this.stopped) return;
      this.store.change((k) => edit(k, r.now));
      if (asks.length) this.say({ gone: [...this.ui.gone, ...asks] });
    }).catch((e: unknown) => { console.warn("[editor] could not look for the to-dos after a save", e); });
  }
  private async elsewhere(h: Held): Promise<Partial<Held> | null> {
    for (const path of this.host.paths()) {
      const doc = path !== h.path && mayKeep(path) ? this.host.docOf(path) : undefined;
      if (!doc) continue;
      const todos = await todosOf(path, doc), t = todos.find((x) => wordsOf(x) === h.words);
      if (t) return { path, line: t.line };
    }
    return null;
  }
  /** The first of the to-dos that are gone was answered, or put away. */
  answered = (h: Held): void => { this.say({ gone: this.ui.gone.filter((x) => x !== h) }); };
  moved(from: string, to: string): void { this.store.change((k) => renamed(k, from, to)); }

  /** Take a comment whose task is done out of the text, as one step to undo. From the list the file is opened first. */
  async takeOut(id: string): Promise<void> {
    const h = this.store.kept.held.find((x) => x.task.id === id), turn = this.turn;
    if (!h) return;
    this.closeCard();
    if (this.host.front() !== h.path) {
      this.closeList();
      try { await this.host.open(h.path, h.line); } catch { return; } // the Editor says why itself
      if (turn !== this.turn) return;
    } else this.closeList();
    // A file that was opened this moment may still be on its way to the front, and its language on the way to it.
    const ready = () => this.host.settled() && this.host.front() === h.path;
    let t: Todo | undefined;
    for (let i = 0; i < 40 && !t; i++) {
      if (i) await new Promise((ok) => setTimeout(ok, 50));
      if (turn !== this.turn || this.stopped) return;
      const at = this.host.view(), here = at && ready() ? this.read(at, h.path) : null;
      t = here?.todos[here.by.get(id) ?? -1];
    }
    const v = this.host.view(), core = loadedEditorCore();
    if (!v || !core || !ready() || v.state.readOnly) return;
    if (!t) { mini.ui.toast("That comment is not in the file any more."); return; }
    const { doc } = v.state, anchor = Math.min(t.out.from, doc.length - (t.out.to - t.out.from));
    v.dispatch({ changes: t.out, selection: { anchor }, scrollIntoView: true, annotations: core.isolateHistory.of("full"), userEvent: "delete.todo" });
    v.focus();
    mini.ui.toast(`The comment is out. ${formatShortcut("Mod+Z")} puts it back.`);
  }

  // ---------------------------------------------------------------- the list

  openList(): void {
    this.host.makeRoom();
    this.say({ open: true, card: null, scanned: null, failed: null, ages: new Map(), noAges: false });
    this.asked.clear();
    void this.look(true);
    void this.readAll();
  }
  closeList = (): void => { if (!this.ui.open) return; this.reads++; this.say({ open: false, scanned: null, reading: false }); };
  private async readAll(): Promise<void> {
    const mine = ++this.reads, turn = this.turn, live = () => mine === this.reads && turn === this.turn && !this.stopped;
    this.say({ reading: true });
    try {
      const got = await scan({ walk: () => walkFiles(undefined, undefined, live), read: (path) => fsx.read(path), open: (path) => this.host.docOf(path) }, (scanned) => { if (live()) this.say({ scanned }); }, live);
      if (got && live()) this.say({ scanned: got, reading: false });
    } catch (e) { if (live()) this.say({ reading: false, failed: explain(e) }); }
  }
  /** When these rows were written, from git; each is asked once while the list is open. */
  async date(rows: readonly Row[]): Promise<void> {
    if (this.ui.noAges) return;
    const mine = this.reads, todo = rows.filter((r) => !this.asked.has(r.id)).slice(0, MOST_AGES), files: Row[][] = [];
    for (const r of todo) {
      this.asked.add(r.id);
      const last = files.find((f) => f[0]?.path === r.path && Math.abs((f[0]?.todo.line ?? 0) - r.todo.line) < BLAME_SPAN);
      if (last) last.push(r); else files.push([r]);
    }
    const ask = async (): Promise<void> => {
      for (let f = files.shift(); f && mine === this.reads && !this.ui.noAges; f = files.shift()) {
        const lines = f.map((r) => r.todo.line), path = f[0]?.path ?? "", text = this.host.unsaved(path);
        try {
          const b = await gitHere.blame({ path, startLine: Math.min(...lines), endLine: Math.max(...lines), ...(text === undefined ? {} : { text }) });
          if (mine !== this.reads) return;
          this.say({ ages: new Map([...this.ui.ages, ...f.flatMap((r) => (b.state === "ok" ? [[r.id, blameAt(b, r.todo.line)?.commit?.at ?? null] as const] : b.state === "untracked" ? [[r.id, null] as const] : []))]) });
        } catch (e) { if ((e as { code?: unknown } | null)?.code !== "timeout" && mine === this.reads && !this.ui.ages.size) this.say({ noAges: true }); }
      }
    };
    await Promise.all(Array.from({ length: BLAMES }, ask));
  }
  go(r: Row): void {
    this.closeList();
    void this.host.open(r.path, r.todo.line).then(() => this.host.view()?.focus(), () => {}); // the Editor says why itself
  }
}
