// Open and make zip files (Labs): taking files out. First a plan, which only gives names and counts, then the job, one file at a
// time. Everything is made new: a name that is in use gets a number, and nothing is written over. Pure but for the disk it is handed.
import { nextFreeName } from "../core";
import { joinPath, requireSafePath } from "../policy";
import { countFiles, entryWords, sizeWords, topTicked, type ZipContents, type ZipNode } from "./contents";
import { JobStopped, PartFile, PIECE, taken, type Disk } from "./disk";
import { crc32, readEntry, ZipError, type ReadRange, type ZipEntry } from "./read";

/** The most one job writes, so a small zip that unpacks to very much can't fill the disk. */
export const MOST_OUT = { bytes: 2 * 1024 * 1024 * 1024, files: 10_000 };
/** Up to this size a file is checked whole before it is written; a larger one goes through a hidden file. */
const WHOLE = 8 * 1024 * 1024;

export interface OutFile { entry: ZipEntry; /** Its place under the top item, that item's own name first. */ to: string; name: string }
export interface OutPlan {
  /** What appears in the folder: the one new folder, or each ticked item. */
  tops: { name: string; dir: boolean }[];
  /** Folders, each before the ones in it. */
  folders: string[];
  files: OutFile[];
  bytes: number;
  /** Files that stay in the zip because they can't be taken out. */
  stay: number;
}

/** The new folder's name: the zip's own, without its ending. */
export function folderNameOf(zip: string): string {
  const leaf = zip.slice(zip.lastIndexOf("/") + 1), stem = leaf.replace(/\.zip$/i, "").replace(/[\s.]+$/, "").trim();
  return stem && stem !== leaf ? stem : `${stem || "Zip"} files`;
}

/** Names in one folder that no disk takes for the same: a Mac and Windows read "A.txt" and "a.txt" as one. */
const same = (name: string) => name.normalize("NFC").toLowerCase();

function planUnder(plan: OutPlan, at: ZipNode, to: string): void {
  const used = new Map<string, string>();
  for (const child of at.children) if (child.dir) {
    // Two folders whose names differ only by case are one folder on many disks, and what is in them goes together.
    const known = used.get(same(child.name)), name = known ?? child.name;
    if (!known) { used.set(same(name), name); plan.folders.push(joinPath(to, name)); }
    planUnder(plan, child, joinPath(to, name));
  }
  const names = new Set(used.values()), lower = new Set(used.keys());
  for (const child of at.children) if (!child.dir) {
    if (child.trouble || !child.entry) { plan.stay++; continue; }
    const name = lower.has(same(child.name)) ? nextFreeName(child.name, names) : child.name;
    names.add(name); lower.add(same(name));
    plan.files.push({ entry: child.entry, to: joinPath(to, name), name: child.name });
    plan.bytes += child.size;
  }
}
const planned = (tops: OutPlan["tops"]): OutPlan => ({ tops, folders: [], files: [], bytes: 0, stay: 0 });
/** Merged folders can bring the same place twice: the later file gets a number. */
function apart(plan: OutPlan): OutPlan {
  const seen = new Set<string>();
  for (const file of plan.files) {
    if (seen.has(same(file.to))) {
      const cut = file.to.lastIndexOf("/"), folder = file.to.slice(0, Math.max(0, cut)), inside = `${same(folder)}/`;
      file.to = joinPath(folder, nextFreeName(file.to.slice(cut + 1), [...seen].filter((to) => to.startsWith(inside)).map((to) => to.slice(inside.length))));
    }
    seen.add(same(file.to));
  }
  return plan;
}

/** Everything, in one new folder. A zip with one folder at the top gives that folder's contents, not a folder in a folder. */
export function planAll(contents: ZipContents, zip: string, there: Iterable<string>): OutPlan {
  const name = nextFreeName(folderNameOf(zip), there, "dir"), plan = planned([{ name, dir: true }]);
  const [only] = contents.root.children, from = contents.root.children.length === 1 && only?.dir ? only : contents.root;
  plan.folders.push(name);
  planUnder(plan, from, name);
  return apart(plan);
}
/** The ticked files and folders, beside the zip. */
export function planSome(contents: ZipContents, ticked: ReadonlySet<string>, there: Iterable<string>): OutPlan {
  const plan = planned([]), names = new Set(there);
  for (const at of topTicked(contents, ticked)) {
    if (!at.dir && (at.trouble || !at.entry)) { plan.stay++; continue; }
    const name = nextFreeName(at.name, names, at.dir ? "dir" : "file");
    names.add(name); plan.tops.push({ name, dir: at.dir });
    if (at.dir) { plan.folders.push(name); planUnder(plan, at, name); }
    else if (at.entry) { plan.files.push({ entry: at.entry, to: name, name: at.name }); plan.bytes += at.size; }
  }
  return apart(plan);
}
/** Why the job does not start, in words. */
export function tooMuch(plan: Pick<OutPlan, "bytes" | "files">, limits = MOST_OUT): string {
  if (plan.bytes > limits.bytes) return `That is ${sizeWords(plan.bytes)} once unpacked. Files takes out up to ${sizeWords(limits.bytes)} at a time.`;
  if (plan.files.length > limits.files) return `That is ${countFiles(plan.files.length)}. Files takes out up to ${limits.files.toLocaleString("en-US")} at a time.`;
  return "";
}

/** A file out of the zip in pieces, for one too large to hold whole. The last piece comes only when the zip's own size and checksum agree. */
export async function* unpack(entry: ZipEntry, read: ReadRange): AsyncGenerator<Uint8Array> {
  const head = await read(entry.at, 30), v = new DataView(head.buffer, head.byteOffset, head.byteLength);
  if (head.length !== 30 || v.getUint32(0, true) !== 0x04034b50) throw new ZipError("damaged");
  const from = entry.at + 30 + v.getUint16(26, true) + v.getUint16(28, true);
  let at = 0, size = 0, crc = 0;
  const packed = new ReadableStream<Uint8Array>({
    async pull(to) {
      if (at >= entry.packed) { to.close(); return; }
      const bytes = await read(from + at, Math.min(PIECE, entry.packed - at));
      if (!bytes.length) throw new ZipError("damaged");
      at += bytes.length;
      to.enqueue(bytes);
    },
  }, { highWaterMark: 1 });
  const reader = (entry.method === 0 ? packed : packed.pipeThrough(new DecompressionStream("deflate-raw") as unknown as ReadableWritablePair<Uint8Array, Uint8Array>)).getReader();
  try {
    for (;;) {
      let next: ReadableStreamReadResult<Uint8Array>;
      try { next = await reader.read(); }
      catch (e) { throw e instanceof TypeError ? new ZipError("damaged") : e; }
      if (next.done) break;
      size += next.value.length;
      if (size > entry.size) throw new ZipError("damaged");
      crc = crc32(next.value, crc);
      yield next.value;
    }
    if (size !== entry.size || crc !== entry.crc) throw new ZipError("damaged");
  } finally { await reader.cancel().catch(() => {}); }
}

export interface Failed { name: string; why: string }
export interface OutResult {
  /** What was made beside the zip, for Undo. */
  made: string[];
  /** The one new folder, when all was taken out. */
  folder?: string;
  files: number;
  total: number;
  failed: Failed[];
  stay: number;
  stopped: boolean;
  /** Why it ended before the last file, when nobody stopped it. */
  broke?: string;
}
export interface Watch { go(): boolean; progress(bytes: number, files: number): void; words(error: unknown): string }

/** Several writes in a row that fail are the disk, not the files. */
const FAILS_IN_A_ROW = 5;

export async function takeOut(plan: OutPlan, folder: string, whole: boolean, read: ReadRange, disk: Disk, watch: Watch): Promise<OutResult> {
  const out: OutResult = { made: [], files: 0, total: plan.files.length, failed: [], stay: plan.stay, stopped: false };
  // A top item gets its real name when it is made: what is in it follows. Folders are made when something goes into them, or at the end.
  const real = new Map<string, string>(), ready = new Set<string>();
  const place = (to: string) => { const [top = "", ...rest] = to.split("/"); return requireSafePath(joinPath(folder, [real.get(top) ?? top, ...rest].join("/"))); };
  const freeTop = async (name: string, dir: boolean) => nextFreeName(name, await disk.names(folder), dir ? "dir" : "file");
  const folderReady = async (to: string) => {
    const top = to.split("/")[0] ?? "";
    if (!real.has(top)) {
      for (let turn = 0; ; turn++) {
        const name = await freeTop(top, true), path = requireSafePath(joinPath(folder, name));
        let made = false;
        try { made = await disk.mkdir(path); } catch (e) { if (!taken(e)) throw e; }
        if (made) { real.set(top, name); ready.add(top); out.made.push(path); if (whole) out.folder = path; break; }
        if (turn >= 5) throw new JobStopped("Files couldn't find a free name for the new folder. Try again.");
      }
    }
    if (!ready.has(to)) { await disk.mkdir(place(to)); ready.add(to); }
  };
  /** Its name, or for one beside the zip the next free one. */
  const name = (file: OutFile) => async (turn: number) => {
    const top = !file.to.includes("/");
    if (!top && turn === 0) return place(file.to);
    const cut = file.to.lastIndexOf("/"), parent = top ? folder : place(file.to.slice(0, cut));
    return requireSafePath(joinPath(parent, nextFreeName(file.to.slice(cut + 1), await disk.names(parent))));
  };
  const one = async (file: OutFile, moved: (bytes: number) => void): Promise<string | undefined> => {
    const cut = file.to.lastIndexOf("/");
    if (file.entry.size <= WHOLE && file.entry.packed <= WHOLE) {
      const bytes = await readEntry(file.entry, read, WHOLE);
      if (cut > 0) await folderReady(file.to.slice(0, cut));
      if (!watch.go()) return undefined;
      for (let turn = 0; ; turn++) {
        const path = await name(file)(turn);
        try { await disk.create(path, bytes); return path; }
        catch (e) {
          if (taken(e) && turn < 5) continue;
          // Made but not filled (a full disk): this file is ours, because `create` never opens one that is there.
          if (!taken(e)) { const half = await disk.stat(path).catch(() => undefined); if (half && !half.dir && half.size < bytes.length) await disk.remove(path).catch(() => {}); }
          throw e;
        }
      }
    }
    if (cut > 0) await folderReady(file.to.slice(0, cut));
    const part = new PartFile(disk, cut > 0 ? place(file.to.slice(0, cut)) : folder);
    try {
      for await (const bytes of unpack(file.entry, read)) {
        if (!watch.go()) return undefined;
        await part.push(bytes);
        moved(part.at);
      }
      return await part.finish(name(file));
    } finally { await part.drop(); }
  };
  let bytes = 0, row = 0;
  try {
    for (const file of plan.files) {
      if (!watch.go()) { out.stopped = true; break; }
      watch.progress(bytes, out.files + out.failed.length);
      try {
        const made = await one(file, (part) => watch.progress(bytes + part, out.files + out.failed.length));
        if (made === undefined) { out.stopped = true; break; }
        out.files++; row = 0;
        if (!file.to.includes("/")) out.made.push(made);
      } catch (e) {
        if (e instanceof JobStopped) throw e;
        out.failed.push({ name: file.name, why: entryWords(e, watch.words) });
        if (!(e instanceof ZipError) && ++row >= FAILS_IN_A_ROW) throw new JobStopped("Several files in a row could not be written, so this ended early.");
      }
      bytes += file.entry.size;
    }
    if (!out.stopped) for (const to of plan.folders) await folderReady(to);
    watch.progress(bytes, out.files + out.failed.length);
  } catch (e) { out.broke = watch.words(e); }
  // Nothing came out: the folder made for it goes too, while it is empty.
  if (!out.files && plan.files.length) for (const to of [...ready].sort((a, b) => b.length - a.length)) await disk.remove(place(to)).then(() => { out.made = out.made.filter((p) => p !== place(to)); if (out.folder === place(to)) out.folder = undefined; }, () => {});
  return out;
}

const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
export function outWords(r: OutResult, zip: string): string {
  const said: string[] = [], where = r.folder ? ` into “${leaf(r.folder)}”` : "", [only] = r.made;
  if (!r.files) said.push(r.made.length && !r.failed.length && !r.stopped && !r.broke ? `Took out ${r.folder ? `“${leaf(r.folder)}”` : "the folder"}. No files are in it.` : `Nothing was taken out of “${leaf(zip)}”.`);
  else if (r.files < r.total) said.push(`Took out ${r.files.toLocaleString("en-US")} of ${countFiles(r.total)}${where}.`);
  else said.push(r.total === 1 && only && !r.folder ? `Took out “${leaf(only)}”.` : `Took out ${countFiles(r.files)}${where}.`);
  if (r.stopped) said.push(r.files ? "Stopped before the rest." : "Stopped before the first file was done.");
  if (r.broke) said.push(r.broke);
  if (r.stay) said.push(`${countFiles(r.stay)} ${r.stay === 1 ? "stays" : "stay"} in the zip.`);
  return said.join(" ");
}
