// A check-in being written is kept until it is posted: close Check-ins, restart Mini or go to another project, and the words are
// back in their boxes. Kept in this app's own storage on this device, one draft for each workspace and project, never sent
// anywhere. A posted or emptied check-in leaves nothing behind.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { Context, Draft, Health } from "./core";
import { key } from "./service";

export type Words = Pick<Draft, "done" | "next" | "blockers">;
export interface KeptDraft extends Words { health: Health; at: number }
export interface DraftKv {
  get<T>(key: string, expectedWorkspace?: string): Promise<T | null | undefined>;
  set(key: string, value: unknown, expectedWorkspace?: string): Promise<unknown>;
  delete(key: string, expectedWorkspace?: string): Promise<unknown>;
}

/** How long typing rests before the draft is written. */
export const KEEP_AFTER_MS = 600;
export const draftKey = (c: Context) => key(c, "draft");
export const blank = (d: Words) => !d.done.trim() && !d.next.trim() && !d.blockers.trim();

/** A stored value as a draft, or null when it is not one or holds no words. */
export function readDraft(v: unknown): KeptDraft | null {
  if (!v || typeof v !== "object") return null;
  const d = v as Record<string, unknown>;
  if (typeof d.done !== "string" || typeof d.next !== "string" || typeof d.blockers !== "string") return null;
  const draft: KeptDraft = {
    done: d.done, next: d.next, blockers: d.blockers,
    health: d.health === "at_risk" || d.health === "off_track" ? d.health : "on_track",
    at: typeof d.at === "number" && Number.isFinite(d.at) ? d.at : 0,
  };
  return blank(draft) ? null : draft;
}

/** What a draft holds, to tell a change from a redraw. An empty form is no draft. */
const textOf = (d: Words, health: Health) => blank(d) ? null : JSON.stringify([d.done, d.next, d.blockers, health]);

/**
 * Keeps the check-in form. `restore` puts a kept draft back and says whether it did: words typed before the read came back win,
 * and are kept instead. `from` is when the draft put back in the form was written, until it is posted, emptied or let go.
 */
export function useKeptDraft(o: { ctx: Context; kv: DraftKv | undefined; form: Words; health: Health; restore: (draft: KeptDraft) => boolean }): { from: number | null } {
  const { ctx, kv, form, health } = o;
  const [from, setFrom] = useState<number | null>(null);
  const restore = useRef(o.restore);
  restore.current = o.restore;
  /** The project whose stored draft has been read, and what it holds. Nothing is written over one that has not been read. */
  const [read, setRead] = useState<Context | null>(null);
  const stored = useRef<string | null>(null);
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; write: () => void } | null>(null);
  const drop = () => { if (pending.current) clearTimeout(pending.current.timer); pending.current = null; };
  const flush = useCallback(() => { const p = pending.current; drop(); p?.write(); }, []);

  useEffect(() => {
    if (!kv) return;
    let live = true;
    setFrom(null);
    void kv.get<unknown>(draftKey(ctx), ctx.workspace).then((value) => {
      if (!live) return;
      const draft = readDraft(value);
      stored.current = draft && textOf(draft, draft.health);
      if (draft && restore.current(draft)) setFrom(draft.at);
      setRead(ctx);
    }, () => { /* unreadable: the form works as before, and nothing is written over what could not be read */ });
    // Another project, or the view going away: what was typed a moment ago is written first, under its own project.
    return () => { live = false; flush(); };
  }, [kv, ctx, flush]);

  const text = textOf(form, health);
  useEffect(() => { if (text === null) setFrom(null); }, [text]);
  useEffect(() => {
    if (!kv || read !== ctx) return;
    drop();
    if (text === stored.current) return;
    const write = () => {
      const before = stored.current;
      stored.current = text;
      const done = text === null ? kv.delete(draftKey(ctx), ctx.workspace) : kv.set(draftKey(ctx), { done: form.done, next: form.next, blockers: form.blockers, health, at: Date.now() } satisfies KeptDraft, ctx.workspace);
      // Not kept this time: the next change tries again.
      void done.catch(() => { if (stored.current === text) stored.current = before; });
    };
    // A posted or emptied check-in is cleared away at once, so it cannot come back.
    if (text === null) write();
    else pending.current = { write, timer: setTimeout(flush, KEEP_AFTER_MS) };
  }, [kv, ctx, read, text]);

  useEffect(() => {
    const hidden = () => { if (document.visibilityState === "hidden") flush(); };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", flush);
    return () => { document.removeEventListener("visibilitychange", hidden); window.removeEventListener("pagehide", flush); };
  }, [flush]);
  return { from };
}
