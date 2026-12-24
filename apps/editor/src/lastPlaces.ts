// Where the person was in each file, per workspace: the caret's line and column, the first line in sight, and the line of the
// last edit. So every open tab comes back where it was and not only the one in front (session.ts keeps which were open), and a
// file closed and opened again goes back to its place. Kept in the host key-value store (storage.kv), like the open tabs and the
// recent files. Never a file's text: of the line the caret was on only a short hash, so it is found again when the file changed
// meanwhile, and none at all for a file that may hold passwords or keys.
//
// A place is worked out when it is written, not when the caret moves: typing and scrolling cost one timer. What is kept is read
// once per workspace; a write reads it again and adds to it, so two Editor panes both keep theirs. On the way out (the page
// hides, the workspace changes) there is no time for a read, so what this pane knows is sent in one call.
import type { Text } from "@codemirror/state";
import { maySecret } from "./gitchanges/secrets";
import { movedPath } from "./kinMoves";
import type { RecentKv } from "./recent";

/** 1-based. `top`: the first line in sight; left out when it was not on screen. */
export interface Spot { line: number; column: number; top?: number; /** The line's text as a hash (`lineHash`). */ hash?: string }
export interface LastPlace extends Spot { path: string; at: number }
export type LastEdit = Omit<LastPlace, "top">;
export interface Kept {
  files: LastPlace[];
  edit?: LastEdit;
  /** When "Where you left off" (Labs, ./leftoff) was last shown. */
  told?: number;
  /** The files Editor views were opened for (`askMark`), newest first: Mini keeps that with a view and says it again after a restart. */
  asked?: string[];
}

export const PLACES_PREFIX = "editor.lastplaces.v1:";
/** The files whose place is kept, the ones used last. More than the tabs that come back (session.ts). */
export const MAX_LAST_PLACES = 60;
export const PLACES_WRITE_DELAY_MS = 900;
/** How many lines up and down the same line is looked for in a file that changed. */
export const NEAR_LINES = 400;
/** Of a line only this much counts, so one very long line does not slow typing. */
const HASHED = 400;
const MAX_ASKED = 12;
const TRIES = 4, WAIT_MS = 300;

export const placesKey = (workspace: string): string => `${PLACES_PREFIX}${encodeURIComponent(workspace)}`;

// ------------------------------------------------------------------ plain data

/** A view asked to open a file (at a line): the same view and the same ask read the same. Undefined for a view opened for no file. */
export function askMark(instance: string | undefined, params: unknown): string | undefined {
  const p = params as { path?: unknown; line?: unknown; column?: unknown } | null | undefined;
  return typeof p?.path === "string" && p.path ? lineHash(`${instance ?? ""} ${p.path} ${p.line ?? ""} ${p.column ?? ""}`) : undefined;
}

/** A short hash (FNV-1a) of a line without the space around it, or undefined for one too short to tell from others. */
export function lineHash(text: string): string | undefined {
  const s = text.slice(0, HASHED).trim();
  if (s.length < 3) return undefined;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

const isPath = (p: unknown): p is string => typeof p === "string" && p.length > 0 && p.length <= 4096 && !p.startsWith("draft:");
const whole = (n: unknown): number | undefined => (typeof n === "number" && Number.isInteger(n) && n >= 1 ? n : undefined);
const time = (n: unknown): number | undefined => (typeof n === "number" && Number.isFinite(n) && n > 0 ? n : undefined);

function readPlace(raw: unknown): LastPlace | null {
  if (!raw || typeof raw !== "object") return null;
  const v = raw as Record<string, unknown>, line = whole(v.line), at = time(v.at), top = whole(v.top);
  if (!isPath(v.path) || !line || !at) return null;
  return { path: v.path, line, column: whole(v.column) ?? 1, at, ...(top ? { top } : {}), ...(typeof v.hash === "string" && v.hash.length <= 8 ? { hash: v.hash } : {}) };
}

/** What was kept, read back defensively: what does not read as a place is dropped, the newest place per file stays. */
export function readKeptPlaces(raw: unknown): Kept {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const edit = readPlace(v.edit), told = time(v.told);
  if (edit) delete (edit as LastPlace).top;
  const asked = Array.isArray(v.asked) ? v.asked.filter((a): a is string => typeof a === "string" && a.length <= 8).slice(0, MAX_ASKED) : [];
  return { ...(asked.length ? { asked } : {}), files: newest(Array.isArray(v.files) ? v.files.flatMap((f) => readPlace(f) ?? []) : []), ...(edit ? { edit } : {}), ...(told ? { told } : {}) };
}

function newest(files: readonly LastPlace[]): LastPlace[] {
  const by = new Map<string, LastPlace>();
  for (const f of files) { const had = by.get(f.path); if (!had || had.at < f.at) by.set(f.path, f); }
  return [...by.values()].sort((a, b) => b.at - a.at).slice(0, MAX_LAST_PLACES);
}
const later = <T extends { at: number }>(a: T | undefined, b: T | undefined): T | undefined => (a && b ? (b.at >= a.at ? b : a) : a ?? b);

/** Both together: the newer place of each file, the newer edit. */
export function together(a: Kept, b: Kept): Kept {
  const edit = later(a.edit, b.edit), told = Math.max(a.told ?? 0, b.told ?? 0);
  const asked = [...new Set([...(b.asked ?? []), ...(a.asked ?? [])])].slice(0, MAX_ASKED);
  return { ...(asked.length ? { asked } : {}), files: newest([...a.files, ...b.files]), ...(edit ? { edit } : {}), ...(told ? { told } : {}) };
}

/** After `from` became `to`: the file's place, or those of the files in the folder, go with it. */
export function keptMoved(kept: Kept, from: string, to: string): Kept {
  const go = <T extends { path: string }>(f: T): T => { const path = movedPath(f.path, from, to); return path === null ? f : { ...f, path }; };
  const moving = kept.files.filter((f) => movedPath(f.path, from, to) !== null).map(go), there = new Set(moving.map((f) => f.path));
  return { ...kept, files: newest([...moving, ...kept.files.filter((f) => movedPath(f.path, from, to) === null && !there.has(f.path))]), ...(kept.edit ? { edit: go(kept.edit) } : {}) };
}

/** Lines to look in: CodeMirror's `Text` fits it. */
export interface Lines { readonly lines: number; line(n: number): { readonly text: string } }

/**
 * Where `spot` is in `doc` now: the same line when it still reads the same (or nothing is known of how it read), else the nearest
 * line that does, else as far down as the file goes. The line at the top of the view moves by as much.
 */
export function spotNow<S extends Spot>(spot: S, doc: Lines): S {
  const clamp = (n: number) => Math.min(Math.max(1, n), doc.lines), at = clamp(spot.line);
  let line = at;
  if (spot.hash && lineHash(doc.line(at).text) !== spot.hash) {
    const near = Math.min(NEAR_LINES, doc.lines);
    for (let d = 1; d <= near; d++) {
      const found = [at + d, at - d].find((n) => n >= 1 && n <= doc.lines && lineHash(doc.line(n).text) === spot.hash);
      if (found) { line = found; break; }
    }
  }
  return { ...spot, line, ...(spot.top ? { top: clamp(spot.top + line - spot.line) } : {}) };
}

/** The place of `head` in `doc`. */
export function spotOf(path: string, doc: Text, head: number, top?: number): Spot {
  const l = doc.lineAt(Math.min(head, doc.length)), hash = maySecret(path) ? undefined : lineHash(l.text);
  return { line: l.number, column: head - l.from + 1, ...(top ? { top } : {}), ...(hash ? { hash } : {}) };
}

/** The first line in sight. Undefined while the text is not on screen. */
export function topOf(view: { scrollDOM: { scrollTop: number; clientHeight: number }; documentPadding: { top: number }; lineBlockAtHeight(h: number): { from: number }; state: { doc: Text } }): number | undefined {
  const { scrollTop, clientHeight } = view.scrollDOM, at = scrollTop - view.documentPadding.top;
  if (!clientHeight) return undefined;
  if (at <= 0) return 1;
  try { return view.state.doc.lineAt(view.lineBlockAtHeight(at + 1).from).number; } catch { return undefined; }
}

// ------------------------------------------------------------------ kept

export interface LastPlacesOptions { delayMs?: number; now?: () => number; log?: (msg: string, err?: unknown) => void }
type Look = (path: string) => Spot | null;

export class LastPlaces {
  private ws = "";
  private kept: Kept = { files: [] };
  private ready: Promise<boolean> = Promise.resolve(false);
  private loaded = false;
  /** The read is on its way; before that nothing waits for it. */
  private asked = false;
  /** Files used since the last write. */
  private touched = new Set<string>();
  private moves: [string, string][] = [];
  private dirty = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private writing: Promise<void> = Promise.resolve();
  private before = 0;
  /** Heard on every edit (./leftoff puts its card away). */
  onEdit?: () => void;
  private delay: number;
  private now: () => number;
  private log: (msg: string, err?: unknown) => void;

  /** `look`: where the person is in an open file, right now. `may`: false while the Editor's storage is taken back (accessTaken.ts). */
  constructor(private kv: RecentKv | null, private look: Look, private may: () => boolean, opts: LastPlacesOptions = {}) {
    this.delay = opts.delayMs ?? PLACES_WRITE_DELAY_MS;
    this.now = opts.now ?? (() => Date.now());
    this.log = opts.log ?? ((msg, err) => console.warn(`[editor] ${msg}`, err));
  }

  /** Read what is kept for `workspace`, once `after` is done. What this pane had of another one is sent first. Never throws. */
  open(workspace: string, after?: Promise<unknown>): Promise<boolean> {
    if (workspace === this.ws && (this.loaded || !this.kv)) return this.ready;
    this.flush();
    this.ws = workspace; this.kept = { files: [] }; this.loaded = this.asked = false; this.before = 0; this.moves = []; this.touched.clear();
    const kv = this.kv;
    if (!kv) return this.ready;
    this.ready = (async () => {
      try {
        await after?.catch(() => {});
        this.asked = true;
        const stored = readKeptPlaces(await kv.get(placesKey(workspace), workspace));
        if (this.ws !== workspace) return false;
        this.before = Math.max(0, ...stored.files.map((f) => f.at), stored.edit?.at ?? 0);
        this.kept = together(stored, this.kept);
        this.loaded = true;
        return true;
      } catch (e) { this.log("could not read where you were in your files", e); return false; }
    })();
    return this.ready;
  }

  /** Where the person last was in `path`, once that is read. A file does not wait long for it: without an answer it opens at its top. */
  async find(path: string): Promise<LastPlace | undefined> {
    if (!this.loaded && this.asked) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([this.ready, new Promise((r) => { timer = setTimeout(r, WAIT_MS); })]);
      clearTimeout(timer);
    }
    return this.kept.files.find((f) => f.path === path);
  }

  /** The person used `path`: its place is looked up and written after a pause. */
  touch(path: string): void {
    if (!isPath(path) || !this.kv) return;
    this.touched.add(path);
    this.later();
  }

  /** The person typed in `path`, at this line. */
  edited(path: string, spot: Spot): void {
    if (!isPath(path) || !this.kv) return;
    const { line, column, hash } = spot;
    this.kept = { ...this.kept, edit: { path, line, column, at: this.now(), ...(hash ? { hash } : {}) } };
    this.dirty = true;
    this.touch(path);
    this.onEdit?.();
  }

  /** Look now: the file is about to leave the screen, or to close. */
  settle(path?: string): void {
    for (const p of path === undefined ? [...this.touched] : this.touched.has(path) ? [path] : []) {
      const spot = this.look(p);
      this.touched.delete(p);
      if (spot) { this.kept = { ...this.kept, files: newest([{ path: p, ...spot, at: this.now() }, ...this.kept.files.filter((f) => f.path !== p)]) }; this.dirty = true; }
    }
  }

  moved(from: string, to: string): void {
    this.settle();
    this.kept = keptMoved(this.kept, from, to);
    this.moves.push([from, to]);
    this.dirty = true;
    this.later();
  }

  /** Whether the view had already opened the file it is asked for, before it was closed or Mini quit. */
  async askedBefore(mark: string | undefined): Promise<boolean> {
    await this.ready;
    return !!mark && !!this.kept.asked?.includes(mark);
  }
  asksFor(mark: string | undefined): void {
    if (!mark || this.kept.asked?.[0] === mark) return;
    this.kept = { ...this.kept, asked: [mark, ...(this.kept.asked ?? []).filter((m) => m !== mark)].slice(0, MAX_ASKED) };
    this.dirty = true;
    this.later();
  }

  /** "Where you left off" was shown: not again today. */
  told(): void { this.kept = { ...this.kept, told: this.now() }; this.dirty = true; this.later(); }

  /** What is known now: the last edit, when the card was last shown, and when the Editor was last used in this workspace. */
  get facts(): { edit?: LastEdit; told?: number; before: number; used: number } {
    return { edit: this.kept.edit, told: this.kept.told, before: this.before, used: Math.max(this.before, ...this.kept.files.map((f) => f.at)) };
  }

  private later(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; void this.write(); }, this.delay);
  }

  /** Read, add this pane's, write: another pane's places stay. */
  private write(): Promise<void> {
    const kv = this.kv, ws = this.ws;
    this.settle();
    if (!kv || !this.dirty || !this.may()) return this.writing;
    this.writing = this.writing.then(async () => {
      if (ws !== this.ws || !this.dirty) return;
      const moves = this.moves.splice(0), key = placesKey(ws);
      this.dirty = false;
      try {
        for (let i = 0; i < TRIES; i++) {
          const raw = await kv.get(key, ws);
          if (ws !== this.ws) return;
          this.kept = together(moves.reduce((k, [from, to]) => keptMoved(k, from, to), readKeptPlaces(raw)), this.kept);
          const next = this.kept;
          const swapped = kv.compareExchange ? await kv.compareExchange(key, raw ?? undefined, next, ws) : undefined;
          if (swapped === undefined) await kv.set(key, next, ws);
          if (swapped !== false) return;
        }
      } catch (e) { this.log("could not keep where you were in your files", e); }
    });
    return this.writing;
  }

  /** On the way out: what this pane knows, in one call. Before the first read is back it knows too little, and sends nothing. */
  flush(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.settle();
    const kv = this.kv, ws = this.ws;
    if (!kv || !this.dirty || !this.loaded || !this.may()) return;
    this.dirty = false; this.moves = [];
    const kept = this.kept;
    void (async () => kv.set(placesKey(ws), kept, ws))().catch((e) => this.log("could not keep where you were in your files", e));
  }
}
