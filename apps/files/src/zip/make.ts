// Open and make zip files (Labs): making a zip. The folders are walked first, so the person sees how much it is and what is left out
// before anything is written; then each file is packed and written as it comes, so the whole never has to fit in memory. Pure but
// for the disk it is handed.
import { nextFreeName, TRASH_DIR } from "../core";
import { joinPath, pathSafety, requireLeafName, requireSafePath } from "../policy";
import { countFiles, isClutter, sizeWords } from "./contents";
import { JobStopped, PART, PartFile, PIECE, type Disk } from "./disk";
import type { Failed, Watch } from "./takeout";
import { crc32 } from "./read";

/** The most that goes into one zip: any program can open it, and it is made in a few minutes at most. */
export const MOST_IN = { bytes: 2 * 1024 * 1024 * 1024, files: 10_000, depth: 40 };
export const limitWords = `Up to ${MOST_IN.files.toLocaleString("en-US")} files and ${sizeWords(MOST_IN.bytes)} fit in one zip here.`;
const WHOLE = 8 * 1024 * 1024;

export interface ZipPick { path: string; dir: boolean; size: number; mtime?: number | null }
export interface InFile { path: string; name: string; dir: boolean; size: number; mtime: number | null }
export interface InPlan {
  /** Folders and files with their names inside the zip, each folder before what is in it. */
  items: InFile[];
  files: number;
  bytes: number;
  left: { system: number; protected: number; other: number; history: number; trash: boolean };
  /** Folders that could not be read, by name. */
  unread: string[];
  /** Why it can't be made, in words. */
  refused?: string;
}

const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
/** Kinds that are packed already: packing them again takes time and saves nothing. */
const PACKED = new Set(("jpg jpeg png gif webp avif heic heif mp4 m4v mov mkv webm avi mp3 m4a aac ogg opus flac zip gz tgz bz2 xz 7z rar zst br jar apk docx xlsx pptx odt ods odp epub pages numbers key woff woff2 dmg pkg").split(" "));
export const isPacked = (name: string): boolean => PACKED.has(/\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? "");

/** The zip's name for what goes in: the item's own without its ending, or the folder's for several. */
export function zipNameFor(picks: readonly ZipPick[], folder: string): string {
  const [only] = picks;
  const name = picks.length === 1 && only ? only.dir ? leaf(only.path) : leaf(only.path).replace(/(?<=.)\.[^.]{1,10}$/, "") : folder ? leaf(folder) : "Picked files";
  return `${name}.zip`;
}

export async function planZip(picks: readonly ZipPick[], disk: Pick<Disk, "list">, go: () => boolean, progress: (files: number) => void, limits = MOST_IN): Promise<InPlan> {
  const plan: InPlan = { items: [], files: 0, bytes: 0, left: { system: 0, protected: 0, other: 0, history: 0, trash: false }, unread: [] };
  const names = new Set<string>();
  /** Answers whether the walk goes on. */
  const add = (item: InFile): boolean => {
    plan.items.push(item);
    if (!item.dir) { plan.files++; plan.bytes += item.size; }
    if (plan.items.length > limits.files) plan.refused = `This is more than ${limits.files.toLocaleString("en-US")} files and folders, the most Files puts in one zip.`;
    else if (plan.bytes > limits.bytes) plan.refused = `This is more than ${sizeWords(limits.bytes)}, the most Files puts in one zip.`;
    return !plan.refused;
  };
  const skip = (path: string, name: string, kind: string, blocked: boolean): boolean => {
    if (name.toLowerCase() === TRASH_DIR) { plan.left.trash = true; return true; }
    if (isClutter(name) || name.startsWith(PART)) { plan.left.system++; return true; }
    if (name.toLowerCase() === ".git") { plan.left.history++; return true; }
    if (blocked || pathSafety(path).blocked) { plan.left.protected++; return true; }
    if ((kind !== "dir" && kind !== "file") || name.includes("\\")) { plan.left.other++; return true; }
    return false;
  };
  const todo: { path: string; name: string; depth: number }[] = [];
  for (const pick of picks) {
    const own = leaf(pick.path);
    if (skip(pick.path, own, pick.dir ? "dir" : "file", false)) continue;
    const name = nextFreeName(own.normalize("NFC"), names, pick.dir ? "dir" : "file");
    names.add(name);
    if (!add({ path: pick.path, name, dir: pick.dir, size: pick.dir ? 0 : pick.size, mtime: pick.mtime ?? null })) return plan;
    if (pick.dir) todo.push({ path: pick.path, name, depth: 1 });
  }
  for (let at = todo.shift(); at; at = todo.shift()) {
    if (!go()) return plan;
    let entries: Awaited<ReturnType<Disk["list"]>>;
    try { entries = await disk.list(at.path); }
    catch (e) { if (e instanceof JobStopped) throw e; plan.unread.push(at.name); continue; }
    const used = new Set<string>();
    for (const entry of entries) {
      if (skip(entry.path, entry.name, entry.kind, entry.blocked)) continue;
      // Written the one way every system reads it; a name that would then stand twice stays as the disk has it.
      let own = entry.name.normalize("NFC");
      if (used.has(own)) own = entry.name;
      used.add(own);
      const name = `${at.name}/${own}`, dir = entry.kind === "dir";
      if (dir && at.depth >= limits.depth) { plan.unread.push(name); continue; }
      if (!add({ path: entry.path, name, dir, size: dir ? 0 : entry.size, mtime: entry.mtime })) return plan;
      if (dir) todo.push({ path: entry.path, name, depth: at.depth + 1 });
    }
    progress(plan.files);
  }
  if (!plan.items.length) plan.refused = "There is nothing here that can go into a zip.";
  return plan;
}

/** What stays out of the zip, in one line; empty when all goes in. */
export function leftWords({ left, unread }: Pick<InPlan, "left" | "unread">): string {
  const parts = [
    left.system && `${left.system.toLocaleString("en-US")} system ${left.system === 1 ? "file" : "files"}`,
    left.trash && "the Trash of Files",
    left.history && "code history (.git)",
    left.protected && `${left.protected.toLocaleString("en-US")} protected ${left.protected === 1 ? "item" : "items"}`,
    left.other && `${left.other.toLocaleString("en-US")} ${left.other === 1 ? "link or odd name" : "links or odd names"}`,
    unread.length && `${unread.length.toLocaleString("en-US")} ${unread.length === 1 ? "folder" : "folders"} that can't be read`,
  ].filter((p): p is string => !!p);
  const last = parts.pop();
  return last ? `Left out: ${parts.length ? `${parts.join(", ")} and ${last}` : last}.` : "";
}

const utf8 = new TextEncoder();
/** Date and time as a zip keeps them: local time, in steps of two seconds, from 1980 on. */
export function dosStamp(ms: number | null): { date: number; time: number } {
  const d = new Date(ms ?? Number.NaN), year = d.getFullYear();
  if (!Number.isFinite(year) || year < 1980) return { date: (1 << 5) | 1, time: 0 };
  if (year > 2107) return { date: (127 << 9) | (12 << 5) | 31, time: (23 << 11) | (59 << 5) | 29 };
  return { date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(), time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1) };
}
interface Written { name: Uint8Array; dir: boolean; method: number; flags: number; crc: number; packed: number; size: number; at: number; mtime: number | null }
/** The exact time too, for programs that read it: a zip's own has no time zone. */
const timeExtra = (ms: number | null): Uint8Array => {
  if (ms === null || !Number.isFinite(ms) || ms < 0 || ms / 1000 > 0x7fffffff) return new Uint8Array();
  const b = new Uint8Array(9), v = new DataView(b.buffer);
  v.setUint16(0, 0x5455, true); v.setUint16(2, 5, true); b[4] = 1; v.setInt32(5, Math.floor(ms / 1000), true);
  return b;
};
const UTF8 = 0x800, LATER = 8;
function headerOf(f: Written, central: boolean): Uint8Array {
  const extra = timeExtra(f.mtime), start = central ? 46 : 30, b = new Uint8Array(start + f.name.length + extra.length), v = new DataView(b.buffer), { date, time } = dosStamp(f.mtime);
  // In front of the file, a size that is not known yet stands as nothing and comes after it.
  const known = central || !(f.flags & LATER), o = central ? 2 : 0;
  v.setUint32(0, central ? 0x02014b50 : 0x04034b50, true);
  if (central) v.setUint16(4, (3 << 8) | 20, true);
  v.setUint16(4 + o, 20, true); v.setUint16(6 + o, f.flags, true); v.setUint16(8 + o, f.method, true); v.setUint16(10 + o, time, true); v.setUint16(12 + o, date, true);
  v.setUint32(14 + o, known ? f.crc : 0, true); v.setUint32(18 + o, known ? f.packed : 0, true); v.setUint32(22 + o, known ? f.size : 0, true);
  v.setUint16(26 + o, f.name.length, true); v.setUint16(28 + o, extra.length, true);
  if (central) { v.setUint32(38, ((f.dir ? 0o40755 : 0o100644) << 16 | (f.dir ? 0x10 : 0)) >>> 0, true); v.setUint32(42, f.at, true); }
  b.set(f.name, start); b.set(extra, start + f.name.length);
  return b;
}
function endOf(count: number, length: number, at: number): Uint8Array {
  const b = new Uint8Array(22), v = new DataView(b.buffer);
  v.setUint32(0, 0x06054b50, true); v.setUint16(8, count, true); v.setUint16(10, count, true); v.setUint32(12, length, true); v.setUint32(16, at, true);
  return b;
}
const deflated = (from: ReadableStream<Uint8Array>) => from.pipeThrough(new CompressionStream("deflate-raw") as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
async function deflate(bytes: Uint8Array): Promise<Uint8Array> { return new Uint8Array(await new Response(deflated(new Blob([bytes as BlobPart]).stream())).arrayBuffer()); }

export interface InResult { path?: string; files: number; size: number; failed: Failed[]; left: string; stopped: boolean; broke?: string }

/** Write the zip into `folder` under `wanted` or its next free number. It has that name only once it is whole. */
export async function makeZip(plan: InPlan, folder: string, wanted: string, disk: Disk, watch: Watch): Promise<InResult> {
  const out: InResult = { files: 0, size: 0, failed: [], left: leftWords(plan), stopped: false }, name = requireLeafName(wanted);
  const part = new PartFile(disk, folder), list: Written[] = [];
  let bytes = 0;
  class Stop extends Error {}
  const going = () => { if (!watch.go()) throw new Stop(); };
  const changed = () => new JobStopped("A file changed while it was being packed. Try again when nothing is writing to it.");
  /** The file from start to end, in pieces; `size` is what it held at the first one. */
  async function* pieces(path: string, size: number, seen?: (n: number) => void): AsyncGenerator<Uint8Array> {
    for (let at = 0; at < size;) {
      going();
      const got = await disk.read(path, at, Math.min(PIECE, size - at));
      if (got.size !== size || !got.bytes.length) throw changed();
      at += got.bytes.length;
      seen?.(at);
      yield got.bytes;
    }
  }
  const put = async (item: InFile) => {
    const f: Written = { name: utf8.encode(item.dir ? `${item.name}/` : item.name), dir: item.dir, method: 0, flags: UTF8, crc: 0, packed: 0, size: 0, at: part.at, mtime: item.mtime };
    if (f.name.length > 0xffff) throw new Error("Its name is too long for a zip.");
    if (item.dir) { await part.push(headerOf(f, false)); list.push(f); return; }
    const first = await disk.read(item.path, 0, PIECE), size = first.size, moved = (n: number) => watch.progress(bytes + n, out.files);
    f.size = size;
    if (size <= WHOLE) {
      let all = first.bytes;
      if (all.length < size) { const more = await disk.read(item.path, all.length, size - all.length); const both = new Uint8Array(size); if (all.length + more.bytes.length !== size) throw changed(); both.set(all); both.set(more.bytes, all.length); all = both; }
      f.crc = crc32(all);
      const small = isPacked(item.name) || !size ? all : await deflate(all), data = small.length < size ? small : all;
      f.method = data === all ? 0 : 8; f.packed = data.length;
      going();
      await part.push(headerOf(f, false)); await part.push(data);
    } else if (isPacked(item.name)) {
      // As it is: read once for its checksum, which stands in front of it, and once more to write it.
      for await (const b of pieces(item.path, size, (n) => moved(n / 2))) f.crc = crc32(b, f.crc);
      f.packed = size;
      await part.push(headerOf(f, false));
      let again = 0;
      for await (const b of pieces(item.path, size, (n) => moved((size + n) / 2))) { again = crc32(b, again); await part.push(b); }
      if (again !== f.crc) throw changed();
    } else {
      f.method = 8; f.flags |= LATER;
      await part.push(headerOf(f, false));
      const from = pieces(item.path, size, moved), begun = part.at;
      const reader = deflated(new ReadableStream<Uint8Array>({
        async pull(to) { const next = await from.next(); if (next.done) to.close(); else { f.crc = crc32(next.value, f.crc); to.enqueue(next.value); } },
      }, { highWaterMark: 1 })).getReader();
      for (;;) { const { done, value } = await reader.read(); if (done) break; await part.push(value); }
      f.packed = part.at - begun;
      const after = new Uint8Array(16), v = new DataView(after.buffer);
      v.setUint32(0, 0x08074b50, true); v.setUint32(4, f.crc, true); v.setUint32(8, f.packed, true); v.setUint32(12, size, true);
      await part.push(after);
    }
    list.push(f);
    out.files++;
  };
  try {
    for (const item of plan.items) {
      going();
      watch.progress(bytes, out.files);
      const before = part.at;
      try { await put(item); }
      catch (e) {
        // One that can't be read is left out and said; once part of a file is written, the zip can't be made whole any more.
        if (e instanceof Stop || e instanceof JobStopped || part.at !== before) throw e;
        out.failed.push({ name: item.name, why: watch.words(e) });
      }
      bytes += item.size;
      if (part.at > 0xffff0000) throw new JobStopped("The zip grew larger than most programs can open.");
    }
    if (!out.files && plan.files) throw new JobStopped("None of the files could be read, so no zip was made.");
    const at = part.at;
    for (const f of list) await part.push(headerOf(f, true));
    await part.push(endOf(list.length, part.at - at, at));
    going();
    out.size = part.at;
    out.path = await part.finish(async () => { going(); return requireSafePath(joinPath(folder, nextFreeName(name, await disk.names(folder)))); });
    watch.progress(bytes, out.files);
  } catch (e) {
    if (e instanceof Stop) out.stopped = true; else out.broke = watch.words(e);
  } finally { await part.drop(); }
  return out;
}

export function madeWords(r: InResult): string {
  if (!r.path) return r.stopped ? "Stopped. No zip was made." : `No zip was made. ${r.broke ?? ""}`.trim();
  const said = [`Made “${leaf(r.path)}”: ${countFiles(r.files)}, ${sizeWords(r.size)}.`];
  if (r.failed.length) said.push(`${countFiles(r.failed.length)} could not be read and ${r.failed.length === 1 ? "is" : "are"} not in it.`);
  if (r.left) said.push(r.left);
  return said.join(" ");
}
