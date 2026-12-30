// Where the person last worked, per workspace: the line of the last edit, and when the Editor was last used. The project widget
// begins with it, and "Where you left off in the code" (Labs, ./leftoff) speaks of it after a break. With "Files for each branch"
// (Labs, ./branchfiles) also what was open on each git branch. Where each file was left is leftAt.ts; which ones are open, session.ts.
//
// Kept in the host key-value store (storage.kv, already scoped to app and workspace): a path, numbers and times, never a file's
// text. Best effort: a refused read or write is logged and nothing more. A write reads first and adds to what is there, so two
// Editor panes both keep theirs; on the way out (the page hides) there is no time for that, so what this pane knows is sent in one call.
import { fileToOpen } from "./openPath";
import { type BranchSet, readSets, setsTogether } from "./branchfiles/sets";
import { maySecret } from "./gitchanges/secrets";
import { lineHash, type Spot } from "./sameLine";
import { textHash } from "./undo";
import { movedPath } from "./kinMoves";
import type { RecentKv } from "./recent";

export interface LastEdit extends Spot { path: string; at: number }
export interface LastWork {
  edit?: LastEdit;
  /** When the Editor was last used here. */
  used?: number;
  /** When "Where you left off" was last shown. */
  told?: number;
  /** The files Editor views were opened for (`askMark`), newest first: Mini keeps that with a view and says it again after a restart. */
  asked?: string[];
  /** What was open on each git branch, newest first (./branchfiles). */
  branches?: BranchSet[];
}

export const WORK_PREFIX = "editor.lastwork.v1:";
export const WORK_WRITE_DELAY_MS = 900;
/** Being used is written this often at most; leaving writes it as it is. */
export const USED_EVERY_MS = 60_000;
const MAX_ASKED = 12, TRIES = 4;

export const workKey = (workspace: string): string => `${WORK_PREFIX}${encodeURIComponent(workspace)}`;

// ------------------------------------------------------------------ plain data

/** A view asked to open a file (at a line), or the code of a task: the same view and the same ask read the same. Undefined for a view opened for neither. */
export function askMark(instance: string | undefined, params: unknown): string | undefined {
  const sent = params as { intent?: unknown; data?: unknown; path?: unknown; line?: unknown; column?: unknown; part?: unknown; draft?: unknown; taskCode?: { id?: unknown } | null } | null | undefined, task = sent?.taskCode?.id;
  // A part of a page (./frompage) is looked for once: the card it had is not news after a restart.
  if (sent?.part && typeof sent.part === "object") return lineHash(`${instance ?? ""} ${JSON.stringify(sent.part).slice(0, 4000)}`);
  const p: { path?: unknown; line?: unknown; column?: unknown } | null | undefined = sent?.intent === "open.file" ? fileToOpen(sent.data) : sent; // from another app
  // A text handed over (a selection, a snippet): kept with the view as it first was, whatever was made of it since.
  const text = (sent?.intent === "share.text" ? sent.data : sent?.draft) as { text?: unknown; title?: unknown } | null | undefined;
  if (typeof text?.text === "string") return instance ? textHash(`${instance} text ${String(text.title ?? "")} ${text.text}`).slice(1, 9) : undefined;
  if (typeof task === "string" && task) return lineHash(`${instance ?? ""} task ${task}`);
  return typeof p?.path === "string" && p.path ? lineHash(`${instance ?? ""} ${p.path} ${p.line ?? ""} ${p.column ?? ""}`) : undefined;
}

const isPath = (p: unknown): p is string => typeof p === "string" && p.length > 0 && p.length <= 4096 && !p.startsWith("draft:");
const whole = (n: unknown): number | undefined => (typeof n === "number" && Number.isInteger(n) && n >= 1 ? n : undefined);
const time = (n: unknown): number | undefined => (typeof n === "number" && Number.isFinite(n) && n > 0 ? n : undefined);
const short = (s: unknown): s is string => typeof s === "string" && s.length > 0 && s.length <= 8;

/** What was kept, read back defensively: what is not sound is left out. */
export function readWork(raw: unknown): LastWork {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>, e = (v.edit && typeof v.edit === "object" ? v.edit : {}) as Record<string, unknown>;
  const line = whole(e.line), at = time(e.at), used = time(v.used), told = time(v.told), asked = Array.isArray(v.asked) ? v.asked.filter(short).slice(0, MAX_ASKED) : [];
  const branches = readSets(v.branches);
  return {
    ...(isPath(e.path) && line && at ? { edit: { path: e.path, line, column: whole(e.column) ?? 1, at, ...(short(e.hash) ? { hash: e.hash } : {}) } } : {}),
    ...(used ? { used } : {}), ...(told ? { told } : {}), ...(asked.length ? { asked } : {}), ...(branches.length ? { branches } : {}),
  };
}

/** Both together: the newer edit, the later times, of each branch the newer set; what `b` was asked for first. */
export function together(a: LastWork, b: LastWork): LastWork {
  const edit = a.edit && b.edit ? (b.edit.at >= a.edit.at ? b.edit : a.edit) : a.edit ?? b.edit;
  const used = Math.max(a.used ?? 0, b.used ?? 0), told = Math.max(a.told ?? 0, b.told ?? 0), asked = [...new Set([...(b.asked ?? []), ...(a.asked ?? [])])].slice(0, MAX_ASKED);
  const branches = setsTogether(a.branches ?? [], b.branches ?? []);
  return { ...(edit ? { edit } : {}), ...(used ? { used } : {}), ...(told ? { told } : {}), ...(asked.length ? { asked } : {}), ...(branches.length ? { branches } : {}) };
}

/** After `from` became `to`. */
export function workMoved(work: LastWork, from: string, to: string): LastWork {
  const path = work.edit && movedPath(work.edit.path, from, to);
  return work.edit && path ? { ...work, edit: { ...work.edit, path } } : work;
}

// ------------------------------------------------------------------ kept

export class LastWorkStore {
  private ws = "";
  private work: LastWork = {};
  private ready: Promise<void> = Promise.resolve();
  private loaded = false;
  private dirty = false;
  private written = 0;
  private moves: [string, string][] = [];
  /** Branches that are gone, until what is stored has lost them too. */
  private lost = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private writing: Promise<void> = Promise.resolve();
  private before = 0;
  private delay: number;
  private now: () => number;
  private log: (msg: string, err?: unknown) => void;
  /** Heard on every edit (./leftoff puts its card away). */
  onEdit?: () => void;

  /** `may`: false while the Editor's storage is taken back (accessTaken.ts). */
  constructor(private kv: RecentKv | null, private may: () => boolean, opts: { delayMs?: number; now?: () => number; log?: (msg: string, err?: unknown) => void } = {}) {
    this.delay = opts.delayMs ?? WORK_WRITE_DELAY_MS;
    this.now = opts.now ?? (() => Date.now());
    this.log = opts.log ?? ((msg, err) => console.warn(`[editor] ${msg}`, err));
  }

  /** Read what is kept for `workspace`, once `after` is done. What this pane knew of another one is sent first. Never throws. */
  open(workspace: string, after?: Promise<unknown>): Promise<void> {
    if (workspace === this.ws && (this.loaded || !this.kv)) return this.ready;
    this.flush();
    this.ws = workspace; this.work = {}; this.loaded = this.dirty = false; this.before = 0; this.moves = []; this.lost.clear();
    const kv = this.kv;
    if (!kv) return this.ready;
    this.ready = (async () => {
      try {
        await after?.catch(() => {});
        const stored = readWork(await kv.get(workKey(workspace), workspace));
        if (this.ws !== workspace) return;
        this.before = Math.max(stored.used ?? 0, stored.edit?.at ?? 0);
        this.work = together(stored, this.work);
        this.loaded = true;
      } catch (e) { this.log("could not read where you last worked", e); }
    })();
    return this.ready;
  }

  /** The person moved the caret or scrolled. */
  use(): void {
    const at = this.now();
    this.work.used = at;
    if (at - this.written < USED_EVERY_MS) return;
    this.written = at;
    this.change({});
  }

  /** The person typed in `path`, at this place in it. */
  edited(path: string, spot: Spot): void {
    if (!isPath(path)) return;
    const { line, column, hash } = spot, at = this.now();
    this.change({ used: at, edit: { path, line, column, at, ...(hash && !maySecret(path) ? { hash } : {}) } });
    this.onEdit?.();
  }

  moved(from: string, to: string): void {
    this.moves.push([from, to]);
    this.change(workMoved(this.work, from, to));
  }

  /** Whether the view had already opened the file it is asked for, before it was closed or Mini quit. */
  async askedBefore(mark: string | undefined): Promise<boolean> {
    await this.ready;
    return !!mark && !!this.work.asked?.includes(mark);
  }
  /** The same, read at once: before the tabs are back. */
  async askedIn(workspace: string, mark: string | undefined): Promise<boolean> {
    if (!mark || !this.kv) return false;
    try { return !!readWork(await this.kv.get(workKey(workspace), workspace)).asked?.includes(mark); } catch { return false; }
  }
  asksFor(mark: string | undefined): void {
    if (mark && this.work.asked?.[0] !== mark) this.change({ asked: [mark, ...(this.work.asked ?? []).filter((m) => m !== mark)].slice(0, MAX_ASKED) });
  }

  /** "Where you left off" was shown: not again today. */
  told(): void { this.change({ told: this.now() }); }

  /** What is open on a branch. `later`: only the cursor moved, so it goes with the next write or on the way out. */
  branch(set: BranchSet, later = false): void {
    this.lost.delete(set.name);
    this.work.branches = setsTogether(this.work.branches ?? [], [set]);
    if (!later) this.change({}); else if (this.kv) this.dirty = true;
  }
  /** The repository no longer has these branches. */
  branchesGone(names: readonly string[]): void {
    if (!names.length) return;
    for (const n of names) this.lost.add(n);
    this.change({ branches: (this.work.branches ?? []).filter((s) => !this.lost.has(s.name)) });
  }

  /** What is kept for the workspace has been read, or can't be. */
  get read(): Promise<void> { return this.ready; }

  /** What is known now. `before`: when the Editor was last used in this workspace before this view opened it. */
  get facts(): { edit?: LastEdit; told?: number; before: number; used: number; branches: readonly BranchSet[] } {
    return { branches: this.work.branches ?? [], edit: this.work.edit, told: this.work.told, before: this.before, used: Math.max(this.before, this.work.used ?? 0) };
  }

  private change(what: LastWork): void {
    this.work = { ...this.work, ...what };
    if (!this.kv) return;
    this.dirty = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; this.write(); }, this.delay);
  }

  private write(): void {
    const kv = this.kv, ws = this.ws;
    if (!kv || !this.dirty || !this.may()) return;
    this.writing = this.writing.then(async () => {
      if (ws !== this.ws || !this.dirty) return;
      const moves = this.moves.splice(0), lost = new Set(this.lost), key = workKey(ws);
      this.lost.clear();
      this.dirty = false;
      try {
        for (let i = 0; i < TRIES; i++) {
          const raw = await kv.get(key, ws);
          if (ws !== this.ws) return;
          const stored = moves.reduce((k, [from, to]) => workMoved(k, from, to), readWork(raw));
          if (lost.size && stored.branches) stored.branches = stored.branches.filter((s) => !lost.has(s.name));
          this.work = together(stored, this.work);
          const swapped = kv.compareExchange ? await kv.compareExchange(key, raw ?? undefined, this.work, ws) : undefined;
          if (swapped === undefined) await kv.set(key, this.work, ws);
          if (swapped !== false) return;
        }
      } catch (e) { this.log("could not keep where you last worked", e); }
    });
  }

  /** On the way out. Before the first read is back this pane knows too little, and sends nothing. */
  flush(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    const kv = this.kv, ws = this.ws, { work } = this;
    if (!kv || !this.loaded || !this.may() || (!this.dirty && (work.used ?? 0) <= Math.max(this.before, this.written))) return;
    this.dirty = false; this.moves = []; this.lost.clear(); this.written = work.used ?? 0;
    void (async () => kv.set(workKey(ws), work, ws))().catch((e) => this.log("could not keep where you last worked", e));
  }
}
