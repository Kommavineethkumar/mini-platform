// Clear out copies (Labs): files that hold exactly the same bytes, however big, read a piece at a time and compared whole, so two
// files are never called the same by chance. Pure but for the read it is handed.
import type { CopyFile } from "./which";
import { nameOf, plainName } from "./which";

export interface SameLimits { file: number; total: number; ms: number; first: number; piece: number; least: number; sets: number }
/** Files up to 200 MB, 1 GB read in all. Under 1 KB two files are compared only when their names say they are one file. */
export const SAME_LIMITS: SameLimits = { file: 200 * 1024 * 1024, total: 1024 * 1024 * 1024, ms: 60_000, first: 64 * 1024, piece: 4 * 1024 * 1024, least: 1024, sets: 200 };

export interface SameIo {
  /** One piece of a file, and how big the file is now. */
  piece(path: string, offset: number, length: number): Promise<{ data: string; size: number }>;
  stopped(): boolean;
  progress?(done: number, total: number): void;
  now?(): number;
}
export interface SameFound {
  sets: CopyFile[][];
  /** Sets left out so that the list stays one a person can go through. */
  more: number;
  /** Files with another of the same size that were too big to read. */
  big: number;
  /** Files with another of the same size that a limit or the person kept from being read. */
  left: number;
  unread: number;
}

const AT_ONCE = 8;
/** Split `files`, all of one size, into those whose bytes are equal. Reading stops for a file as soon as no other is like it. */
async function split(files: readonly CopyFile[], size: number, io: SameIo, limits: SameLimits, over: () => boolean, read: (bytes: number) => void): Promise<{ equal: CopyFile[][]; unread: number; cut: boolean }> {
  let groups = [[...files]], unread = 0;
  for (let offset = 0; offset < size && groups.length;) {
    const length = Math.min(offset ? limits.piece : limits.first, size - offset), next: CopyFile[][] = [];
    for (const group of groups) {
      if (over()) return { equal: [], unread, cut: true };
      const by = new Map<string, CopyFile[]>();
      for (let i = 0; i < group.length; i += AT_ONCE) {
        const some = group.slice(i, i + AT_ONCE);
        const pieces = await Promise.all(some.map((file) => io.piece(file.path, offset, length).catch(() => undefined)));
        for (const [n, file] of some.entries()) {
          const got = pieces[n];
          // A file that is another size by now is no longer the one that was listed.
          if (!got || got.size !== size) { unread++; continue; }
          read(length);
          by.set(got.data, [...(by.get(got.data) ?? []), file]);
        }
      }
      for (const alike of by.values()) if (alike.length > 1) next.push(alike);
    }
    groups = next;
    offset += length;
  }
  return { equal: groups, unread, cut: false };
}

export async function sameFiles(files: readonly CopyFile[], io: SameIo, limits: SameLimits = SAME_LIMITS): Promise<SameFound> {
  const now = io.now ?? (() => Date.now()), began = now();
  const bySize = new Map<string, CopyFile[]>();
  for (const file of files) {
    if (!file.size) continue;
    const key = file.size >= limits.least ? String(file.size) : `${file.size} ${plainName(nameOf(file.path))}`, at = bySize.get(key);
    if (at) at.push(file); else bySize.set(key, [file]);
  }
  const wasted = (group: readonly CopyFile[]) => (group[0]?.size ?? 0) * (group.length - 1);
  const groups = [...bySize.values()].filter((group) => group.length > 1).sort((a, b) => wasted(b) - wasted(a));
  const out: SameFound = { sets: [], more: 0, big: 0, left: 0, unread: 0 };
  let total = 0;
  const over = () => io.stopped() || total >= limits.total || now() - began >= limits.ms;
  for (const [index, group] of groups.entries()) {
    const size = group[0]?.size ?? 0;
    if (size > limits.file) { out.big += group.length; continue; }
    if (over()) { out.left += group.length; continue; }
    io.progress?.(index, groups.length);
    const { equal, unread, cut } = await split(group, size, io, limits, over, (bytes) => { total += bytes; });
    if (cut) { out.left += group.length; continue; }
    out.unread += unread;
    out.sets.push(...equal);
  }
  out.sets.sort((a, b) => wasted(b) - wasted(a));
  out.more = Math.max(0, out.sets.length - limits.sets);
  out.sets = out.sets.slice(0, limits.sets);
  return out;
}
