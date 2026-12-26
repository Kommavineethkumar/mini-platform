// Labs, Work through a note's commands: the notes, the one that is open, and what the shells say of its steps. Loaded when the list is
// first opened (useNoteSteps.tsx); StepsPanel.tsx draws it. Notes are read through Notes' own actions, as Terminal, only while the panel
// is there. A command goes to a prompt on the person's press and never with Enter. How it ended comes from the shell's own marks
// (lastCommand.ts), so what ran is compared with what was put there (progress.ts `sameRun`) before it counts.
import { mini } from "@mini/sdk";
import { STEPS_MAX, fillStep, stepsOf, type NoteStep, type StepValues } from "@mini/kit/src/noteSteps";
import type { LiveSession } from "../live";
import { eraseKeys } from "../seams";
import { RUNS_HEADING, runEntry } from "./noteRuns";
import { KEPT_KEY, begin, carry, ended, goOn, keep, pick, put, readKept, restore, sameRun, skip, started, tally, tick, unput, withKept, type KeptNote, type Progress, type Tally } from "./progress";

export const NOTES_APP = "dev.mini.notes";
/** As many as `notes.list.v1` gives. */
const NOTES_MOST = 500;
const LOOK_MS = 60;
/** How long a new shell gets to show its prompt. */
const PROMPT_WAIT_MS = 10_000;

export interface StepsDeps {
  /** The pane with the keyboard; undefined when there is none, or its shell ended. */
  front(): { id: string; session: LiveSession; agent: boolean; fg: boolean } | undefined;
  live(id: string): LiveSession | undefined;
  folder(id: string): string;
  broadcasting(): boolean;
  showTerminal(id: string): void;
  /** Open a session in a new tab. */
  start(cwd: string): Promise<string | null>;
  /** The app's own ways to a prompt (commandLabs.tsx, setupsLab.tsx). Handed over, so this lazy part does not bring their styles along again. */
  putAtPrompt: typeof import("../commandLabs").putAtPrompt;
  atPrompt: typeof import("../setupsLab").atPrompt;
  /** The person took the shells back: the banner says why nothing happened. True when they did. */
  held(): boolean;
}

export interface NoteRow { id: string; title: string; count: number; more: boolean; updatedAt: number; /** Worked on before. */ kept?: Tally }
export interface OpenNote {
  id: string; title: string; steps: NoteStep[];
  /** The note has more commands than are shown. */
  more: boolean;
  p: Progress;
  /** What was put at the prompt for a step, its blanks filled in. */
  asked: Map<number, string>;
  /** What the person filled in, for the next step that asks for the same. In memory only. */
  values: Record<string, string>;
  /** The results as they are now are in the note. */
  saved: boolean;
}
/** A session that has, or runs, a step's command. */
interface Watch {
  note: OpenNote; i: number; asked: string;
  /** The newest command of the session that has been looked at (`CmdEntry.n`). */
  after: number;
  /** The one that is the step's. */
  n?: number;
  /** The line as it was typed when Enter was pressed, for a shell that keeps its own words back. */
  typed?: string;
  /** What ran instead, when the person changed it. */
  ran?: string;
  /** Another command ran since, or this one failed: from here only the very same command is the step's. */
  exact: boolean;
  /** This command ran here just before, which some shells leave out of their history the second time. */
  again: boolean;
}

export type Listed = "loading" | { failed: string } | NoteRow[];

const codeOf = (e: unknown): string => String((e as { code?: unknown } | null)?.code ?? "");
/** Why Notes did not answer, in one sentence. */
export function notesProblem(e: unknown): string {
  const code = codeOf(e), message = (e as Error | null)?.message ?? "";
  if (code === "capability_not_granted" || code === "capability_not_declared" || code === "forbidden") return "Terminal is not allowed to use your notes. Allow it for Terminal in Library › Installed.";
  if (/no note with id/i.test(message)) return "This note is gone.";
  if (/in trash/i.test(message)) return "This note is in Trash.";
  if (code === "not_found") return "Notes is not installed, or it is turned off.";
  if (/agents can only read/i.test(message)) return "This note is marked so that only you can change it, in Notes.";
  if (/too long/i.test(message)) return "This note is full.";
  if (code === "denied_by_rule" || code === "request_denied" || code === "request_expired") return "It was not allowed.";
  return "Notes did not answer.";
}

interface Read { id: string; title: string; text: string; updatedAt: number }
const readNote = (v: unknown): Read | null => {
  const n = v as Partial<Read> | null;
  return n && typeof n.id === "string" && typeof n.text === "string" ? { id: n.id, title: typeof n.title === "string" && n.title.trim() ? n.title : "Untitled note", text: n.text, updatedAt: typeof n.updatedAt === "number" ? n.updatedAt : 0 } : null;
};
const read = (text: string) => { const steps = stepsOf(text, STEPS_MAX + 1); return { steps: steps.slice(0, STEPS_MAX), more: steps.length > STEPS_MAX }; };
const commandsOf = (steps: readonly NoteStep[]) => steps.map((s) => s.command);

export class StepsRun {
  list: Listed = "loading";
  open: OpenNote | null = null;
  /** The note that was asked for could not be opened. */
  problem: string | null = null;
  saving = false;
  private readonly notes = new Map<string, OpenNote>();
  private readonly watches = new Map<string, Watch>();
  /** What was put at the prompt of a session, until a command starts there. */
  private readonly there = new Map<string, string>();
  private readonly heard = new Set<() => void>();
  private queue: Promise<unknown> = Promise.resolve();
  private asking = 0;
  private closed = false;

  constructor(private readonly d: () => StepsDeps) {}

  on(fn: () => void): () => void { this.heard.add(fn); return () => { this.heard.delete(fn); }; }
  private changed(): void { for (const f of this.heard) f(); }
  /** The lab was turned off: nothing is put or written any more. */
  close(): void { this.closed = true; this.watches.clear(); }

  // ---- notes

  async load(): Promise<void> {
    const turn = ++this.asking;
    this.open = null; this.problem = null;
    if (!Array.isArray(this.list)) this.list = "loading";
    this.changed();
    try {
      const [out, kept] = await Promise.all([mini.call<{ notes?: unknown[] }>("notes.list.v1", { limit: NOTES_MOST }), this.kept()]);
      if (turn !== this.asking) return;
      const rows = (out.notes ?? []).flatMap((v): NoteRow[] => {
        const n = readNote(v);
        if (!n || !/`|~~~/.test(n.text)) return [];
        const { steps, more } = read(n.text), known = this.notes.get(n.id), was = kept.find((k) => k.id === n.id);
        if (!steps.length) return [];
        const t = known ? tally(known.p) : was ? tally(restore(was, commandsOf(steps))) : undefined;
        return [{ id: n.id, title: n.title, count: steps.length, more, updatedAt: n.updatedAt, ...(t && t.done + t.skipped + t.failed > 0 ? { kept: t } : {}) }];
      });
      const last = kept[0]?.id;
      this.list = rows.sort((a, b) => Number(b.id === last) - Number(a.id === last) || b.updatedAt - a.updatedAt);
    } catch (e) {
      if (turn !== this.asking) return;
      this.list = { failed: notesProblem(e) };
    }
    this.changed();
  }

  /** Open a note, or read the open one again: it may have been changed in Notes meanwhile. */
  async show(id: string): Promise<void> {
    const turn = ++this.asking;
    const known = this.notes.get(id);
    this.problem = null;
    if (known) this.open = known; else if (this.open?.id !== id) this.open = null;
    this.changed();
    try {
      const [out, kept] = await Promise.all([mini.call<{ note?: unknown }>("notes.get.v1", { id }), known ? [] : this.kept()]);
      if (turn !== this.asking) return;
      const n = readNote(out.note);
      if (!n) throw new Error("No note with id");
      const { steps, more } = read(n.text), commands = commandsOf(steps);
      if (known) this.changedTo(known, n.title, steps, more);
      else this.notes.set(id, { id, title: n.title, steps, more, p: restore(kept.find((k) => k.id === id), commands), asked: new Map(), values: {}, saved: false });
      this.open = this.notes.get(id) ?? null;
    } catch (e) {
      if (turn !== this.asking) return;
      // One that was read before stays: its commands are still what the person is working through.
      if (!known) this.problem = notesProblem(e);
    }
    this.changed();
  }
  private changedTo(note: OpenNote, title: string, steps: NoteStep[], more: boolean): void {
    const from = commandsOf(note.steps), commands = commandsOf(steps);
    note.title = title; note.more = more; note.steps = steps;
    if (from.length === commands.length && from.every((c, i) => c === commands[i])) return;
    const { p, to } = carry(note.p, from, commands);
    note.p = p;
    note.asked = new Map([...note.asked].flatMap(([i, c]) => { const k = to[i]; return k === undefined ? [] : [[k, c] as const]; }));
    for (const [id, w] of this.watches) if (w.note === note) { const k = to[w.i]; if (k === undefined) this.watches.delete(id); else w.i = k; }
  }
  /** Terminal is in front again. */
  async again(): Promise<void> { if (this.open) await this.show(this.open.id); }

  // ---- what is kept, on this device

  private async kept(): Promise<KeptNote[]> { await this.queue; return readKept(await mini.kv.get<unknown>(KEPT_KEY).catch(() => undefined)); }
  private set(note: OpenNote, p: Progress): void {
    if (p === note.p) return;
    note.p = p; note.saved = false;
    this.changed();
    // From what is stored now, one after the other: another Terminal view may keep its own notes there.
    const mine = keep(note.id, commandsOf(note.steps), p, Date.now());
    this.queue = this.queue.then(async () => { if (!this.closed) await mini.kv.set(KEPT_KEY, withKept(readKept(await mini.kv.get<unknown>(KEPT_KEY)), mine)); }).catch(() => { /* not remembered */ });
  }

  // ---- the person's presses

  pick(i: number): void { if (this.open) { this.open.p = pick(this.open.p, i); this.changed(); } }
  skip(i: number): void { this.leave(i, skip); }
  tick(i: number): void { this.leave(i, tick); }
  private leave(i: number, how: (p: Progress, i: number) => Progress): void {
    const note = this.open;
    if (!note) return;
    for (const [id, w] of this.watches) if (w.note === note && w.i === i) this.watches.delete(id);
    this.set(note, how(note.p, i));
  }
  goOn(i: number): void { if (this.open) this.set(this.open, goOn(this.open.p, i)); }
  startOver(): void {
    const note = this.open;
    if (!note) return;
    for (const [id, w] of this.watches) if (w.note === note) this.watches.delete(id);
    note.asked.clear();
    this.set(note, begin(note.steps.length));
  }

  /** The session in front can take a command now, or something runs there, so a step needs a tab of its own. */
  busy(): boolean {
    const f = this.d().front();
    if (!f) return true;
    const now = f.session.rerunNow(f.agent);
    // With no marks from the shell, the host's word on the program in front is all there is.
    return now.accepting && (now.fullscreen || now.running || now.agent || now.secret || (!now.heard && f.fg));
  }
  /** Secrets are covered in the terminal in front, so they are here too. */
  covering(): boolean { return !!this.d().front()?.session.covering; }
  /** The shell in front has shown a prompt without saying so: it will not say how a command ends either. */
  silent(): boolean {
    const f = this.d().front();
    return !!f && f.session.accepting && !f.session.integrated && !f.session.last.log.heard;
  }

  /** Put step `i` at a prompt. True when it is there. */
  async put(i: number, values: StepValues = {}): Promise<boolean> {
    const note = this.open, step = note?.steps[i], d = this.d();
    if (!note || !step || step.cannot || d.held()) return false;
    Object.assign(note.values, values);
    const asked = step.fill.length ? fillStep(step.command, values) : step.command;
    const f = d.front();
    const id = f && !this.busy() ? await this.here(f, asked) : await this.inNewTab(asked, f ? d.folder(f.id) : "");
    if (!id || this.closed) return false;
    const s = d.live(id), was = this.watches.get(id), entry = s?.last.entry;
    for (const [k, w] of this.watches) if (w.note === note && w.i === i) this.watches.delete(k);
    if (was && was.note !== note) this.set(was.note, unput(was.note.p, was.i));
    this.watches.set(id, { note, i, asked, after: entry?.n ?? 0, exact: false, again: !!was && was.asked === asked && was.n !== undefined && was.n === entry?.n });
    note.asked.set(i, asked);
    this.there.set(id, asked);
    this.set(note, put(note.p, i));
    return true;
  }

  private async here(f: { id: string; session: LiveSession; agent: boolean }, asked: string): Promise<string | null> {
    const { session: s, id } = f, d = this.d(), no = (why: string) => { mini.ui.toast(why); return null; };
    const now = s.rerunNow(f.agent), mine = this.there.get(id);
    if (!now.accepting) return no("This shell is not connected. Nothing was put at the prompt");
    d.showTerminal(id);
    // What this put there before, untouched, makes way; what the person typed never does.
    if (mine && s.typedNow === mine) { if (mine === asked) return id; s.seamKeys(eraseKeys(mine)); }
    else if (now.typed) return no("Something is typed at the prompt already. Clear it, then press again");
    // One line goes to this shell alone, also in a tab where typing goes to every pane.
    const there = asked.includes("\n") ? await d.putAtPrompt(s, asked, d.broadcasting(), () => {}) : s.seamPaste(asked);
    return there ? id : asked.includes("\n") ? null : no("The shell did not take it. Nothing was put at the prompt");
  }
  private async inNewTab(asked: string, cwd: string): Promise<string | null> {
    const d = this.d(), id = await d.start(cwd);
    if (!id) return null; // the banner says why
    const until = Date.now() + PROMPT_WAIT_MS;
    for (let ready = 0; Date.now() < until && !this.closed;) {
      await new Promise((r) => setTimeout(r, 100));
      const s = d.live(id);
      if (!s || s.ended || s.typedNow) break; // the person began a line of their own
      ready = d.atPrompt(s) ? ready + 1 : 0;
      if (ready < 2) continue; // the mark comes just before the prompt is drawn
      if (asked.includes("\n") ? await d.putAtPrompt(s, asked, false, () => {}) : s.seamPaste(asked)) return id;
      break;
    }
    if (!this.closed) mini.ui.toast("The new terminal was not ready, so nothing was put at its prompt");
    return null;
  }

  // ---- what the shells say

  /** Enter was pressed at a prompt with this line. */
  entered(line: string, id: string): void { const w = this.watches.get(id); if (w) w.typed = line; }
  /** A command started. The shell may name it a moment later, so it is looked at then. */
  started(id: string): void { this.there.delete(id); if (this.watches.has(id)) setTimeout(() => this.look(id), LOOK_MS); }
  finished(id: string): void { this.look(id); }
  /** Sessions come and go: a step whose shell is gone does not run any more. */
  check(): void {
    for (const [id, w] of [...this.watches]) {
      const s = this.d().live(id);
      if (s && !s.ended) continue;
      this.watches.delete(id);
      if (w.n !== undefined && w.note.p.steps[w.i]?.state === "running") this.set(w.note, ended(w.note.p, w.i, null, null, w.ran));
      else this.set(w.note, unput(w.note.p, w.i));
    }
  }

  private look(id: string): void {
    const w = this.watches.get(id), e = this.d().live(id)?.last.entry;
    if (!w || !e || this.closed) return;
    if (e.n !== w.n) {
      if (e.n <= w.after) return;
      // The shell went on without saying how the last one ended.
      if (w.n !== undefined && w.note.p.steps[w.i]?.state === "running") this.set(w.note, ended(w.note.p, w.i, null, null, w.ran));
      const typed = w.asked.includes("\n") ? undefined : w.typed, ran = e.command ?? typed;
      // It has no words of its own yet, and may still get them.
      if (ran === undefined && e.running && e.untold === "unnamed") return;
      const is = ran !== undefined ? sameRun(w.asked, ran) : e.untold === "private" && w.again ? "same" : null;
      const repeated = is === "same" || (ran !== undefined && w.ran !== undefined && sameRun(w.ran, ran) === "same");
      w.after = e.n;
      delete w.typed;
      if (!is || (w.exact && !repeated)) {
        // The person ran something else: that says nothing about this step, which waits for its turn again.
        w.exact = true;
        this.set(w.note, unput(w.note.p, w.i));
        return;
      }
      w.n = e.n;
      if (is === "changed") w.ran = ran ?? ""; else delete w.ran;
      this.set(w.note, started(w.note.p, w.i, e.startedAt, w.ran));
    }
    if (e.running || w.note.p.steps[w.i]?.state !== "running") return;
    const ms = e.startedAt !== null && e.endedAt !== null ? e.endedAt - e.startedAt : null;
    const next = ended(w.note.p, w.i, e.exit, ms, w.ran);
    if (next.steps[w.i]?.state === "failed") w.exact = true; else this.watches.delete(id);
    this.set(w.note, next);
  }
  /** The step's failure is still the last thing that ran in that session, so the Agent can be asked about it. */
  failedIn(i: number): string | null {
    for (const [id, w] of this.watches) if (w.note === this.open && w.i === i && w.n !== undefined && this.d().live(id)?.last.entry?.n === w.n) return id;
    return null;
  }

  // ---- back into the note

  /** Write how it went into the note. The change that takes it back, or null when Notes offers none; undefined when nothing was saved. */
  async save(): Promise<{ action: string; input: unknown } | null | undefined> {
    const note = this.open;
    if (!note || this.saving) return undefined;
    this.saving = true; this.changed();
    try {
      const p = note.p, text = runEntry(note.steps.map((s, i) => note.asked.get(i) ?? s.command), p, Date.now());
      await mini.call("notes.get.v1", { id: note.id }); // a note in Trash could be written to, and nobody would see it
      const out = await mini.call<{ undo?: { action?: unknown; input?: unknown } }>("notes.append.v1", { id: note.id, text, heading: RUNS_HEADING, at: "top" });
      note.saved = note.p === p;
      return typeof out.undo?.action === "string" ? { action: out.undo.action, input: out.undo.input } : null;
    } catch (e) {
      mini.ui.toastError(`${notesProblem(e)} Nothing was saved.`);
      return undefined;
    } finally { this.saving = false; this.changed(); }
  }
  async undoSave(id: string, undo: { action: string; input: unknown }): Promise<void> {
    try {
      await mini.call(undo.action, undo.input);
      const note = this.notes.get(id);
      if (note) { note.saved = false; this.changed(); }
      mini.ui.toast("The note is as it was before");
    } catch (e) {
      mini.ui.toastError(codeOf(e) === "conflict" || /changed since/i.test((e as Error).message) ? "The note changed since, so it was left as it is" : `${notesProblem(e)} The note was left as it is.`);
    }
  }
}
