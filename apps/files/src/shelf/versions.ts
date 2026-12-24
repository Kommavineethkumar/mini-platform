// What changed in a shared file (Labs, `labsShelf`): one line per version and where the version before is. Pure: no SDK, no page.
// It has a room of its own beside the list, because an older Files refuses a field of the list it does not know. The list alone
// says which version is in use; everything here is about it, and passes `checkStory` before anything else sees it.
import { cleanLine, isPerson, isRecord, LATEST, MAX_SHARED_BYTES, type Person, piecesFor, type Row, SHA, type SharedFile, TOKEN, whole } from "./shelf";

export const VERSIONS_ROOM = "shelf-versions";
export const NOTE_MAX = 120;
/** The one in use, the one before, and for the time of an update one more. */
const MOST = 3;
/** How long an update may be on its way before what it left is cleared: by the person who shared the file, and by anyone. */
const LEFT_MS = 10 * 60 * 1000, FORGOTTEN_MS = 7 * 24 * 60 * 60 * 1000;

export interface Version { version: number; copy: string; sha256: string; size: number; pieces: number; at: number; /** What changed, in the sharer's words. */ note?: string }
export interface Story { v: 1; id: string; by: Person; at: number; versions: Version[] }
/** What there is to say about the version in use. */
export interface Told { note?: string; before?: Version }

export const cleanNote = (text: string): string => cleanLine(text, NOTE_MAX);

const isVersion = (v: unknown): v is Version => isRecord(v) && whole(v.version, 1, 1_000_000) && typeof v.copy === "string" && TOKEN.test(v.copy) &&
  typeof v.sha256 === "string" && SHA.test(v.sha256) && whole(v.size, 1, MAX_SHARED_BYTES) && v.pieces === piecesFor(v.size) && whole(v.at, 1, LATEST) &&
  (v.note === undefined || (typeof v.note === "string" && !!v.note && cleanNote(v.note) === v.note));

/** Nothing when `value` tells of versions this app can show, otherwise what is wrong. A field it does not know is no reason: a later Files may add one. */
export function checkStory(id: string, value: unknown): string | null {
  if (!isRecord(value) || value.v !== 1) return "not about versions";
  if (!TOKEN.test(id) || value.id !== id) return "wrong id";
  if (!isPerson(value.by)) return "no author";
  if (!whole(value.at, 1, LATEST)) return "time not allowed";
  const { versions } = value;
  if (!Array.isArray(versions) || !versions.length || versions.length > MOST || !versions.every(isVersion)) return "versions not allowed";
  return new Set(versions.map((v) => v.version)).size === versions.length && new Set(versions.map((v) => v.copy)).size === versions.length ? null : "a version twice";
}

const known = ({ version, copy, sha256, size, pieces, at, note }: Version): Version => ({ version, copy, sha256, size, pieces, at, ...(note ? { note } : {}) });
/** The versions a row tells of, newest first. None when someone other than the sharer wrote it. */
export function versionsIn(row: Row | undefined, sharer: string): Version[] {
  if (!row || checkStory(row.id, row.value) !== null) return [];
  const story = row.value as Story;
  return row.by === sharer && story.by.id === sharer ? story.versions.map(known).sort((a, b) => b.version - a.version) : [];
}

/** The version in use as the list has it, with its line when there is one. */
export const versionOf = (file: SharedFile, versions: readonly Version[] = []): Version =>
  known({ ...file, at: file.updatedAt, note: versions.find((v) => v.copy === file.copy)?.note });

/** The versions before the one in use, newest first, that should still be there. */
function earlier(file: SharedFile, versions: readonly Version[]): Version[] {
  const all = versions.filter((v) => v.version < file.version && v.copy !== file.copy);
  // An older Files made the last update. It says nothing here and removes the version it replaced.
  return versions.some((v) => v.copy === file.copy) ? all : all.slice(1);
}
export function toldOf(file: SharedFile, versions: readonly Version[]): Told {
  const { note } = versionOf(file, versions), [before] = earlier(file, versions);
  return { ...(note ? { note } : {}), ...(before ? { before: { ...before, at: Math.min(before.at, file.updatedAt) } } : {}) };
}
/** What to say about every file on the list, by its id. */
export function toldRows(rows: readonly Row[], files: readonly SharedFile[]): Map<string, Told> {
  const byId = new Map(rows.map((r) => [r.id, r]));
  return new Map(files.map((f) => [f.id, toldOf(f, versionsIn(byId.get(f.id), f.by.id))]));
}

/** The versions while an update is on its way, and once it is through. `old` is in use until then. */
export function withNext(old: SharedFile, versions: readonly Version[], next: Version): { going: Version[]; after: Version[] } {
  const now = versionOf(old, versions);
  return { going: [next, now, ...earlier(old, versions).slice(0, MOST - 2)], after: [next, now] };
}

export interface Tidy { id: string; seq: number; /** Left out: nothing here is needed any more. */ keep?: Version[]; /** The copies nothing names after that. */ drop: string[] }
/** What unfinished updates and stopped shares left behind, for `me` to clear. A copy that the list or another entry still needs is never part of it. */
export function tidyOf(rows: readonly Row[], files: readonly SharedFile[], me: string, now: number): Tidy[] {
  const byId = new Map(files.map((f) => [f.id, f])), needed = new Set(files.map((f) => f.copy)), out: { row: Row; keep: Version[]; all: Version[] }[] = [];
  for (const row of rows) {
    const file = byId.get(row.id), writer = (row.value as Partial<Story> | null)?.by?.id ?? "", all = versionsIn(row, writer);
    if (!all.length || row.pending) continue;
    const keep = file ? [...all.filter((v) => v.copy === file.copy), ...earlier(file, all).slice(0, 1)] : [];
    const mine = file ? file.by.id === me && writer === me && now - file.updatedAt > LEFT_MS && now - row.at > LEFT_MS : now - row.at > (writer === me ? LEFT_MS : FORGOTTEN_MS);
    // What stays, for whatever reason, protects its copies from every other entry.
    for (const v of mine ? keep : all) needed.add(v.copy);
    if (mine && keep.length < all.length) out.push({ row, keep, all });
  }
  return out.map(({ row, keep, all }) => ({ id: row.id, seq: row.seq ?? 0, ...(keep.length ? { keep } : {}), drop: all.map((v) => v.copy).filter((copy) => !needed.has(copy)) }));
}
