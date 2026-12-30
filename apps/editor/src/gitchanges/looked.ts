// Review one file after another (Labs, `labsGitChanges`): which files the person ticked as looked at. A tick is about one
// change, not about a file: it carries a hash of the change as it was shown, so another edit takes it off by itself. Kept per
// workspace in the host's key-value store, only paths and hashes, and forgotten once the file is as in the last commit.
import { textHash } from "../undo";
import type { FilePatch, PathPatch } from "./patch";

export interface Tick { path: string; mark: string; at: number }
export interface LookedKv {
  get(key: string, expectedWorkspace?: string): Promise<unknown>;
  set(key: string, value: unknown, expectedWorkspace?: string): Promise<void>;
  compareExchange?(key: string, expected: unknown, replacement: unknown, expectedWorkspace?: string): Promise<boolean | undefined>;
}
/** More ticks than this are not kept (the oldest go). */
export const MAX_TICKS = 300;
const TRIES = 5;
export const lookedKey = (workspace: string): string => `editor.looked.v1:${encodeURIComponent(workspace)}`;

/** Git's own hash of the file as it is now, from the patch's "index a..b" line: for a change whose lines are not all there. */
const blob = (f: FilePatch): string | undefined => /^index [0-9a-f]+\.\.([0-9a-f]*[1-9a-f][0-9a-f]*)/m.exec(f.text.split("\n@@ ", 1)[0] ?? "")?.[1];
const whole = (f: FilePatch): boolean => !f.binary && !f.cut;
/** Whether the change can only be told from the file's size and time. */
export const needsStamp = (p: PathPatch): boolean => (!p.now && !p.gone) || [p.now, p.gone].some((f) => f && !whole(f) && !blob(f));

/** The change as one short text: the same lines give the same mark, whether git was told of the file yet or not. */
export function markOf(p: PathPatch, stamp = ""): string {
  const one = (f?: FilePatch) => f && [f.added, f.deleted, f.mode, f.renamed ? f.old : "", whole(f) ? f.hunks.map((h) => [h.a, h.an, h.b, h.bn, h.lines.map((l) => [l.kind, l.text, !!l.bare])]) : blob(f) ?? stamp];
  return textHash(JSON.stringify(p.now || p.gone ? [one(p.now) ?? 0, one(p.gone) ?? 0] : [stamp]));
}

/** A stored list read back: what is not a tick is dropped, one per path, the newest first. */
export function readTicks(raw: unknown): Tick[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>(), text = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
  return raw.filter((t): t is Tick => !!t && typeof t === "object" && text((t as Tick).path, 4096) && text((t as Tick).mark, 200) && Number.isFinite((t as Tick).at))
    .sort((a, b) => b.at - a.at).filter((t) => !seen.has(t.path) && !!seen.add(t.path)).slice(0, MAX_TICKS).map(({ path, mark, at }) => ({ path, mark, at }));
}
export const ticked = (list: readonly Tick[], path: string, mark: string, at: number): Tick[] => readTicks([{ path, mark, at }, ...list.filter((t) => t.path !== path)]);

/** "looked": ticked, and the change is still the same. "moved": ticked, and changed since. */
export type Looked = "looked" | "moved";
export function lookedOf(ticks: readonly Tick[], marks: ReadonlyMap<string, string>): Map<string, Looked> {
  const out = new Map<string, Looked>();
  for (const t of ticks) { const now = marks.get(t.path); if (now !== undefined) out.set(t.path, now === t.mark ? "looked" : "moved"); }
  return out;
}

/** A list in `kv`, one write at a time. A refused or failed write is never in the way: what is in it then lasts while the Editor is open. */
export class ListStore<T> {
  private chain: Promise<unknown> = Promise.resolve();
  constructor(private kv: LookedKv | null | undefined, private keyOf: (workspace: string) => string, private read: (raw: unknown) => T[], private what: string) {}

  async load(workspace: string): Promise<T[]> {
    await this.chain;
    try { return this.read(await this.kv?.get(this.keyOf(workspace), workspace)); } catch { return []; }
  }
  /** With a compare and swap, so that two Editor panes both keep theirs. */
  change(workspace: string, how: (list: T[]) => T[]): Promise<void> {
    const kv = this.kv, key = this.keyOf(workspace);
    if (!kv) return Promise.resolve();
    const next = this.chain.then(async () => {
      for (let i = 0; i < TRIES; i++) {
        const cur = await kv.get(key, workspace), to = how(this.read(cur));
        const swapped = kv.compareExchange ? await kv.compareExchange(key, cur ?? undefined, to, workspace) : undefined;
        if (swapped === undefined) await kv.set(key, to, workspace);
        if (swapped !== false) return;
      }
    }).catch((e) => console.warn(`[editor] could not keep ${this.what}`, e));
    this.chain = next;
    return next;
  }
}
/** The ticks. */
export class LookedStore extends ListStore<Tick> { constructor(kv: LookedKv | null | undefined) { super(kv, lookedKey, readTicks, "which changes were looked at"); } }
