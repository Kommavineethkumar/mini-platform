// Find a file (Labs): look through a folder for the files that fit, within limits and until told to stop. What was listed and read is
// kept while Files is open, so a second look is quick; it is listed again quietly when the folder changes. It only reads. Pure but for
// what it is handed (list a folder, read a file).
import { kindOf as readingKind } from "../askfolder/gather";
import { walk, type Ended, type ListedEntry } from "../space/walk";
import { isOffice, type Inside } from "./inside";
import { fitsFilters, isEmpty, isUnder, kindOf, missingWords, plural, rootLengthOf, type FileFact, type Hit, type Query } from "./model";
import { fold, holds, lineWith } from "./words";

export interface LookLimits { items: number; depth: number; ms: number; at: number; /** Words inside files: one file, all of them, how many, how long. */ file: number; total: number; files: number; readMs: number; /** Text kept in memory. */ keep: number; /** Word, Excel and PowerPoint files: how large one may be, and how many are read. */ office: number; offices: number }
export const LIMITS: LookLimits = { items: 60_000, depth: 24, ms: 60_000, at: 8, file: 1024 * 1024, total: 40 * 1024 * 1024, files: 4000, readMs: 45_000, keep: 24 * 1024 * 1024, office: 100 * 1024 * 1024, offices: 400 };

type Entry = ListedEntry & { mtime?: number | null };
export interface LookIo {
  list(folder: string): Promise<{ entries: readonly Entry[] }>;
  /** The file as text, or nothing when it is not text. */
  read(path: string): Promise<string | undefined>;
  /** The words of a Word, Excel or PowerPoint file (inside.ts). It throws for one that cannot be read. */
  office?(file: FileFact): Promise<Inside>;
  /** Let the window draw. */
  breathe(): Promise<void>;
  now?(): number;
}
interface Listing { root: string; files: Map<string, FileFact>; ended: Ended; /** Folders that could not be looked into, and ones full of program parts. */ shut: number; parts: number; at: number }
/** What was not looked into while looking for words inside files. */
export interface Left { large: number; documents: number; failed: number; rest: number; /** Office files whose beginning alone was read, and has not all of the words. */ partly: number }
export interface LookState {
  root: string;
  phase: "idle" | "listing" | "reading";
  /** Files under the folder that were looked at by name. */
  seen: number;
  /** Files read for the words of this search, and how many of them are Word, Excel or PowerPoint files. */
  read: number;
  offices: number;
  toRead: number;
  hits: readonly Hit[];
  /** The whole folder was listed at least once. */
  listed: boolean;
  ended: Ended;
  shut: number;
  parts: number;
  left: Left;
  stopped: boolean;
  /** The folder itself could not be read. */
  failed?: unknown;
}
const NOTHING: Left = { large: 0, documents: 0, failed: 0, rest: 0, partly: 0 };

/** Folders that hold the parts of programs, thousands at a time, and nothing a person put there. */
const PARTS = new Set(["node_modules", "bower_components", "__pycache__", "site-packages"]);
/** These are such folders only beside the file of the tool that makes them; else they are a person's own. */
const MADE_BY: Record<string, string> = { target: "Cargo.toml", dist: "package.json", venv: "requirements.txt" };
export const isParts = (name: string, beside: ReadonlySet<string>): boolean => PARTS.has(name) || !!(Object.hasOwn(MADE_BY, name) && MADE_BY[name] && beside.has(MADE_BY[name]));

export interface Look {
  readonly state: LookState;
  on(fn: () => void): () => void;
  /** Look in this folder for this. It goes on from what is known, and stops what it was doing for an earlier question. */
  ask(root: string, query: Query): void;
  stop(): void;
  /** Read no more files until it is asked again: nobody is looking. */
  rest(): void;
  /** List the folder again, quietly: what is shown stays until the new list is there. */
  recheck(): void;
  /** Every file known under a folder, or nothing while it is not all listed. */
  known(root: string): readonly FileFact[] | undefined;
  /** When the folder looked in was last listed. */
  listedAt(): number;
  dispose(): void;
}

export function createLook(io: LookIo, limits: LookLimits = LIMITS): Look {
  const now = io.now ?? (() => Date.now());
  let state: LookState = { root: "", phase: "idle", seen: 0, read: 0, offices: 0, toRead: 0, hits: [], listed: false, ended: "all", shut: 0, parts: 0, left: NOTHING, stopped: false };
  let query: Query = { words: [], kinds: [] }, asked = false, resting = false, disposed = false;
  let listings: Listing[] = [], walking: { root: string; listing: Listing; quiet: boolean } | undefined, reading = 0, again = false;
  const texts = new Map<string, { size: number; mtime: number } & Inside>();
  let kept = 0;
  /** For the words asked now: what reading each file said. */
  let checked = new Map<string, { size: number; mtime: number; line?: string; found: boolean; failed?: true; partly?: true; office?: true }>(), checkedFor = "";
  const listeners = new Set<() => void>();
  const put = (next: Partial<LookState>) => { if (disposed) return; state = { ...state, ...next }; for (const fn of listeners) fn(); };

  const listingFor = (root: string): Listing | undefined => {
    const held = listings.find((l) => l.root === root) ?? listings.find((l) => l.ended === "all" && isUnder(root, l.root));
    return held ?? (walking && !walking.quiet && (walking.root === root || isUnder(root, walking.root)) ? walking.listing : undefined);
  };
  const isKnown = (root: string) => listings.some((l) => l.root === root || (l.ended === "all" && isUnder(root, l.root)));

  /** Which files fit by what is known, and which would have to be read to tell. */
  const sort = () => {
    const listing = listingFor(state.root), hits: Hit[] = [], unread: FileFact[] = [], length = rootLengthOf(state.root), left = { ...NOTHING }, nothing = isEmpty(query);
    let seen = 0, offices = 0;
    if (listing) for (const file of listing.files.values()) {
      if (!isUnder(file.path, state.root)) continue;
      seen++;
      if (!asked || nothing || !fitsFilters(file, query, length)) continue;
      const missing = missingWords(file, query.words, length);
      if (!missing.length) { hits.push({ file }); continue; }
      const known = checked.get(file.path);
      if (known && known.size === file.size && known.mtime === file.mtime) { if (known.found) hits.push({ file, line: known.line }); if (known.failed) left.failed++; else if (known.partly && !known.found) left.partly++; if (known.office && !known.failed) offices++; continue; }
      if (io.office && isOffice(file.name) && file.size > 0) { if (file.size > limits.office) left.large++; else unread.push(file); continue; }
      const kind = readingKind(file.path);
      if (kind === "document") left.documents++;
      else if (kind === "text" && file.size > limits.file) left.large++;
      else if (kind === "text" && file.size > 0 && kindOf(file.name) !== "zip") unread.push(file);
    }
    return { listing, hits, unread, seen, left, offices };
  };
  const show = (more: Partial<LookState> = {}) => {
    const s = sort();
    put({ hits: s.hits, seen: s.seen, offices: s.offices, left: { ...s.left, rest: state.left.rest }, ended: s.listing?.ended ?? "all", shut: s.listing?.shut ?? 0, parts: s.listing?.parts ?? 0, listed: isKnown(state.root), ...more });
    return s;
  };

  const keepText = (file: FileFact, { text, partly }: Inside) => {
    if (text.length > limits.keep / 4) return;
    texts.set(file.path, { size: file.size, mtime: file.mtime, text, partly });
    kept += text.length;
    for (const [path, old] of texts) { if (kept <= limits.keep) break; texts.delete(path); kept -= old.text.length; }
  };
  const readNow = () => { let n = 0; for (const one of checked.values()) if (!one.failed) n++; return n; };
  const readAll = async () => {
    const run = ++reading, words = [...query.words];
    const { unread } = sort();
    const stopped = listingFor(state.root)?.ended === "stopped";
    if (!words.length || !unread.length || resting) { state = { ...state, left: NOTHING }; show({ phase: walking && !walking.quiet ? "listing" : "idle", toRead: 0, read: words.length ? readNow() : 0, stopped }); return; }
    // The newest first: they are what is shown first, and what is most often looked for.
    unread.sort((a, b) => b.mtime - a.mtime);
    const began = now(), length = rootLengthOf(state.root), live = () => run === reading && !disposed;
    let total = 0, drawn = now(), read = 0, at = 0, breathed = now(), offices = 0, passed = 0;
    state = { ...state, left: NOTHING };
    show({ phase: "reading", read: 0, toRead: unread.length, stopped });
    for (; at < unread.length; at += limits.at) {
      if (total >= limits.total || read >= limits.files || now() - began >= limits.readMs) break;
      await Promise.all(unread.slice(at, at + limits.at).map(async (file) => {
        const had = texts.get(file.path), office = io.office && isOffice(file.name) ? io.office : undefined;
        let got: Inside | undefined;
        if (had && had.size === file.size && had.mtime === file.mtime) got = had;
        else {
          if (office && ++offices > limits.offices) { passed++; return; }
          // Of an Office file only its words are read, however many pictures are in it.
          total += office ? Math.min(file.size, limits.file) : file.size;
          try {
            if (office) got = await office(file);
            else { const text = await io.read(file.path); got = text === undefined ? undefined : { text }; }
          } catch { if (live()) checked.set(file.path, { size: file.size, mtime: file.mtime, found: false, failed: true }); return; }
          if (disposed) return;
          if (had) { texts.delete(file.path); kept -= had.text.length; }
          if (got) keepText(file, got);
        }
        if (!live()) return;
        const text = got?.text;
        read++;
        const missing = missingWords(file, words, length), folded = text === undefined ? "" : fold(text), found = !!folded && missing.every((w) => holds(folded, w));
        checked.set(file.path, { size: file.size, mtime: file.mtime, found, ...(found && text !== undefined ? { line: lineWith(text, missing) } : {}), ...(got?.partly ? { partly: true as const } : {}), ...(office ? { office: true as const } : {}) });
      }));
      if (!live()) return;
      if (now() - drawn > 150) { show({ read }); drawn = now(); }
      if (now() - breathed > 16) { await io.breathe(); breathed = now(); if (!live()) return; }
    }
    state = { ...state, left: { ...state.left, rest: Math.max(0, unread.length - at) + passed } };
    show({ phase: "idle", read: readNow() });
  };

  const list = async (root: string, quiet: boolean) => {
    const listing: Listing = { root, files: new Map(), ended: "all", shut: 0, parts: 0, at: now() }, mine = { root, listing, quiet };
    walking = mine;
    if (!quiet) show({ phase: "listing", stopped: false, failed: undefined });
    let drawn = now();
    const live = () => walking === mine && !disposed;
    try {
      const seen = await walk(root, {
        now, stopped: () => !live(),
        list: async (folder) => {
          const { entries } = await io.list(folder);
          if (!Array.isArray(entries)) throw new Error("Files could not read this folder.");
          const beside = new Set(entries.map((e) => e.name));
          const out = entries.filter((e) => { if (e.kind !== "dir" || !isParts(e.name, beside)) return true; listing.parts++; return false; });
          for (const e of out) if (e.kind === "file" && !e.hidden && !e.blocked) listing.files.set(e.path, { path: e.path, name: e.name, size: Number.isFinite(e.size) && e.size > 0 ? e.size : 0, mtime: typeof e.mtime === "number" && Number.isFinite(e.mtime) ? e.mtime : 0 });
          return { entries: out };
        },
        progress: () => { if (live() && !quiet && now() - drawn > 150) { drawn = now(); show(); } },
      }, limits);
      if (!live()) return;
      listing.ended = seen.ended;
      listing.shut = seen.failed;
    } catch (error) {
      if (!live()) return;
      walking = undefined;
      // A quiet look that failed changes nothing on screen, unless the folder is gone.
      if (!quiet || (error as { code?: string } | null)?.code === "not_found") { listings = listings.filter((l) => l.root !== root); put({ phase: "idle", failed: error, hits: [], seen: 0, listed: false }); }
      return;
    }
    walking = undefined;
    keep(listing);
    if (again) { again = false; api.recheck(); }
    if (state.root === root || isUnder(state.root, root)) await readAll();
  };
  /** The newest listings are kept, one for each folder. */
  const keep = (listing: Listing) => { listings = [listing, ...listings.filter((l) => l.root !== listing.root && !(listing.ended === "all" && isUnder(l.root, listing.root)))].slice(0, 3); };

  const api: Look = {
    get state() { return state; },
    on: (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    ask: (root, next) => {
      const words = JSON.stringify([root, next.words]);
      if (words !== checkedFor) { checked = new Map(); checkedFor = words; }
      query = next; asked = true; resting = false; reading++;
      const moved = root !== state.root;
      if (moved) state = { ...state, root, stopped: false, failed: undefined, left: NOTHING };
      if (walking && !walking.quiet && (walking.root === root || isUnder(root, walking.root))) { show({ phase: "listing" }); return; }
      if (isKnown(root)) { void readAll(); return; }
      if (state.failed && !moved) return;
      void list(root, false);
    },
    stop: () => {
      if (walking && !walking.quiet) {
        const { listing } = walking;
        listing.ended = "stopped";
        walking = undefined;
        keep(listing);
      }
      reading++;
      show({ phase: "idle", stopped: true });
    },
    rest: () => { resting = true; reading++; if (state.phase === "reading") show({ phase: "idle" }); },
    recheck: () => {
      if (disposed || !asked || resting) return;
      // One that is running may have passed the change already, so it is done once more after it.
      if (walking) { again = walking.root === state.root; return; }
      const held = listingFor(state.root), quiet = isKnown(state.root) && !state.failed && !state.stopped;
      if (!quiet) listings = listings.filter((l) => l !== held || l.ended === "all");
      void list(held?.ended === "all" ? held.root : state.root, quiet);
    },
    known: (root) => { const held = isKnown(root) ? listingFor(root) : undefined; return held && [...held.files.values()].filter((f) => isUnder(f.path, root)); },
    listedAt: () => listingFor(state.root)?.at ?? 0,
    dispose: () => { disposed = true; walking = undefined; reading++; listeners.clear(); listings = []; texts.clear(); checked.clear(); },
  };
  return api;
}

/** What was looked at and what was not, in words. */
export function lookedWords(s: LookState, words: boolean): { main: string; more: string[] } {
  const files = plural(s.seen, "file");
  const main = s.phase === "listing" ? `Looked at ${files} so far` : s.phase === "reading" ? `Looking inside files, ${s.read.toLocaleString("en-US")} of ${s.toRead.toLocaleString("en-US")}`
    : s.stopped ? `Stopped after ${files}` : s.ended === "items" || s.ended === "time" ? `Looked at the first ${files}` : `Looked at ${files}${words && s.read ? `, ${s.read.toLocaleString("en-US")} of them inside${s.offices ? ` (${s.offices.toLocaleString("en-US")} Word, Excel or PowerPoint)` : ""}` : ""}`;
  const more: string[] = [];
  if (s.phase !== "idle") return { main, more };
  if (s.ended === "items" || s.ended === "time") more.push("There is more here than that. Look in a folder inside it for the rest.");
  if (words && s.left.large) more.push(`${plural(s.left.large, "large file was", "large files were")} not read.`);
  if (words && s.left.rest) more.push(`${plural(s.left.rest, "file was", "files were")} not read inside, to keep this quick.`);
  if (words && s.left.partly) more.push(`Only the beginning of ${plural(s.left.partly, "long Office file")} was read.`);
  if (words && s.left.documents) more.push(`${plural(s.left.documents, "PDF or older Office file was", "PDF and older Office files were")} not read inside.`);
  if (s.left.failed + s.shut) more.push(`${plural(s.left.failed + s.shut, "item")} could not be read.`);
  if (s.parts) more.push(`${plural(s.parts, "folder of program parts was", "folders of program parts were")} left out.`);
  return { main, more };
}
