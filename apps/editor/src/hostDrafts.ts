// File drafts belong to the workspace, even when the Editor runs in an opaque-origin frame.
// Each write starts with the exact version this view opened or last persisted.
import type { DraftStore, Draft } from "./drafts";
import type { SessionKv } from "./session";
import { notReached, whenBack } from "@mini/kit/src/whenBack";

interface HostKv extends SessionKv {
  list?(prefix?: string, expectedWorkspace?: string): Promise<string[]>;
  getPrefix?<T = unknown>(prefix?: string, limit?: number, expectedWorkspace?: string): Promise<Array<{ key: string; value: T }>>;
  compareExchange?(key: string, expected: unknown, next: unknown, workspace?: string): Promise<boolean | undefined>;
}

/** What a text with no file yet needs beside its words, to come back as the tab it was. */
export interface SnippetAbout { name: string; lang?: string; sourceUrl?: string; saveAs?: string }
export interface FileDraft extends Draft { external?: boolean; base?: string; about?: SnippetAbout }
export interface KeptSnippet extends SnippetAbout { path: string; text: string; at: number }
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
const entry = (ws: string, path: string) => JSON.stringify([ws, path]);
const valid = (v: unknown): v is FileDraft => {
  if (!v || typeof v !== "object") return false;
  const d = v as Partial<FileDraft>;
  return typeof d.text === "string" && Number.isFinite(d.at) && Number.isFinite(d.mtime);
};

export class HostDraftStore {
  private base = new Map<string, FileDraft | undefined>();
  private pending = new Map<string, Promise<void>>();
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

  async load(ws: string, path: string): Promise<FileDraft | null> {
    const id = entry(ws, path);
    await this.settled(ws, path);
    if (!this.kv) return this.legacy.load(ws, path);
    try {
      const raw = await this.kv.get(fileDraftKey(path), ws);
      const value = valid(raw) ? raw : undefined;
      if (raw != null && !value) throw new Error("Unrecognised draft format.");
      this.base.set(id, value);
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
      return valid(current) && current.text === text;
    } catch { return false; }
  }

  save(ws: string, path: string, text: string, mtime: number, external = false, base?: string, about?: SnippetAbout) {
    this.enqueue(ws, path, { text, mtime, at: Date.now(), ...(base ? { base } : {}), ...(external ? { external: true } : {}), ...(about ? { about } : {}) });
  }

  /** The files that have a draft: each holds edits that were neither saved nor given up. */
  async files(ws: string): Promise<string[]> { return (await this.kv?.list?.(FILE_PREFIX, ws) ?? []).map((key) => key.slice(FILE_PREFIX.length)); }

  /** The texts with no file yet that were open when the Editor went away, oldest first. What can't be read is left where it is. */
  async snippets(ws: string): Promise<KeptSnippet[]> {
    const kept = await this.kv?.getPrefix?.(SNIPPET_PREFIX, 100, ws) ?? [];
    return kept.flatMap(({ key, value }): KeptSnippet[] => {
      if (!valid(value) || typeof value.about?.name !== "string") return [];
      const path = `${SNIPPET}${key.slice(SNIPPET_PREFIX.length)}`, { name, lang, sourceUrl, saveAs } = value.about, id = entry(ws, path);
      if (!this.base.has(id)) this.base.set(id, value);
      const word = (v: unknown) => (typeof v === "string" ? v : undefined);
      return [{ path, text: value.text, at: value.at, name, lang: word(lang), sourceUrl: word(sourceUrl), saveAs: word(saveAs) }];
    }).sort((a, b) => a.at - b.at);
  }

  clear(ws: string, path: string) { this.enqueue(ws, path, undefined); }

  async settled(ws: string, path: string): Promise<void> {
    const id = entry(ws, path);
    while (this.pending.has(id)) await this.pending.get(id);
  }

  private enqueue(ws: string, path: string, value: FileDraft | undefined) {
    if (!this.kv && path.startsWith(SNIPPET)) return; // only Mini can give one back: it has no file to open again
    this.owed.delete(entry(ws, path));
    const id = entry(ws, path), key = fileDraftKey(path), kv = this.kv;
    const write = async () => {
      if (!kv) {
        if (!value) this.legacy.clear(ws, path);
        else if (!this.legacy.save(ws, path, value.text, value.mtime)) throw new Error("Storage unavailable.");
        return;
      }
      // A failed initial read must never turn into an unconditional overwrite.
      if (!this.base.has(id)) throw new Error("Unknown draft revision.");
      const previous = this.base.get(id);
      if (value || previous) {
        if (kv.compareExchange) {
          const swapped = await kv.compareExchange(key, previous, value, ws);
          // The answer to an earlier try may have been lost on the way: then what is there is this view's own.
          const now = swapped === true ? undefined : await kv.get(key, ws);
          // Another view let the draft go (it saved the file, or gave the text up): there is nothing of anybody's to write over.
          const free = swapped !== true && previous !== undefined && now == null;
          if (free ? value && await kv.compareExchange(key, undefined, value, ws) !== true : swapped !== true && !(value && valid(now) && now.text === value.text)) throw new Error("Could not confirm draft revision.");
        } else if (value) await kv.set(key, value, ws);
        else await kv.delete(key, ws);
      }
      this.base.set(id, value);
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
      if (value && notReached(error) && this.pending.get(id) === next) this.owe(id, () => { if (!this.pending.has(id)) this.enqueue(ws, path, { ...value, at: Date.now() }); });
      this.report(ws, path, value
        ? "Could not save a recovery draft. Save the file or a copy before closing this view."
        : "Could not clear the recovery draft. Check both versions when reopening this file.");
    }).finally(() => { if (this.pending.get(id) === next) this.pending.delete(id); });
    this.pending.set(id, next);
  }
}
