// Unsaved edits outlive the view. Files keeps them in its own storage, never in the file, at each pause in the typing, and brings
// them back when the file is opened again: after a reload, a crash, or when Mini let a hidden view go to save memory (it closes all
// of them for an update or on quit, telling each first: `lifecycle discarding`, about 300 ms to save, CONTRACT § 5, "Frame
// lifecycle"). While Mini can't be reached they are kept once it answers again. The kept copy goes once the edit is saved or
// discarded. `base` and `revision` are the text the edit began with, so a file that changed meanwhile still asks.
import { mini } from "@mini/sdk";
import { useEffect, useRef } from "preact/hooks";
import { notReached, whenBack } from "@mini/kit";
import { contentHash } from "./core";

export const DRAFT_PREFIX = "files:draft:";
/** The host's limit on one stored value (crates/mini-caps/src/kv.rs). */
const MAX_VALUE_BYTES = 1024 * 1024;
/** How long the typing rests before the edit is kept. */
export const KEEP_AFTER_MS = 800;
export interface KeptDraft { path: string; text: string; base?: string; revision?: string }
export type Held = KeptDraft & { workspace?: string };

/** A path can be longer than a storage key, so the key is its hash and the value names the path. */
export const draftKey = (path: string) => DRAFT_PREFIX + contentHash(path);

export function readDraft(value: unknown, path: string): KeptDraft | null {
  const d = value as Partial<KeptDraft> | null | undefined;
  if (!d || typeof d !== "object" || d.path !== path || typeof d.text !== "string") return null;
  return { path, text: d.text, ...(typeof d.base === "string" ? { base: d.base } : {}), ...(typeof d.revision === "string" ? { revision: d.revision } : {}) };
}

/** What is stored: a long file gives up the text it began with before it gives up the edit. */
export function draftValue({ path, text, base, revision }: KeptDraft): KeptDraft {
  const all = { path, text, base, revision };
  return new TextEncoder().encode(JSON.stringify(all)).byteLength <= MAX_VALUE_BYTES ? all : { path, text, revision };
}

const kvApi = () => { try { return mini.kv; } catch { return undefined; } };

/** `text`: the edit as it is now, or anything that changes with it. */
export function useDraftKeep(dirty: boolean, text: string, now: () => Held | null) {
  const latest = useRef(now);
  latest.current = now;
  /** The kept copy that belongs to the edit in this view. */
  const held = useRef<Held>();
  /** One write at a time, so a copy that is spent is never written after it was forgotten. */
  const line = useRef<Promise<unknown>>(Promise.resolve()), stop = useRef<(() => void) | undefined>(undefined);
  const next = (work: () => unknown) => (line.current = line.current.then(work).catch(() => undefined));
  const forget = (spent: Held) => { void next(() => kvApi()?.delete?.(draftKey(spent.path), spent.workspace)); };
  const settle = () => { stop.current?.(); stop.current = undefined; if (held.current) forget(held.current); held.current = undefined; };
  const keep = (draft: Held | null) => {
    if (!draft) return;
    const before = held.current;
    held.current = draft;
    // The file was renamed while it was being edited: the copy under the old name is spent.
    if (before && before.path !== draft.path) forget(before);
    void next(async () => {
      if (held.current !== draft) return; // a newer text follows, or the edit is over
      try { await kvApi()?.set(draftKey(draft.path), draftValue(draft), draft.workspace); } catch (e) {
        if (notReached(e) && held.current === draft) stop.current ??= whenBack(() => kvApi()?.get("files:reach"), () => { stop.current?.(); stop.current = undefined; keep(latest.current()); }, (cb) => mini.onResync?.(cb));
      }
    });
  };
  useEffect(() => {
    if (!kvApi()) return;
    const off = mini.on("lifecycle", ({ state }) => { if (state === "discarding") keep(latest.current()); });
    return () => { off(); stop.current?.(); };
  }, []);
  useEffect(() => {
    if (!dirty || !kvApi()) return;
    const timer = setTimeout(() => keep(latest.current()), KEEP_AFTER_MS);
    return () => clearTimeout(timer);
  }, [dirty, text]);
  useEffect(() => { if (!dirty) settle(); }, [dirty]);
  return {
    async find(path: string): Promise<Held | null> {
      const workspace = mini.context?.workspace;
      try {
        const kept = readDraft(await kvApi()?.get(draftKey(path), workspace), path);
        return kept && { ...kept, workspace };
      } catch { return null; }
    },
    hold(draft: Held) { held.current = draft; },
    settle,
  };
}
