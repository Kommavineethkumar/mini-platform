// The code of a task (Labs, `labsTask`), the part that holds everything together while the switch is on: the task in hand, what is kept
// for each (./store.ts), where that is in the file in front (./tasksField.ts), what the Board says of the tasks, and which of the
// small views is open. Loaded with the switch; the views draw from `snap`.
import type { EditorState, Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { mini } from "@mini/sdk";
import { loadedEditorCore } from "../editorCoreLazy";
import { fsx } from "../files";
import { basename, MAX_OPEN_BYTES } from "../paths";
import { lightPlace } from "../placeLight";
import { gitHere } from "../repos/here";
import { find, type Marks, marksOf } from "./anchor";
import { askBoard, type Board, madeTask } from "./board";
import { addByHand, afterSave, byFile, heard, hueOf, inHand, type Kept, type KeptTask, linesWords, mayKeep, type Place, putBack, type Range, readRef, renamed, takeOff, type TaskRef, taskOf } from "./model";
import { commitsOf, type TaskCommit } from "./commits";
import { TaskStore } from "./store";
import { atCaret, hasPlaces, othersNow, type Shown, shownNow, showPlaces } from "./tasksField";
import "./tasks.css";

/** What the desk needs of the Editor. */
export interface EditorHost {
  view(): EditorView | null;
  /** The file in front whose lines may be kept, or null: a draft, a picture, a file that may hold secrets, nothing open. */
  front(): string | null;
  /** False while another file is on its way to the front: the view has its text already, and `front` does not say so yet. */
  settled(): boolean;
  stateOf(path: string): EditorState | undefined;
  /** Open a file, at a line of its text. */
  open(path: string, line?: number): Promise<unknown>;
  /** One of the panels over the text opens: another that is there goes away. */
  makeRoom(): void;
  /** Show what a commit was: its card (../linestory). */
  commit(sha: string): void;
}

export interface Card { task: TaskRef; place: Place; lines: Range; x: number; y: number; /** Drawn above `y`: there is no room below. */ up: boolean }
export type Panel = { kind: "pick"; /** Lines to put in the task that is picked, instead of taking it in hand. */ add?: { path: string; lines: Range } } | { kind: "list"; task: TaskRef };
/** Everything the views draw, made again on each change. */
export interface Snap {
  kept: Kept;
  now: TaskRef | null;
  /** The place the caret is in, while no task is in hand. */
  here: { task: TaskRef; place: string } | null;
  board: Board | null;
  panel: Panel | null;
  card: Card | null;
  /** Rises each time a save keeps a place that was not there. */
  pulse: number;
  busy: boolean;
}
/** A place as the list shows it. `code`: its first line as it reads now; without it the lines were not found. */
export interface Row { place: Place; lines: Range; code?: string }
export interface FileRows { path: string; /** The file is gone, or could not be read. */ missing?: "gone" | "unread"; rows: Row[] }

/** The button on the line that says a place was taken off; the shell sends it back as `toast.action`, and "Undo" is a rename's. */
const UNDO = "Put it back";
/** Coming back is heard more than once (the view, the window): one look is enough. */
const AGAIN_MS = 1000, EDIT_MS = 250, FRESH_MS = 600, AT_ONCE = 8;

const marksFor = new WeakMap<Text, Marks>();
const marksIn = (doc: Text): Marks => { let m = marksFor.get(doc); if (!m) { m = marksOf(doc.toJSON()); marksFor.set(doc, m); } return m; };
const isGone = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === "not_found";
const quoted = (t: TaskRef): string => `“${t.title}”`;
const seed = (): string => Math.random().toString(36).slice(2, 8).padEnd(6, "0");
const spans = async (path: string, text: string) => (await import("./spans")).spansOf(basename(path), text).catch(() => []);
/** The whole of a file, without the empty lines at its end. */
const whole = (doc: Text): Range => { let to = doc.lines; while (to > 1 && !doc.line(to).text.trim()) to--; return { line: 1, to }; };
const now = (doc: Text, p: Place): Range | null => (p.whole ? whole(doc) : find(marksIn(doc), p));
const record = (p: Place): string => [p.path, p.line, p.to, p.first, p.last].join();

export class TaskDesk {
  snap: Snap;
  private subs = new Set<() => void>();
  private store: TaskStore;
  private ready: Promise<void> = Promise.resolve();
  /** Saves are worked through one after another. */
  private work: Promise<void> = Promise.resolve();
  private turn = 0;
  private stopped = false;
  private ui: Pick<Snap, "here" | "board" | "panel" | "card" | "pulse" | "busy"> = { here: null, board: null, panel: null, card: null, pulse: 0, busy: false };
  private looked = 0;
  private asking = 0;
  private fresh = new Set<string>();
  /** How each place that has a mark was kept when it was drawn: one that is kept anew is looked for anew. */
  private drawn = new Map<string, string>();
  private off: { task: KeptTask; places: Place[] } | null = null;
  private timers: Record<string, ReturnType<typeof setTimeout> | undefined> = {};
  private offs: (() => void)[];

  constructor(private readonly host: EditorHost) {
    this.store = new TaskStore(mini.kv ?? null, () => { this.draw(); this.say(); });
    this.snap = this.make();
    const focus = () => { void this.look(); }, hide = () => { void this.store.flush(); };
    window.addEventListener("focus", focus);
    window.addEventListener("pagehide", hide);
    this.offs = [
      mini.on("context", () => this.enter()),
      mini.on("visibility", (seen) => { if (!seen) { hide(); return; } void this.store.look(); void this.look(); }),
      mini.on("command", (c) => { if (c.name === "toast.action" && (c.args as { action?: unknown } | undefined)?.action === UNDO) this.undoOff(); }),
      () => window.removeEventListener("focus", focus), () => window.removeEventListener("pagehide", hide),
    ];
    this.enter();
  }

  subscribe = (fn: () => void): (() => void) => { this.subs.add(fn); return () => { this.subs.delete(fn); }; };
  private make(): Snap { const { kept } = this.store; return { ...this.ui, kept, now: kept.now ?? null }; }
  private say(ui: Partial<TaskDesk["ui"]> = {}): void {
    if (this.stopped) return;
    this.ui = { ...this.ui, ...ui };
    this.snap = this.make();
    for (const fn of [...this.subs]) fn();
  }

  /** The board of where the person is now. */
  private enter(): void {
    this.turn++; this.looked = 0; this.off = null; this.drawn.clear();
    this.ui = { ...this.ui, here: null, board: null, panel: null, card: null, busy: false };
    const { context } = mini;
    this.ready = this.store.open(context, context.workspace);
    void this.ready.then(() => this.look());
  }
  stop(): void {
    void this.store.flush();
    this.stopped = true; this.turn++;
    for (const off of this.offs) off();
    for (const t of Object.values(this.timers)) clearTimeout(t);
    this.subs.clear();
    const v = this.host.view();
    if (v) showPlaces(v, null, null);
  }

  // ---------------------------------------------------------------- the Board

  /** Ask the Board for its tasks: when there is something kept for one, or (`asked`) the person wants to pick one. Never on a timer. */
  async look(asked = false): Promise<void> {
    const { kept } = this.store;
    if (this.stopped || (!asked && !kept.now && !kept.tasks.length) || (!asked && Date.now() - this.looked < AGAIN_MS)) return;
    this.looked = Date.now();
    const turn = this.turn, mine = ++this.asking;
    if (!this.ui.board || (asked && this.ui.board.kind === "none")) this.say({ board: { kind: "asking" } });
    const board = await askBoard();
    if (turn !== this.turn || mine !== this.asking || this.stopped) return;
    this.say({ board });
    this.draw();
    if (board.kind === "tasks") { const said = new Map(board.tasks.map((t) => [t.id, t])); this.store.change((k) => heard(k, said)); }
  }
  /** What the Board says of a task: its column, and whether it is done or not there any more. */
  about(id: string): { column: string; is: "open" | "done" | "gone" } {
    const { board } = this.ui, t = board?.kind === "tasks" ? board.tasks.find((x) => x.id === id) : undefined;
    if (t) return { column: t.column, is: t.done ? "done" : "open" };
    return { column: "", is: board?.kind === "tasks" && board.all ? "gone" : taskOf(this.store.kept, id)?.done ? "done" : "open" };
  }

  // ---------------------------------------------------------------- the task in hand

  take(task: TaskRef | null): void { this.store.change((k) => inHand(k, task)); }
  openPicker(add?: { path: string; lines: Range }): void {
    this.host.makeRoom();
    this.say({ panel: { kind: "pick", ...(add ? { add } : {}) }, card: null });
    void this.look(true);
  }
  openList(task: TaskRef): void {
    this.host.makeRoom();
    this.say({ panel: { kind: "list", task }, card: null });
    void this.look();
  }
  closePanel = (): void => { if (this.ui.panel) this.say({ panel: null, busy: false }); };
  closeCard = (): void => { if (this.ui.card) this.say({ card: null }); };
  /** The Board asks to see the code of a task (`params: { taskCode: { id, title } }`). */
  show(params: unknown): void { const task = readRef((params as { taskCode?: unknown } | null | undefined)?.taskCode); if (task) void this.ready.then(() => this.openList(task)); }

  pick(task: TaskRef): void {
    const { panel } = this.ui, add = panel?.kind === "pick" ? panel.add : undefined;
    this.closePanel();
    if (add) void this.add(task, add); else this.take(task);
  }
  /** Make a task with this title through Mini's own hand-off, then pick it. */
  async makeTask(title: string): Promise<void> {
    if (this.ui.busy) return;
    const turn = this.turn, { panel } = this.ui;
    this.say({ busy: true });
    let r: Awaited<ReturnType<typeof mini.intents.send>> | null = null;
    try { r = await mini.intents.send({ intent: "create.task", data: { title } }); } catch { /* said below */ }
    if (turn !== this.turn || this.stopped) return;
    this.say({ busy: false });
    const task = r?.ok ? madeTask(r.output) : null;
    if (task) { if (this.ui.panel === panel) this.pick(task); void this.look(true); }
    else if (r?.status === "cancelled") return;
    else if (r?.status === "pending") mini.ui.toast("The task waits for your approval in Mini. Pick it here once it is on the board.");
    else if (r?.ok) { mini.ui.toast("The task was handed on. Pick it here once it is on the board."); void this.look(true); }
    else mini.ui.toastError(r?.status === "none" ? "No app here can take a task. Board can, once it is installed." : r?.error?.message ?? "The task was not made. Try again.");
  }

  // ---------------------------------------------------------------- what is kept

  /** A file was saved from this pane: `before` is what was last known to be on disk. */
  saved(path: string, before: Text | null, after: Text): void {
    if (!mayKeep(path)) return;
    const others = othersNow(this.host.stateOf(path)), at = Date.now(), turn = this.turn;
    this.work = this.work.then(async () => {
      await this.ready;
      const { kept } = this.store, task = kept.now ?? null;
      if (turn !== this.turn || (!task && !kept.tasks.some((t) => t.places.some((p) => p.path === path)))) return;
      const s = { path, before: before?.toJSON() ?? [], after: after.toJSON(), spans: await spans(path, after.toString()), at, seed: seed(), others };
      if (turn !== this.turn) return;
      let fresh: string[] = [];
      const change = (k: Kept): Kept => {
        const r = afterSave(inHand(k, task), s), next = inHand(r.kept, k.now ?? null);
        fresh = r.fresh;
        return JSON.stringify(next) === JSON.stringify(k) ? k : next;
      };
      change(kept);
      if (fresh.length) this.arrive(fresh);
      this.store.change(change);
    }).catch((e: unknown) => { console.warn("[editor] could not keep the code of the task", e); });
  }
  /** New places draw themselves once, and the chip's dot says so. */
  private arrive(ids: readonly string[]): void {
    this.fresh = new Set(ids);
    this.ui = { ...this.ui, pulse: this.ui.pulse + 1 };
    this.later("fresh", FRESH_MS, () => { this.fresh.clear(); this.draw(); });
  }

  /** The selected lines, for the task in hand or for one to pick. */
  addLines(lines: Range): void {
    const path = this.host.front(), { now: task } = this.snap;
    if (!path) return;
    if (task) void this.add(task, { path, lines }); else this.openPicker({ path, lines });
  }
  private async add(task: TaskRef, { path, lines }: { path: string; lines: Range }): Promise<void> {
    const doc = this.host.stateOf(path)?.doc, turn = this.turn;
    if (!doc) return;
    await this.ready;
    const s = { path, lines: doc.toJSON(), spans: await spans(path, doc.toString()), at: Date.now(), seed: seed() };
    if (turn !== this.turn) return;
    const r = addByHand(this.store.kept, task, s, lines);
    if (r.already) { mini.ui.toast(`${lines.line === lines.to ? "This line is" : "These lines are"} already in ${quoted(task)}`); return; }
    if (r.kept === this.store.kept) { mini.ui.toast("Those lines are empty, so there is nothing to add"); return; }
    if (r.fresh.length) this.arrive(r.fresh);
    this.store.change((k) => addByHand(k, task, s, lines).kept);
    mini.ui.toast(`Added ${linesWords(lines)} to ${quoted(task)}`);
    if (!this.ui.board) void this.look();
  }

  /** Lines that belong to a task by themselves (the comment it was made from, ../todos): kept with it, and nothing is said. */
  async keep(task: TaskRef, path: string, lines: readonly string[], at: Range): Promise<void> {
    const turn = this.turn;
    await this.ready;
    const s = { path, lines, spans: await spans(path, lines.join("\n")), at: Date.now(), seed: seed() };
    if (turn !== this.turn) return;
    this.store.change((k) => addByHand(k, task, s, at).kept);
    void this.look(true);
  }

  takeOff(taskId: string, ids: readonly string[]): void {
    const task = taskOf(this.store.kept, taskId), gone = new Set(ids), places = task?.places.filter((p) => gone.has(p.id)) ?? [];
    if (!task || !places.length) return;
    this.off = { task, places };
    this.closeCard();
    this.store.change((k) => takeOff(k, taskId, gone));
    mini.ui.toast(`Taken off ${quoted(task)}`, UNDO);
  }
  private undoOff(): void {
    const { off } = this;
    this.off = null;
    if (off) this.store.change((k) => putBack(k, off.task, off.places));
  }
  moved(from: string, to: string): void { this.store.change((k) => renamed(k, from, to)); }

  // ---------------------------------------------------------------- in the text

  /** Another file is in front, or the same one was read again. */
  frontChanged(): void { this.closeCard(); this.draw(); }

  private calls = {
    onPress: (v: EditorView, shown: Shown, line: { top: number; height: number }) => {
      v.focus(); // the card gives the focus back to where it was: the text
      const top = v.documentTop + line.top;
      this.openCard(shown, v.contentDOM.getBoundingClientRect().left, { top, bottom: top + line.height });
    },
    onEdit: () => {
      if (this.ui.card) queueMicrotask(this.closeCard);
      this.later("edit", EDIT_MS, () => this.draw());
    },
    onMove: () => this.place(),
  };

  private draw(): void { this.mark(); this.place(); }
  /** The marks of the file in front: those of every open task, where their lines are now. */
  private mark(): void {
    const v = this.host.view(), path = this.host.front();
    if (!v || this.stopped || !this.host.settled()) return;
    if (!path) { if (hasPlaces(v.state)) showPlaces(v, [], this.calls); return; }
    const { doc } = v.state, had = new Map(shownNow(v.state).map((s) => [s.place, s])), list: Shown[] = [];
    for (const t of this.store.kept.tasks) {
      if (this.about(t.id).is !== "open") continue;
      for (const p of t.places) {
        if (p.path !== path) continue;
        const was = had.get(p.id), as = record(p), r = was && this.drawn.get(p.id) === as ? null : now(doc, p);
        this.drawn.set(p.id, as);
        const at = r ? { from: doc.line(r.line).from, to: doc.line(r.to).to } : was ? { from: was.from, to: was.to } : null;
        if (at && at.from < at.to) list.push({ place: p.id, task: t.id, title: t.title, name: p.whole ? "the whole file" : p.name ?? "", hue: hueOf(t.id), ...at, fresh: this.fresh.has(p.id) });
      }
    }
    showPlaces(v, list, this.calls);
  }
  /** Whose line the caret is on. */
  private place(): void {
    if (!this.host.settled()) return;
    const v = this.host.view(), shown = v && !this.store.kept.now && this.host.front() ? atCaret(v.state)[0] : undefined, was = this.ui.here;
    if (shown?.place === was?.place && shown?.title === was?.task.title) return;
    this.say({ here: shown ? { task: { id: shown.task, title: shown.title }, place: shown.place } : null });
  }

  /** The card of a place that is drawn, under a line of it. */
  private openCard(shown: Shown, x: number, at: { top: number; bottom: number }, up?: boolean): void {
    const task = taskOf(this.store.kept, shown.task), place = task?.places.find((p) => p.id === shown.place), doc = this.host.view()?.state.doc;
    if (!task || !place || !doc) return;
    const tall = 170, above = up ?? (at.bottom + tall > window.innerHeight && at.top - tall > 0);
    this.say({ card: { task: { id: task.id, title: task.title }, place, lines: { line: doc.lineAt(shown.from).number, to: doc.lineAt(shown.to).number }, x: Math.max(8, x), y: above ? at.top - 4 : at.bottom + 4, up: above } });
  }
  /** The card of the place the caret is in, over the chip that names it. */
  cardHere(x: number, top: number): void {
    const v = this.host.view(), shown = v && shownNow(v.state).find((s) => s.place === this.ui.here?.place);
    if (shown) this.openCard(shown, x, { top, bottom: top }, true);
  }

  /** To a place, wherever it is now. Answers whether its lines are there. */
  async go(place: Place): Promise<boolean> {
    const turn = this.turn;
    this.closePanel();
    this.closeCard();
    try { await this.host.open(place.path); } catch { return false; } // the Editor says why itself
    const doc = this.host.stateOf(place.path)?.doc, v = this.host.view();
    if (turn !== this.turn || !doc || !v) return false;
    const drawn = shownNow(v.state).find((s) => s.place === place.id), here = drawn ? { line: doc.lineAt(drawn.from).number, to: doc.lineAt(drawn.to).number } : now(doc, place);
    let line = here?.line;
    if (!line) {
      const part = place.name ? (await spans(place.path, doc.toString())).find((s) => s.name === place.name) : undefined;
      if (turn !== this.turn) return false;
      line = part?.line ?? Math.min(place.line, doc.lines);
      mini.ui.toast(part ? `Those lines changed since. This is ${part.name}, where they were.` : "Those lines changed since. This is where they were.");
    }
    await this.host.open(place.path, line).catch(() => {});
    const core = loadedEditorCore(), at = this.host.view();
    if (here && core && at === v && v.state.doc.eq(doc)) lightPlace(doc.line(here.line).from, doc.line(here.to).to, (lit) => v.dispatch({ effects: core.placeLitEffect.of(lit) }), () => this.host.view() === v && this.host.front() === place.path);
    v.focus();
    return !!here;
  }
  /** The task these lines were written for, done or not; the one kept last when there are several. */
  whose(path: string, line: number, doc: Text): TaskRef | null {
    let best: { task: TaskRef; at: number } | null = null;
    for (const t of this.store.kept.tasks) for (const p of t.places) {
      if (p.path !== path || (best && best.at >= p.at)) continue;
      const r = now(doc, p);
      if (r && r.line <= line && line <= r.to) best = { task: { id: t.id, title: t.title }, at: p.at };
    }
    return best?.task ?? null;
  }

  /** From the card to the task's next place, whichever file it is in, and its card. */
  async next(from: Card): Promise<void> {
    const all = byFile(taskOf(this.store.kept, from.task.id)?.places ?? []).flatMap((f) => f.places), i = all.findIndex((p) => p.id === from.place.id), to = all[(i + 1) % all.length];
    if (!to || !(await this.go(to))) return;
    // Once the text has moved, so the card lands under the lines it is about.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const v = this.host.view(), shown = v && this.host.front() === to.path ? shownNow(v.state).find((s) => s.place === to.id) : undefined;
      if (!v || !shown || this.stopped || this.ui.panel) return;
      const line = v.coordsAtPos(shown.from, 1);
      if (line) this.openCard(shown, v.contentDOM.getBoundingClientRect().left, line);
    }));
  }

  // ---------------------------------------------------------------- the list

  /** The commits that name the task, asked of git each time; none without git. */
  commits(task: TaskRef): Promise<TaskCommit[]> { return commitsOf(gitHere, task.title).then((c) => c ?? []); }
  showCommit(sha: string): void { this.closePanel(); this.host.commit(sha); }

  /** The task's places as they are now, each file read once. */
  async rows(taskId: string): Promise<FileRows[]> {
    await this.ready;
    const files = byFile(taskOf(this.store.kept, taskId)?.places ?? []), out: FileRows[] = [];
    for (let i = 0; i < files.length; i += AT_ONCE) out.push(...await Promise.all(files.slice(i, i + AT_ONCE).map(async ({ path, places }): Promise<FileRows> => {
      const kept = (missing: "gone" | "unread"): FileRows => ({ path, missing, rows: places.map((place) => ({ place, lines: place })) });
      const state = this.host.stateOf(path);
      let text: string[], at: Marks;
      if (state) { text = state.doc.toJSON(); at = marksIn(state.doc); }
      else {
        try {
          const st = await fsx.stat(path);
          if (st.exists === false) return kept("gone");
          if (st.kind === "dir" || st.size > MAX_OPEN_BYTES) return kept("unread");
          text = (await fsx.read(path)).split(/\r\n?|\n/);
        } catch (e) { return kept(isGone(e) ? "gone" : "unread"); }
        at = marksOf(text);
      }
      const drawn = new Map(state && this.host.front() === path ? shownNow(state).map((s) => [s.place, { line: state.doc.lineAt(s.from).number, to: state.doc.lineAt(s.to).number }]) : []);
      return { path, rows: places.map((place): Row => {
        const lines = place.whole ? { line: 1, to: text.length } : drawn.get(place.id) ?? find(at, place);
        return lines ? { place, lines, code: text.slice(lines.line - 1, lines.to).find((l) => l.trim())?.trim().slice(0, 200) ?? "" } : { place, lines: place };
      }) };
    })));
    return out;
  }

  private later(name: string, ms: number, fn: () => void): void { clearTimeout(this.timers[name]); this.timers[name] = setTimeout(() => { if (!this.stopped) fn(); }, ms); }
}
