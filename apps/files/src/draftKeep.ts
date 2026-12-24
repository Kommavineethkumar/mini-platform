// Unsaved edits outlive a hidden view. Mini lets hidden views go to save memory (and closes all of them for an update or on
// quit), telling each first: `lifecycle discarding`, about 300 ms to save (CONTRACT § 5, "Frame lifecycle"). Files then keeps the
// edit in its own storage, never in the file, and brings it back when the file is opened again. The kept copy goes once the edit
// is saved or discarded. `base` and `revision` are the text the edit began with, so a file that changed meanwhile still asks.
import { mini } from "@mini/sdk";
import { useEffect, useRef } from "preact/hooks";
import { contentHash } from "./core";

export const DRAFT_PREFIX = "files:draft:";
/** The host's limit on one stored value (crates/mini-caps/src/kv.rs). */
const MAX_VALUE_BYTES = 1024 * 1024;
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
const forget = (held: Held) => { void Promise.resolve(kvApi()?.delete?.(draftKey(held.path), held.workspace)).catch(() => undefined); };

export function useDraftKeep(dirty: boolean, now: () => Held | null) {
  const latest = useRef(now);
  latest.current = now;
  /** The kept copy that belongs to the edit in this view. */
  const held = useRef<Held>();
  const settle = () => { if (held.current) forget(held.current); held.current = undefined; };
  useEffect(() => {
    if (!kvApi()) return;
    return mini.on("lifecycle", ({ state }) => {
      const draft = state === "discarding" ? latest.current() : null;
      if (!draft) return;
      const before = held.current;
      held.current = draft;
      void Promise.resolve(kvApi()?.set(draftKey(draft.path), draftValue(draft), draft.workspace)).then(() => {
        // The file was renamed while it was being edited: the copy under the old name is spent.
        if (before && before.path !== draft.path) forget(before);
      }).catch(() => undefined);
    });
  }, []);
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
