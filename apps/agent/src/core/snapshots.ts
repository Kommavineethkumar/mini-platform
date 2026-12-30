import { computeUnifiedDiff } from "./diff";
// Lossless workspace snapshots: what a run's writes replaced, kept out of band so a checkpoint can put it back exactly.
// The chat (`conv:<id>`) keeps only metadata, hashes and a short inline preview; the full before and after texts live
// under `snap:<runId>:<n>:before|after` (up to 256 KB each). A text over that is hashed but never stored, and its
// snapshot is marked `truncated` so nothing ever writes a partial copy back over the real file.
import type { RunGuard } from "./guard";
import type { FileSnapshot, KvStore } from "./types";

/** Most UTF-8 bytes one stored snapshot side holds; anything larger is hashed only and marked `truncated`. */
export const SNAPSHOT_MAX_BYTES = 256 * 1024;
/** Texts up to this many characters are also kept inline on the snapshot (a preview the chat can show). */
export const SNAPSHOT_INLINE_CHARS = 4_000;
/** Most copies one run's checkpoint keeps (`boundSnapshots`). */
export const MAX_SNAPSHOT_FILES = 40;
/** The suffix older versions appended when they capped inline snapshot text (`…[N more characters]`). */
const LEGACY_TRUNCATION = /…\[\d[\d,]* more characters\]$/;

export const snapKey = (runId: string, n: number, side: "before" | "after") => `snap:${runId}:${n}:${side}`;

const encoder = new TextEncoder();
const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** UTF-8 size of a text. */
export const byteSize = (text: string): number => encoder.encode(text).byteLength;

/** FNV-1a (64-bit, as two 32-bit halves): a deterministic fallback where WebCrypto is unavailable. */
function fnv1a(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0xcbf29ce4;
  for (const b of encoder.encode(text)) {
    h1 = Math.imul(h1 ^ b, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ b, 0x01000193) >>> 0;
  }
  return `fnv1a:${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}

/** SHA-256 of a text (hex), or a deterministic FNV-1a hash (prefixed `fnv1a:`) when WebCrypto is missing. */
export async function contentHash(text: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    try {
      const digest = new Uint8Array(await subtle.digest("SHA-256", encoder.encode(text)));
      return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
    } catch {
      // fall through to the deterministic fallback
    }
  }
  return fnv1a(text);
}

/** The text of a read result: the string itself, or its `content` / `text` / `body`, also inside `note`, `item` or `file`. */
export function contentOf(output: unknown): string | undefined {
  if (typeof output === "string") return output;
  if (!isPlain(output)) return undefined;
  for (const k of ["content", "text", "body"]) if (typeof output[k] === "string") return output[k] as string;
  for (const k of ["note", "item", "file"]) {
    const inner = output[k];
    if (isPlain(inner)) for (const f of ["content", "text", "body"]) if (typeof inner[f] === "string") return inner[f] as string;
  }
  return undefined;
}

/**
 * A file's exact text from a read: the Editor's as it is, and Files' only where its preview holds the whole text (a table
 * comes back as rows, and a page or JSON file has its own text beside the one made to be read).
 */
export function fileTextOf(output: unknown): string | undefined {
  const preview = isPlain(output) && isPlain(output.preview) ? output.preview : undefined;
  if (!preview) return contentOf(output);
  if (typeof preview.source === "string") return preview.source;
  return ["markdown", "code", "text"].includes(String(preview.kind)) && typeof preview.content === "string" ? preview.content : undefined;
}

/** The title of a read result (a note's), if it has one. */
export function titleOf(output: unknown): string | undefined {
  const o = isPlain(output) ? (isPlain(output.note) ? output.note : output) : undefined;
  return o && typeof o.title === "string" && o.title.trim() ? o.title.trim().slice(0, 120) : undefined;
}

/**
 * A snapshot that must never be written back: marked `truncated`, or a legacy inline copy that carries the old
 * truncation suffix and has no full copy out of band.
 */
export function isUnsafeSnapshot(f: FileSnapshot): boolean {
  if (f.truncated) return true;
  return !f.contentRef && typeof f.beforeContent === "string" && LEGACY_TRUNCATION.test(f.beforeContent);
}

/** Storage keys a snapshot holds out of band. */
export function snapshotRefs(f: Pick<FileSnapshot, "contentRef" | "afterRef" | "mineRef">): string[] {
  return [f.contentRef, f.afterRef, f.mineRef].filter((r): r is string => typeof r === "string" && r.startsWith("snap:"));
}

/** Read one out-of-band snapshot; let callers distinguish a failed read from an absent copy. */
export async function loadSnapshotText(store: KvStore, ref: string | undefined, onUnreadable?: () => void): Promise<string | undefined> {
  if (!ref || !ref.startsWith("snap:")) return undefined;
  const v = await store.get<unknown>(ref).catch(() => { onUnreadable?.(); return undefined; });
  return typeof v === "string" ? v : undefined;
}

/** The full before-text of a snapshot: its out-of-band copy, else a safe (non-truncated) inline copy. */
export async function snapshotBefore(store: KvStore, f: FileSnapshot, onUnreadable?: () => void): Promise<string | undefined> {
  const full = await loadSnapshotText(store, f.contentRef, onUnreadable);
  if (full !== undefined) return full;
  if (isUnsafeSnapshot(f)) return undefined;
  return f.beforeContent;
}

/** Delete out-of-band snapshot or output keys, best effort. */
export async function deleteRefs(store: KvStore, refs: Iterable<string>): Promise<void> {
  for (const ref of new Set(refs)) {
    try {
      if (store.delete) await store.delete(ref);
      else await store.set(ref, undefined);
    } catch {
      // a ref left behind costs space, never correctness
    }
  }
}

const sameFile = (f: Pick<FileSnapshot, "app" | "id" | "path">) => `${f.app}\u0000${f.id ?? ""}\u0000${f.path ?? ""}`;
/** How a file is named wherever a run's changes are listed: its path, or `notes/<id>` for something kept by id. */
export const snapshotName = (f: Pick<FileSnapshot, "id" | "path" | "title">) => f.path ?? (f.id ? `notes/${f.id}` : f.title ?? "file");

/**
 * What a checkpoint keeps of a run that changed a lot: at most `max` snapshots, and never one that would put a file back
 * to somewhere in the middle. A file goes back from its first snapshot and is checked against its last, so the ones in
 * between go first, the oldest first; only then whole files go, the ones changed longest ago first, and those are named in
 * `lost` so a person is told they stay as they are. A file already in `lost` is never taken up again half way.
 */
export function boundSnapshots(list: readonly FileSnapshot[], max: number, lost: readonly string[] = []): { files: FileSnapshot[]; dropped: FileSnapshot[]; lost: string[] } {
  const gone = new Set(lost);
  const out = new Set<FileSnapshot>(list.filter((f) => gone.has(snapshotName(f))));
  const groups = new Map<string, FileSnapshot[]>();
  for (const f of list) {
    if (out.has(f)) continue;
    const g = groups.get(sameFile(f));
    if (g) g.push(f);
    else groups.set(sameFile(f), [f]);
  }
  let over = list.length - out.size - max;
  if (over > 0) {
    const ends = new Set([...groups.values()].flatMap((g) => [g[0], g[g.length - 1]]));
    for (const f of list) {
      if (over <= 0) break;
      if (out.has(f) || ends.has(f)) continue;
      out.add(f);
      over--;
    }
    // Oldest first: the order of each file's last change in the list.
    const lastAt = (g: readonly FileSnapshot[]) => list.lastIndexOf(g[g.length - 1] as FileSnapshot);
    const byLast = [...groups.values()].sort((a, b) => lastAt(a) - lastAt(b));
    for (const g of byLast) {
      if (over <= 0) break;
      for (const f of g) if (!out.has(f)) { out.add(f); over--; }
      for (const f of g.slice(0, 1)) gone.add(snapshotName(f));
    }
  }
  return { files: list.filter((f) => !out.has(f)), dropped: list.filter((f) => out.has(f)), lost: [...gone] };
}

export interface SnapshotInput {
  action: string;
  app: string;
  id?: string;
  path?: string;
  title?: string;
  existed: boolean;
  /** What was there before (undefined: unknown). */
  before?: string;
  /** What the write leaves behind (undefined: unknown). */
  after?: string;
  deleteAction?: string;
  at: number;
}

/**
 * Records a run's snapshots under one run id, numbering them so their keys never collide. Sub-agents record through
 * their parent's recorder (see `SNAPSHOT_SINKS`), so every snapshot of a task lands in the parent's checkpoint.
 */
export class SnapshotRecorder {
  private n = 0;
  readonly list: FileSnapshot[] = [];
  constructor(private store: KvStore, readonly runId: string, private onChange?: () => void) {}

  resume(files: readonly FileSnapshot[]): void {
    this.list.push(...files);
    const prefix = `snap:${this.runId}:`;
    for (const ref of this.refs()) {
      if (!ref.startsWith(prefix)) continue;
      const number = Number(ref.slice(prefix.length).split(":", 1)[0]);
      if (Number.isSafeInteger(number)) this.n = Math.max(this.n, number);
    }
  }

  /** These were put back by the run itself, so there is nothing left of them to go back from. */
  async forget(gone: readonly FileSnapshot[]): Promise<void> {
    const left = this.list.filter((f) => !gone.includes(f));
    if (left.length === this.list.length) return;
    this.list.splice(0, this.list.length, ...left);
    this.onChange?.();
    await deleteRefs(this.store, gone.flatMap(snapshotRefs));
  }

  /** Every out-of-band key this recorder wrote. */
  refs(): string[] {
    return this.list.flatMap(snapshotRefs);
  }

  async record(input: SnapshotInput): Promise<FileSnapshot> {
    const n = ++this.n;
    const snap: FileSnapshot = {
      action: input.action,
      app: input.app,
      ...(input.id ? { id: input.id } : {}),
      ...(input.path ? { path: input.path } : {}),
      ...(input.title ? { title: input.title } : {}),
      existed: input.existed,
      ...(input.deleteAction ? { deleteAction: input.deleteAction } : {}),
      at: input.at,
    };
    if (input.before !== undefined) {
      snap.sha256 = await contentHash(input.before);
      snap.size = byteSize(input.before);
      if (snap.size > SNAPSHOT_MAX_BYTES) snap.truncated = true;
      else {
        const ref = snapKey(this.runId, n, "before");
        try {
          await this.store.set(ref, input.before);
          snap.contentRef = ref;
        } catch {
          // without a full copy the inline one is all there is; a big file is then never restored from it
          if (input.before.length > SNAPSHOT_INLINE_CHARS) snap.truncated = true;
        }
        if (input.before.length <= SNAPSHOT_INLINE_CHARS) snap.beforeContent = input.before;
      }
    }
    if (input.after !== undefined) {
      snap.afterSha256 = await contentHash(input.after);
      if (byteSize(input.after) <= SNAPSHOT_MAX_BYTES) {
        const ref = snapKey(this.runId, n, "after");
        try {
          await this.store.set(ref, input.after);
          snap.afterRef = ref;
        } catch {
          // the hash still detects later edits
        }
        if (input.after.length <= SNAPSHOT_INLINE_CHARS) snap.afterContent = input.after;
      }
    }
    this.list.push(snap);
    this.onChange?.();
    return snap;
  }
}

/** Where the snapshots of a sub-agent's writes go: the recorder of the run that started it, keyed by its guard. */
export const SNAPSHOT_SINKS = new WeakMap<RunGuard, SnapshotRecorder>();

/** Collapse a run's writes using its first and last snapshots, retaining unavailable paths. */
export async function netSnapshotDiffs(store: KvStore, files: readonly FileSnapshot[], onIncompleteRead?: () => void): Promise<import("./types").StepDiff[]> {
  const groups = new Map<string, FileSnapshot[]>();
  for (const f of [...files].sort((a, b) => a.at - b.at)) {
    const path = f.path ?? (f.id ? `${f.app}/${f.id}` : f.title ?? f.action);
    const group = groups.get(path) ?? [];
    group.push(f); groups.set(path, group);
  }
  const result: import("./types").StepDiff[] = [];
  for (const [path, group] of groups) {
    const first = group[0];
    const last = group[group.length - 1];
    let unreadable = false;
    const missed = () => { unreadable = true; };
    const beforeText = first.existed ? await snapshotBefore(store, first, missed) : "";
    const afterText = await loadSnapshotText(store, last.afterRef, missed) ?? last.afterContent;
    const complete = beforeText !== undefined && afterText !== undefined;
    if (!complete && unreadable) onIncompleteRead?.();
    if (complete && beforeText === afterText) continue;
    result.push(complete ? {...computeUnifiedDiff(path, beforeText, afterText), isNew: !first.existed} : {path, unified: "", additions: 0, deletions: 0, complete: false, isNew: !first.existed});
  }
  return result;
}
