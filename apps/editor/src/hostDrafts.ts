// File drafts belong to the workspace, even when the Editor runs in an opaque-origin frame.
// Each write starts with the exact version this view opened or last persisted.
import type { DraftStore, Draft } from "./drafts";
import type { SessionKv } from "./session";
import { textHash } from "./undo";
import { notReached, whenBack } from "@mini/kit/src/whenBack";

interface HostKv extends SessionKv {
  list?(prefix?: string, expectedWorkspace?: string): Promise<string[]>;
  getPrefix?<T = unknown>(prefix?: string, limit?: number, expectedWorkspace?: string): Promise<Array<{ key: string; value: T }>>;
  compareExchange?(key: string, expected: unknown, next: unknown, workspace?: string): Promise<boolean | undefined>;
}

/** What a text with no file yet needs beside its words, to come back as the tab it was. */
export interface SnippetAbout { name: string; lang?: string; sourceUrl?: string; saveAs?: string }
export interface FileDraft extends Draft { external?: boolean; base?: string; about?: SnippetAbout; /** The file's lines end the Windows way. `text` holds only "\n", and a file deleted since can't be asked. */ crlf?: boolean }
export interface KeptSnippet extends SnippetAbout { path: string; text: string; at: number; crlf?: boolean }
// Coarse file timestamps can hide two edits in one second. Detect ordinary content
// changes without storing a second full copy of the disk text in every draft.
export function baseRevision(text: string): string {
  const normalized = text.replace(/\r\n?/g, "\n");
  let hash = 2166136261;
  for (let i = 0; i < normalized.length; i++) hash = Math.imul(hash ^ normalized.charCodeAt(i), 16777619);
  return `${normalized.length}/${(hash >>> 0).toString(16)}`;
}
const SNIPPET = "draft:", SNIPPET_PREFIX = "mini.editor.snippet.v1:", FILE_PREFIX = "mini.editor.fileDraft.v2:";
/** A file's draft goes by its path, and a text with no file yet by the id its tab has. */
export const fileDraftKey = (path: string) => path.startsWith(SNIPPET) ? `${SNIPPET_PREFIX}${path.slice(SNIPPET.length)}` : `${FILE_PREFIX}${path}`;
/**
 * Mini keeps at most 1 MB under one key. A longer text is written in parts first, and the draft then names them: it has no `text` of its
 * own, so an Editor from before this does not know it and leaves it alone.
 */
const PART = 150_000, WHOLE_BYTES = 900_000, PART_PREFIX = "mini.editor.draftPart.v1:";
type Parts = Omit<FileDraft, "text"> & { parts: { id: string; n: number } };
type Kept = FileDraft | Parts;
const inParts = (v: unknown): v is Parts => {
  const d = v as Partial<Parts> | null | undefined, p = d?.parts;
  return !!p && typeof p.id === "string" && Number.isInteger(p.n) && p.n > 0 && p.n < 1000 && Number.isFinite(d?.at) && Number.isFinite(d?.mtime);
};
const partKeys = (p: Parts["parts"]): string[] => Array.from({ length: p.n }, (_, i) => `${PART_PREFIX}${p.id}:${i}`);
const entry = (ws: string, path: string) => JSON.stringify([ws, path]);
const valid = (v: unknown): v is FileDraft => {
  if (!v || typeof v !== "object") return false;
  const d = v as Partial<FileDraft>;
  return typeof d.text === "string" && Number.isFinite(d.at) && Number.isFinite(d.mtime);
};

export class HostDraftStore {
  /** As Mini keeps it, and the text of it. */
  private base = new Map<string, { kept: Kept; text: string } | undefined>();
  private pending = new Map<string, Promise<void>>();
  /** What goes next once the write under way is over: the newest only, so that typing never runs ahead of a slow connection. */
  private newest = new Map<string, FileDraft | undefined>();
  private failed = new Set<string>();
  /** Drafts that did not reach Mini, by file: kept again once it answers. The newest text only. */
  private owed = new Map<string, () => void>();
  private stopAsking: (() => void) | undefined;
  constructor(private kv: HostKv | undefined, private legacy: DraftStore,
    private report: (ws: string, path: string, problem: string | null) => void,
    private heard?: (cb: () => void) => (() => void) | undefined) {}

  /** No more asking for Mini (the view is gone). */
  stop() { this.stopAsking?.(); this.stopAsking = undefined; this.owed.clear(); }

  private owe(id: string, again: () => void) {
    this.owed.set(id, again);
    this.stopAsking ??= whenBack(() => this.kv?.get("mini.editor.reach"), () => {
      this.stopAsking?.();
      this.stopAsking = undefined;
      const all = [...this.owed.values()];
      this.owed.clear();
      for (const keep of all) keep();
    }, this.heard);
  }

  /** What a value kept for a draft says, its text put together. Undefined for none; throws for one that can't be read. */
  private async whole(raw: unknown, ws: string): Promise<FileDraft | undefined> {
    if (raw == null) return undefined;
    if (valid(raw)) return raw;
    if (!inParts(raw)) throw new Error("Unrecognised draft format.");
    const { parts, ...rest } = raw, texts = await Promise.all(partKeys(parts).map((key) => this.kv?.get(key, ws)));
    if (!texts.every((t) => typeof t === "string")) throw new Error("Part of the draft is not there.");
    return { ...rest, text: texts.join("") };
  }
  /** `value` as it goes under its key. The parts of a long one are written before anything names them. */
  private async apart(kv: HostKv, path: string, value: FileDraft, ws: string): Promise<Kept> {
    if (value.text.length <= PART || new TextEncoder().encode(JSON.stringify(value.text)).length <= WHOLE_BYTES) return value;
    const { text, ...rest } = value, texts: string[] = [];
    for (let at = 0; at < text.length;) {
      let end = Math.min(text.length, at + PART);
      if (end < text.length && /[\ud800-\udbff]/.test(text[end - 1] ?? "")) end--; // never half of an emoji
      texts.push(text.slice(at, end));
      at = end;
    }
    const parts = { id: textHash(`${path}\n${text}`), n: texts.length }, keys = partKeys(parts);
    await Promise.all(texts.map((t, i) => kv.set(keys[i] as string, t, ws)));
    return { ...rest, parts };
  }
  private drop(kv: HostKv, kept: Kept | undefined, ws: string, but?: Kept) {
    if (inParts(kept) && !(inParts(but) && but.parts.id === kept.parts.id)) for (const key of partKeys(kept.parts)) void kv.delete(key, ws).catch(() => {});
  }

  async load(ws: string, path: string): Promise<FileDraft | null> {
    const id = entry(ws, path);
    await this.settled(ws, path);
    if (!this.kv) return this.legacy.load(ws, path);
    try {
      const raw = await this.kv.get(fileDraftKey(path), ws);
      const value = await this.whole(raw, ws);
      this.base.set(id, value && { kept: raw as Kept, text: value.text });
      this.failed.delete(id);
      this.report(ws, path, null);
      return value ?? this.legacy.load(ws, path);
    } catch {
      this.failed.add(id);
      this.report(ws, path, "Could not check for a previous draft. Save a copy before leaving the Editor.");
      return this.legacy.load(ws, path);
    }
  }

  // A duplicate is safe to delete only after a successful read. Do not change this view's
  // expected revision when another pane asks whether it is safe to delete a copy.
  async hasDraft(ws: string, path: string): Promise<boolean> {
    await this.settled(ws, path);
    if (this.failed.has(entry(ws, path)) || this.legacy.load(ws, path)) return true;
    try { return (await this.kv?.get(fileDraftKey(path), ws)) != null; }
    catch { return true; }
  }

  // A snippet saved under a new name has no prior revision in this view. A concurrent
  // draft under that name still wins the first compare-and-exchange.
  created(ws: string, path: string) { this.base.set(entry(ws, path), undefined); }

  async confirmed(ws: string, path: string, text: string): Promise<boolean> {
    await this.settled(ws, path);
    const id = entry(ws, path);
    if (this.failed.has(id) || this.base.get(id)?.text !== text) return false;
    // A second view might have published a different draft since our last acknowledgement.
    try {
      const current = await this.kv?.get(fileDraftKey(path), ws);
      return (await this.whole(current, ws))?.text === text;
    } catch { return false; }
  }

  save(ws: string, path: string, text: string, mtime: number, external = false, base?: string, about?: SnippetAbout, crlf = false) {
    this.enqueue(ws, path, { text, mtime, at: Date.now(), ...(base ? { base } : {}), ...(external ? { external: true } : {}), ...(about ? { about } : {}), ...(crlf ? { crlf: true } : {}) });
  }

  /** The files that have a draft: each holds edits that were neither saved nor given up. */
  async files(ws: string): Promise<string[]> { return (await this.kv?.list?.(FILE_PREFIX, ws) ?? []).map((key) => key.slice(FILE_PREFIX.length)); }

  /** The texts with no file yet that were open when the Editor went away, oldest first. What can't be read is left where it is. */
  async snippets(ws: string): Promise<KeptSnippet[]> {
    const kept = await this.kv?.getPrefix?.(SNIPPET_PREFIX, 100, ws) ?? [];
    const read = await Promise.all(kept.map(async ({ key, value: raw }) => ({ key, raw, value: await this.whole(raw, ws).catch(() => undefined) })));
    return read.flatMap(({ key, raw, value }): KeptSnippet[] => {
      if (typeof value?.about?.name !== "string") return [];
      const path = `${SNIPPET}${key.slice(SNIPPET_PREFIX.length)}`, { name, lang, sourceUrl, saveAs } = value.about, id = entry(ws, path);
      if (!this.base.has(id)) this.base.set(id, { kept: raw as Kept, text: value.text });
      const word = (v: unknown) => (typeof v === "string" ? v : undefined);
      return [{ path, text: value.text, at: value.at, name, lang: word(lang), sourceUrl: word(sourceUrl), saveAs: word(saveAs), ...(value.crlf === true ? { crlf: true } : {}) }];
    }).sort((a, b) => a.at - b.at);
  }

  clear(ws: string, path: string) { this.enqueue(ws, path, undefined); }

  async settled(ws: string, path: string): Promise<void> {
    const id = entry(ws, path);
    while (this.pending.has(id)) await this.pending.get(id);
  }

  private enqueue(ws: string, path: string, draft: FileDraft | undefined) {
    if (!this.kv && path.startsWith(SNIPPET)) return; // only Mini can give one back: it has no file to open again
    this.owed.delete(entry(ws, path));
    const id = entry(ws, path), key = fileDraftKey(path), kv = this.kv;
    let value = draft;
    if (this.pending.has(id)) {
      const queued = this.newest.has(id);
      this.newest.set(id, draft);
      if (queued) return;
    }
    const write = async () => {
      if (this.newest.has(id)) { value = this.newest.get(id); this.newest.delete(id); }
      if (!kv) {
        if (!value) this.legacy.clear(ws, path);
        else if (!this.legacy.save(ws, path, value.text, value.mtime)) throw new Error("Storage unavailable.");
        return;
      }
      // A failed initial read must never turn into an unconditional overwrite.
      if (!this.base.has(id)) throw new Error("Unknown draft revision.");
      const previous = this.base.get(id)?.kept, next = value && (value.text.length <= PART ? value : await this.apart(kv, path, value, ws));
      if (value || previous) {
        if (kv.compareExchange) {
          const swapped = await kv.compareExchange(key, previous, next, ws);
          // The answer to an earlier try may have been lost on the way: then what is there is this view's own.
          const now = swapped === true ? undefined : await kv.get(key, ws);
          // Another view let the draft go (it saved the file, or gave the text up): there is nothing of anybody's to write over.
          const free = swapped !== true && previous !== undefined && now == null;
          const own = swapped !== true && !free && !!value && (await this.whole(now, ws).catch(() => undefined))?.text === value.text;
          if (free ? next && await kv.compareExchange(key, undefined, next, ws) !== true : swapped !== true && !own) { this.drop(kv, next, ws, now as Kept); throw new Error("Could not confirm draft revision."); }
        } else if (next) await kv.set(key, next, ws);
        else await kv.delete(key, ws);
      }
      this.drop(kv, previous, ws, next);
      this.base.set(id, next && value && { kept: next, text: value.text });
      this.legacy.clear(ws, path);
    };
    const previous = this.pending.get(id);
    // With no preceding save, issue the host request immediately, including on pagehide.
    const next: Promise<void> = (previous ? previous.then(write) : write()).then(() => {
      this.failed.delete(id);
      this.owed.delete(id);
      this.report(ws, path, null);
    }, (error: unknown) => {
      this.failed.add(id);
      // Unless a newer text is on its way already.
      const lost = value;
      if (lost && notReached(error) && this.pending.get(id) === next) this.owe(id, () => { if (!this.pending.has(id)) this.enqueue(ws, path, { ...lost, at: Date.now() }); });
      this.report(ws, path, value
        ? "Could not save a recovery draft. Save the file or a copy before closing this view."
        : "Could not clear the recovery draft. Check both versions when reopening this file.");
    }).finally(() => { if (this.pending.get(id) === next) this.pending.delete(id); });
    this.pending.set(id, next);
  }
}
