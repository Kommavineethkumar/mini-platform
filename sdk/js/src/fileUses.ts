// `file.uses` v1 (docs/INTEGRATION.md "file.uses", developer/file-uses.md): how an app says which of its things point at a file
// of the workspace, and how its links follow when the person renames or moves that file in Files. Like `kept.items` it is
// ACTION-based: a provider's worker answers headlessly and Files calls it through the dispatcher (`actions.invoke`).
//
//   <ns>.file.used.v1    sideEffect none    { paths }  ->  { uses, total, noun? }
//   <ns>.file.moved.v1   sideEffect local   { moves }  ->  { changed, noun? }
//
//   // a provider's worker
//   if (!isFilesActor(ctx.actor, ctx.task)) return NO_FILE_USES;                 // `used`: everyone else gets nothing
//   const ask = parseFileUsedInput(input);                                       // null: answer NO_FILE_USES
//   if (!isFilesActor(ctx.actor, ctx.task)) throw notFiles();                    // `moved`: everyone else is refused
//   const moves = parseFileMoves(input);                                         // null: `fileMovesInvalid()`
//
// Only Files, acting for the person, is answered: which files a person's private notes name is not another app's or an
// agent's to know, and links are rewritten only for a move the person made. Everything here is pure (no SDK, no DOM), so
// both sides and the tests share one copy. The parsers never throw, keep only what the spec names and cap every count.
import { keptLine, parseKeptOpen, type KeptOpen } from "./kept";
import { isRecord } from "./protocol";

export const FILE_USED_SUFFIX = ".file.used.v1";
export const FILE_MOVED_SUFFIX = ".file.moved.v1";
export const FILES_APP_ID = "dev.mini.files";

export const FILE_USES_LIMITS = { paths: 50, path: 1024, uses: 100, id: 128, title: 200, line: 200, noun: 24, moves: 200, total: 1_000_000 } as const;

/** `shows`: it is drawn there, as a picture is. `names`: a link, a source or its path in words. `runs`: something runs on it. */
export type FileUseHow = "shows" | "names" | "runs";
export interface FileUse {
  /** The file it points at: a path that was asked about, or one inside a folder that was. */
  path: string;
  /** The provider's own id of the thing (a note, a routine). A thing that points at two of the files has two rows. */
  id: string;
  title: string;
  how: FileUseHow;
  /** The one line where the file is named, as plain text. */
  line?: string;
  /** A view of the PROVIDER's own app that shows the place. */
  open: KeptOpen;
}
/** What the provider's things are called when counted: { one: "note", many: "notes" }. Lower-case words. */
export interface FileUseNoun { one: string; many: string }
export interface FileUses {
  uses: FileUse[];
  /** How many THINGS point at the files in all (each counted once), also past the rows given. */
  total: number;
  noun?: FileUseNoun;
}
export interface FileUsedInput { paths: string[] }
/** `from` and what is inside it is at `to` now. */
export interface FileMove { from: string; to: string }
export interface FileMovedInput { moves: FileMove[] }
export interface FileMoved { /** How many things were changed. */ changed: number; noun?: FileUseNoun }

export type FileUsesActions<NS extends string> = {
  [K in `${NS}.file.used.v1`]: { input: FileUsedInput; output: FileUses };
} & {
  [K in `${NS}.file.moved.v1`]: { input: FileMovedInput; output: FileMoved };
};

export const NO_FILE_USES: FileUses = Object.freeze({ uses: [], total: 0 }) as FileUses;

// ---------------------------------------------------------------- paths

/**
 * A path inside the workspace exactly as Files writes it ("Pictures/a b.png"), or null: 1 to 1024 characters, no control
 * character, no backslash, no empty, "." or ".." part, not from the disk's top. Never cut or tidied: another path is another file.
 */
export function parseFilePath(v: unknown): string | null {
  if (typeof v !== "string" || !v || v.length > FILE_USES_LIMITS.path) return null;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029\\]/.test(v)) return null;
  return v.split("/").every((part) => part && part !== "." && part !== "..") ? v : null;
}

/** Whether `path` is `at`, or inside it. */
export const filePathCovers = (at: string, path: string): boolean => path === at || (path.length > at.length && path[at.length] === "/" && path.startsWith(at));

/** Where `path` is after `moves`, or null when none of them concerns it. The nearest folder that moved decides. */
export function movedPath(path: string, moves: readonly FileMove[]): string | null {
  let best: FileMove | null = null;
  for (const m of moves) if (filePathCovers(m.from, path) && (!best || m.from.length > best.from.length)) best = m;
  return best ? best.to + path.slice(best.from.length) : null;
}

/** Two moves that must not share a call: what one puts in place, the other would move on when the call is repeated. */
const meets = (a: FileMove, b: FileMove): boolean =>
  filePathCovers(a.from, b.to) || filePathCovers(b.to, a.from) || filePathCovers(b.from, a.to) || filePathCovers(a.to, b.from);
const onto = (m: FileMove): boolean => filePathCovers(m.from, m.to) || filePathCovers(m.to, m.from);

/**
 * `moves`, made one after another, as calls to send one after another: within a call no move starts where another ends, so
 * sending a call twice changes nothing the second time. A move that names no change, or a path nobody may name, is left out.
 */
export function fileMoveBatches(moves: readonly FileMove[], max: number = FILE_USES_LIMITS.moves): FileMove[][] {
  const out: FileMove[][] = [];
  for (const raw of moves) {
    const from = parseFilePath(raw.from), to = parseFilePath(raw.to);
    if (!from || !to || onto({ from, to })) continue;
    const move = { from, to }, last = out.at(-1);
    if (last && last.length < max && !last.some((m) => m.from === from || meets(m, move))) last.push(move);
    else out.push([move]);
  }
  return out;
}

// ---------------------------------------------------------------- what a provider reads

const list = (raw: unknown, key: string, max: number): unknown[] | null => {
  if (!isRecord(raw) || !Object.hasOwn(raw, key)) return null;
  const v = raw[key];
  return Array.isArray(v) && v.length >= 1 && v.length <= max ? v : null;
};

/** The paths asked about, or null when it is no such question: 1 to 50, each a path (`parseFilePath`), or none of it counts. */
export function parseFileUsedInput(raw: unknown): FileUsedInput | null {
  try {
    const given = list(raw, "paths", FILE_USES_LIMITS.paths);
    if (!given) return null;
    const paths = given.map(parseFilePath);
    return paths.every((p): p is string => p !== null) ? { paths: [...new Set(paths)] } : null;
  } catch {
    return null;
  }
}

/**
 * The moves of a call, or null when they cannot be used as they are: 1 to 200, each two paths that differ, no `from` twice and
 * none starting where another ends (`fileMoveBatches` makes such calls). Refused whole and never in part, so what a provider
 * did is what it was asked, and doing it again changes nothing.
 */
export function parseFileMoves(raw: unknown): FileMove[] | null {
  try {
    const given = list(raw, "moves", FILE_USES_LIMITS.moves);
    if (!given) return null;
    const moves: FileMove[] = [];
    for (const v of given) {
      if (!isRecord(v)) return null;
      const from = parseFilePath(v.from), to = parseFilePath(v.to);
      if (!from || !to || onto({ from, to })) return null;
      const move = { from, to };
      if (moves.some((m) => m.from === from || meets(m, move))) return null;
      moves.push(move);
    }
    return moves;
  } catch {
    return null;
  }
}

/** True when the host-verified caller is the Files app itself with no agent run (`task`) behind it. */
export function isFilesActor(actor: { kind?: string; appId?: string } | undefined, task: unknown): boolean {
  return actor?.kind === "app" && actor.appId === FILES_APP_ID && !(typeof task === "string" && task);
}
export const notFiles = () => Object.assign(new Error("Only Files, for the person using it, can say that a file moved."), { code: "forbidden" });
export const fileMovesInvalid = () => Object.assign(new Error(`"moves" must be 1 to ${FILE_USES_LIMITS.moves} moves inside the workspace, none starting where another ends.`), { code: "invalid_input" });

// ---------------------------------------------------------------- what Files reads

const HOWS: ReadonlySet<unknown> = new Set(["shows", "names", "runs"]);
const count = (v: unknown): number => (typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? Math.min(v, FILE_USES_LIMITS.total) : 0);

function parseNoun(raw: unknown): FileUseNoun | undefined {
  if (!isRecord(raw)) return undefined;
  const word = (v: unknown) => (typeof v === "string" && v.length <= FILE_USES_LIMITS.noun && /^\p{Ll}[\p{Ll} ]*$/u.test(v) ? v : null);
  const one = word(raw.one), many = word(raw.many);
  return one && many ? { one, many } : undefined;
}

function parseUse(raw: unknown, asked: readonly string[]): FileUse | null {
  if (!isRecord(raw)) return null;
  const path = parseFilePath(raw.path), title = keptLine(raw.title, FILE_USES_LIMITS.title), open = parseKeptOpen(raw.open), id = raw.id;
  if (!path || !asked.some((a) => filePathCovers(a, path)) || !title || !open || !HOWS.has(raw.how)) return null;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  if (typeof id !== "string" || !id || id.length > FILE_USES_LIMITS.id || /[\u0000-\u001f\u007f-\u009f]/.test(id)) return null;
  const line = keptLine(raw.line, FILE_USES_LIMITS.line);
  return { path, id, title, how: raw.how as FileUseHow, ...(line ? { line } : {}), open };
}

/**
 * A `<ns>.file.used.v1` answer to a question about `asked`, or null when it is not one. At most 100 rows; a row about a file
 * nobody asked for, or with no usable place to open, is dropped, and so is a second one for the same thing and file. `total`
 * is never fewer than the things in the rows. Never throws.
 */
export function parseFileUses(raw: unknown, asked: readonly string[]): FileUses | null {
  try {
    if (!isRecord(raw) || !Array.isArray(raw.uses)) return null;
    const uses: FileUse[] = [], seen = new Set<string>(), things = new Set<string>();
    for (let i = 0; i < raw.uses.length && i < FILE_USES_LIMITS.uses * 4 && uses.length < FILE_USES_LIMITS.uses; i++) {
      let use: FileUse | null = null;
      try { use = parseUse(raw.uses[i], asked); } catch { /* one row that cannot be read is no reason to drop the others */ }
      if (!use || seen.has(`${use.id}\n${use.path}`)) continue;
      seen.add(`${use.id}\n${use.path}`); things.add(use.id);
      uses.push(use);
    }
    const noun = parseNoun(raw.noun);
    // Rows that were all unusable are no reason to claim that something points here.
    return { uses, total: uses.length ? Math.max(count(raw.total), things.size) : 0, ...(noun ? { noun } : {}) };
  } catch {
    return null;
  }
}

/** A `<ns>.file.moved.v1` answer, or null when it is not one. Never throws. */
export function parseFileMoved(raw: unknown): FileMoved | null {
  try {
    if (!isRecord(raw) || typeof raw.changed !== "number" || !Number.isSafeInteger(raw.changed) || raw.changed < 0) return null;
    const noun = parseNoun(raw.noun);
    return { changed: count(raw.changed), ...(noun ? { noun } : {}) };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- discovery

/** One app that answers, as the action catalogue names it: who was asked is this, never the reply. */
export interface FileUsesProvider { appId: string; appName: string; used: string; /** When its links can follow a move. */ moved?: string }

const USES_ACTION = /^([a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*)\.file\.(used|moved)\.v1$/;
const APP_ID = /^[a-z0-9][a-z0-9.-]{1,99}$/;

/**
 * The apps that answer, from the action catalogue (`actions.invoke` op `list`), which holds only the enabled apps that apply in
 * this workspace. An app counts when its worker answers a read-only `<ns>.file.used.v1`; `moved` is that namespace's
 * `.file.moved.v1`, when its worker answers it and it changes only things on this device. Sorted by name. Never throws.
 */
export function findFileUsesProviders(catalog: unknown, exclude: string = FILES_APP_ID): FileUsesProvider[] {
  try {
    const rows = Array.isArray(catalog) ? catalog : isRecord(catalog) && Array.isArray(catalog.actions) ? catalog.actions : [];
    const apps = new Map<string, { name: string; used: string[]; moved: Set<string> }>();
    for (const a of rows.slice(0, 5000) as unknown[]) {
      if (!isRecord(a) || typeof a.id !== "string" || typeof a.appId !== "string" || !APP_ID.test(a.appId) || a.appId === exclude || a.handler !== "worker") continue;
      const m = USES_ACTION.exec(a.id);
      if (!m?.[1] || a.sideEffect !== (m[2] === "used" ? "none" : "local")) continue;
      const app = apps.get(a.appId) ?? { name: keptLine(a.appName, 60) ?? a.appId, used: [], moved: new Set<string>() };
      apps.set(a.appId, app);
      if (m[2] === "used") app.used.push(m[1]); else app.moved.add(m[1]);
    }
    return [...apps].flatMap(([appId, app]) => {
      const ns = app.used.sort()[0];
      return ns ? [{ appId, appName: app.name, used: ns + FILE_USED_SUFFIX, ...(app.moved.has(ns) ? { moved: ns + FILE_MOVED_SUFFIX } : {}) }] : [];
    }).sort((a, b) => a.appName.localeCompare(b.appName) || (a.appId < b.appId ? -1 : 1));
  } catch {
    return [];
  }
}
