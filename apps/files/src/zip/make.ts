// Look inside a zip (Labs): making one. Each file is packed on its own and kept as it is when packing does not make it smaller. The
// zip has a hidden name until it is whole. What nobody means to send (a Mac's .DS_Store, node_modules) stays out, and is named.
import { nextFreeName } from "../core";
import { KEPT_DIR } from "../keepfolder/keep";
import type { Failed } from "../pick/job";
import { joinPath, pathSafety } from "../policy";
import { crc32 } from "./format";
import { fileWriter, type WriteSteps } from "./unpack";

export const MAKE_LIMITS = { bytes: 500 * 1024 * 1024, files: 20_000, depth: 32 };
const READ = 4 * 1024 * 1024, HOLD = 16 * 1024 * 1024;

export interface PackItem { path: string; kind: string }
export interface PackEntry { path: string; name: string; folder: boolean; size: number; mtime?: number }
export interface PackPlan { entries: PackEntry[]; bytes: number; files: number; /** What stays out, and how many of each: "node_modules", ".DS_Store", "protected files". */ out: Map<string, number> }
export interface PackSteps extends WriteSteps {
  list(folder: string): Promise<readonly { name: string; kind: string; size: number; mtime?: number | null }[]>;
  read(path: string, offset: number, length: number): Promise<Uint8Array>;
}
export interface PackWatch { go(): boolean; progress(finished: number, share: number, total: number): void }

const JUNK = new Set([".ds_store", "thumbs.db", "ehthumbs.db", "desktop.ini", "__macosx", "node_modules", ".git", ".mini-trash", KEPT_DIR]);
const LINKS = "links", PROTECTED = "protected files";

/** Everything that goes in, found before anything is written, so one that is too large is refused at once. */
export async function planPack(items: readonly PackItem[], steps: Pick<PackSteps, "list">, go: () => boolean): Promise<PackPlan> {
  const plan: PackPlan = { entries: [], bytes: 0, files: 0, out: new Map() }, tops = new Set<string>(), above = new Map<string, Promise<readonly { name: string; kind: string; size: number; mtime?: number | null }[]>>();
  const skip = (what: string) => plan.out.set(what, (plan.out.get(what) ?? 0) + 1);
  const add = (entry: PackEntry) => {
    if (plan.entries.length >= MAKE_LIMITS.files) throw new Error(`That is more than ${MAKE_LIMITS.files.toLocaleString("en-US")} files, the most Files puts into one zip. Nothing was made.`);
    plan.entries.push(entry);
    if (entry.folder) return;
    plan.files++;
    plan.bytes += entry.size;
    if (plan.bytes > MAKE_LIMITS.bytes) throw new Error("That is more than 500 MB, the most Files puts into one zip. Nothing was made.");
  };
  const visit = async (path: string, row: { name: string; kind: string; size: number; mtime?: number | null }, name: string, depth: number, picked: boolean): Promise<void> => {
    if (!go()) return;
    // Something the person picked by name goes in, whatever it is called. In a folder they picked it stays out.
    if (!picked && JUNK.has(row.name.toLowerCase())) { skip(row.name); return; }
    if (pathSafety(path).blocked || row.name.includes("\\") || row.name.startsWith(".mini-making-")) { skip(PROTECTED); return; }
    if (row.kind === "file") { add({ path, name, folder: false, size: row.size, mtime: row.mtime ?? undefined }); return; }
    if (row.kind !== "dir" || depth > MAKE_LIMITS.depth) { skip(LINKS); return; }
    add({ path, name: `${name}/`, folder: true, size: 0, mtime: row.mtime ?? undefined });
    for (const inside of await steps.list(path)) await visit(joinPath(path, inside.name), inside, `${name}/${inside.name}`, depth + 1, false);
  };
  for (const item of items) {
    const cut = item.path.lastIndexOf("/"), folder = item.path.slice(0, Math.max(0, cut)), leaf = item.path.slice(cut + 1);
    let rows = above.get(folder);
    if (!rows) { rows = steps.list(folder); above.set(folder, rows); }
    const row = (await rows).find((one) => one.name === leaf);
    if (!row) throw new Error(`${leaf} is no longer there. Nothing was made.`);
    // Picked in two folders, both called the same: each keeps a place of its own.
    const name = nextFreeName(leaf, tops, row.kind);
    tops.add(name);
    await visit(item.path, row, name, 0, true);
  }
  return plan;
}

const encoder = new TextEncoder();
/** Local time in steps of two seconds, as zip has it. Before 1980 there is none. */
export function dosStamp(at: number | undefined): [date: number, time: number] {
  const d = new Date(at ?? Date.now()), year = d.getFullYear();
  if (!(year >= 1980) || year > 2107) return [(1 << 5) | 1, 0];
  return [((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(), (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)];
}
interface Head { name: Uint8Array; folder: boolean; method: number; crc: number; packed: number; size: number; offset: number; mtime?: number }
function header(h: Head, central: boolean): Uint8Array {
  // Beside the local time, the moment itself, which reads the same in another time zone.
  const exact = h.mtime !== undefined && h.mtime > 0 && h.mtime / 1000 < 0x7fffffff, fixed = central ? 46 : 30, out = new Uint8Array(fixed + h.name.length + (exact ? 9 : 0)), v = new DataView(out.buffer);
  const [date, time] = dosStamp(h.mtime);
  v.setUint32(0, central ? 0x02014b50 : 0x04034b50, true);
  let at = 4;
  const u16 = (n: number) => { v.setUint16(at, n, true); at += 2; }, u32 = (n: number) => { v.setUint32(at, n >>> 0, true); at += 4; };
  if (central) u16((3 << 8) | 20);
  // 0x0800: the name is UTF-8.
  u16(20); u16(0x0800); u16(h.method); u16(time); u16(date); u32(h.crc); u32(h.packed); u32(h.size); u16(h.name.length); u16(exact ? 9 : 0);
  if (central) { u16(0); u16(0); u16(0); u32(((h.folder ? 0o40755 : 0o100644) << 16) | (h.folder ? 0x10 : 0)); u32(h.offset); }
  out.set(h.name, fixed);
  if (exact) { at = fixed + h.name.length; u16(0x5455); u16(5); v.setUint8(at, 1); v.setInt32(at + 1, Math.floor((h.mtime ?? 0) / 1000), true); }
  return out;
}

/** Already packed by its own kind: packing it again only takes time. */
const PACKED = /\.(zip|gz|tgz|bz2|xz|7z|rar|zst|jpe?g|png|gif|webp|avif|heic|mp3|m4a|aac|ogg|opus|flac|mp4|m4v|mov|webm|mkv|avi|docx|xlsx|pptx|odt|ods|odp|epub|woff2?|apk|jar|dmg)$/i;
const CHANGED = "It changed while it was being read.";

export interface Made { path: string; files: number; before: number; after: number; failed: Failed[]; out: Map<string, number> }

/** Makes the zip in `folder` and answers what came of it, or nothing when it was stopped (then nothing is left behind). */
export async function pack(items: readonly PackItem[], folder: string, name: string, steps: PackSteps, watch: PackWatch): Promise<Made | undefined> {
  const plan = await planPack(items, steps, watch.go);
  if (!watch.go()) return undefined;
  if (!plan.entries.length) throw new Error("There is nothing here that can go into a zip.");
  if (plan.files === 0 && [...plan.out.values()].some(Boolean)) throw new Error("Everything in it stays out of a zip, so nothing was made.");
  const writer = fileWriter(folder, steps), heads: Head[] = [], failed: Failed[] = [];
  let read = 0, count = 0, before = 0;
  const said = (extra = 0) => watch.progress(count, plan.bytes ? Math.min(1, (read + extra) / plan.bytes) : count / plan.entries.length, plan.files);
  /** All of a file as it is now, up to `most`: it may have been saved again since it was listed, and half of a document is no document. */
  const pieces = async function* (path: string, listed: number, most = listed <= HOLD ? HOLD : listed + HOLD) {
    for (let at = 0; ;) {
      const piece = await steps.read(path, at, READ);
      at += piece.length;
      if (at > most || (!at && listed)) throw new Error(CHANGED);
      if (piece.length) yield piece;
      if (piece.length < READ) return;
    }
  };
  /** The first `size` bytes, as they were read before: a log may have grown meanwhile. */
  const again = async function* (path: string, size: number) {
    for (let at = 0; at < size;) {
      const piece = await steps.read(path, at, Math.min(READ, size - at));
      if (!piece.length) throw new Error(CHANGED);
      at += piece.length;
      yield piece;
    }
  };
  try {
    for (const entry of plan.entries) {
      if (!watch.go()) { await writer.drop(); return undefined; }
      const head: Head = { name: encoder.encode(entry.name.normalize("NFC")), folder: entry.folder, method: 0, crc: 0, packed: 0, size: 0, offset: writer.size, mtime: entry.mtime };
      if (entry.folder) { await writer.write(header(head, false)); heads.push(head); continue; }
      said();
      const raw: Uint8Array[] = [], small: Uint8Array[] = [];
      try {
        const press = !PACKED.test(entry.name) && entry.size > 64 && typeof CompressionStream === "function" ? new CompressionStream("deflate-raw") : undefined;
        const sink = press?.writable.getWriter(), out = press && (async () => { const r = press.readable.getReader(); for (;;) { const got = await r.read(); if (got.done) return; small.push(got.value); head.packed += got.value.length; } })();
        out?.catch(() => {});
        for await (const piece of pieces(entry.path, entry.size)) {
          if (!watch.go()) { void sink?.abort().catch(() => {}); await writer.drop(); return undefined; }
          head.crc = crc32(piece, head.crc); head.size += piece.length;
          if (entry.size <= HOLD) raw.push(piece);
          await sink?.write(piece as Uint8Array<ArrayBuffer>);
          said(head.size);
        }
        await sink?.close();
        await out;
        if (press && head.packed < head.size) head.method = 8;
        else head.packed = head.size;
      } catch (error) {
        // Left out and said: a zip that quietly misses a file would be worse.
        failed.push({ path: entry.path, why: steps.words(error) });
        read += entry.size; count++;
        continue;
      }
      await writer.write(header(head, false));
      if (head.method === 8) for (const piece of small) await writer.write(piece);
      else if (entry.size <= HOLD) for (const piece of raw) await writer.write(piece);
      else {
        // Too long to hold: read once more, and it must be what was read before.
        let crc = 0;
        for await (const piece of again(entry.path, head.size)) {
          if (!watch.go()) { await writer.drop(); return undefined; }
          crc = crc32(piece, crc);
          await writer.write(piece);
        }
        if (crc !== head.crc) throw new Error(`${entry.name} changed while it was being read. Nothing was made. Try again.`);
      }
      heads.push(head);
      read += entry.size; count++; before += head.size;
    }
    if (!heads.some((head) => !head.folder) && plan.files) throw new Error(`None of the files could be read. ${failed[0]?.why ?? ""}`.trim());
    const listAt = writer.size;
    for (const head of heads) await writer.write(header(head, true));
    const end = new Uint8Array(22), v = new DataView(end.buffer);
    v.setUint32(0, 0x06054b50, true); v.setUint16(8, heads.length, true); v.setUint16(10, heads.length, true); v.setUint32(12, writer.size - listAt, true); v.setUint32(16, listAt, true);
    await writer.write(end);
    said();
    const after = writer.size;
    const path = await writer.finish(async () => nextFreeName(name, await steps.names(folder)));
    return { path, files: heads.filter((head) => !head.folder).length, before, after, failed, out: plan.out };
  } catch (error) { await writer.drop(); throw error; }
}

/** The zip's name: the one folder, or the first file without its ending. */
export function zipName(items: readonly PackItem[]): string {
  const first = items.find((item) => item.kind === "dir" && items.length === 1) ?? items[0], leaf = first?.path.slice(first.path.lastIndexOf("/") + 1) ?? "";
  const dot = leaf.lastIndexOf("."), stem = first?.kind !== "dir" && dot > 0 ? leaf.slice(0, dot) : leaf;
  return `${(stem || "Files").replace(/^\.+/, "") || "Files"}.zip`;
}
