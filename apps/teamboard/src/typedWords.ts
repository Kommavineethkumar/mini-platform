// What somebody typed in an open task and has not saved: its title, its notes and a comment. It is kept a moment after each pause, so
// closing Mini, a crash or another workspace loses none of it: the board says there are unsaved words, and the task has them back in
// their boxes. Kept in this app's own storage on this device, one value for each task and signed-in person, and sent nowhere. Saving,
// posting or discarding leaves nothing behind.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { bare, type Ctx } from "./core";
import type { Mark } from "./mentionPick";

/** `was`: what the box held before the typing, which a save is compared with. */
export interface Edited { was: string; now: string }
export interface Typed { title?: Edited; notes?: Edited; comment?: { text: string; marks: readonly Mark[]; parent: string | null } }
export interface KeptTyped extends Typed { at: number }
export interface TypedKv {
  get(key: string, workspace?: string): Promise<unknown>; set(key: string, value: unknown, workspace?: string): Promise<unknown>;
  delete(key: string, workspace?: string): Promise<unknown>; list(prefix: string, workspace?: string): Promise<string[]>;
}
export interface TypedStore { read(id: string): Promise<KeptTyped | null>; ids(): Promise<string[]>; /** False when it could not be written. */ write(id: string, words: Typed | null, at: number): Promise<unknown> }

/** How long typing rests before it is kept. */
export const KEEP_AFTER_MS = 600;
/** When the storage refused them, how long until they are written again. */
export const KEEP_AGAIN_MS = 5000;
/** Nobody comes back to words this old. */
const MAX_AGE = 60 * 86_400_000;

const edited = (v: unknown): Edited | undefined => {
  const e = v as Partial<Edited> | null | undefined;
  return e && typeof e.was === "string" && typeof e.now === "string" ? { was: e.was, now: e.now } : undefined;
};
export function readTyped(v: unknown): KeptTyped | null {
  if (!v || typeof v !== "object") return null;
  const d = v as Record<string, unknown>, c = d.comment as { text?: unknown; marks?: unknown; parent?: unknown } | undefined;
  const title = edited(d.title), notes = edited(d.notes);
  const comment = typeof c?.text === "string" && c.text.trim() ? { text: c.text, marks: Array.isArray(c.marks) ? c.marks as Mark[] : [], parent: typeof c.parent === "string" ? c.parent : null } : undefined;
  if (!title && !notes && !comment) return null;
  return { at: typeof d.at === "number" && Number.isFinite(d.at) ? d.at : 0, ...(title ? { title } : {}), ...(notes ? { notes } : {}), ...(comment ? { comment } : {}) };
}

export function typedStore(kv: TypedKv, ctx: Ctx): TypedStore {
  const prefix = `teamboard.typed.${bare(ctx.account) || "me"}.${bare(ctx.project) || "workspace"}.`, ws = ctx.workspace;
  let line: Promise<unknown> = Promise.resolve();
  return {
    read: async (id) => { await line; return readTyped(await kv.get(prefix + id, ws)); },
    ids: async () => { await line; return (await kv.list(prefix, ws)).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length)); },
    // One write after another: words that were saved can't come back after they were cleared away.
    write: (id, words, at) => { line = line.then(() => (words ? kv.set(prefix + id, { ...words, at }, ws) : kv.delete(prefix + id, ws))).then(() => true, () => false); return line; },
  };
}

/**
 * Keeps the words of one open task. `words`: what is typed and not saved now, null for nothing, undefined while it may not be changed
 * (what was kept stays as it is). `restore` puts kept words back and says whether it did: words typed before they were read win.
 * `done` is for a task that was closed by the person's own choice: saved, or let go.
 */
export function useTypedWords(store: TypedStore | undefined, id: string, words: Typed | null | undefined, restore: (kept: KeptTyped) => boolean): { from: number | null; done: () => void } {
  const [from, setFrom] = useState<number | null>(null), [read, setRead] = useState(false);
  const put = useRef(restore); put.current = restore;
  const stored = useRef("null"), closed = useRef(false), here = useRef(false);
  const waiting = useRef<{ timer: ReturnType<typeof setTimeout>; write: () => void } | null>(null);
  const flush = useCallback(() => { const w = waiting.current; waiting.current = null; if (w) { clearTimeout(w.timer); w.write(); } }, []);
  useEffect(() => {
    if (!store) return;
    let live = true;
    here.current = true;
    void store.read(id).then((kept) => {
      if (!live) return;
      if (kept) { const { at, ...rest } = kept; stored.current = JSON.stringify(rest); if (put.current(kept)) setFrom(at); }
      setRead(true);
    }, () => {}); // could not be read: nothing is written over it
    return () => { live = false; here.current = false; flush(); };
  }, [store, id, flush]);
  const text = words === undefined ? undefined : JSON.stringify(words);
  useEffect(() => { if (text === "null") setFrom(null); }, [text]);
  useEffect(() => {
    if (!store || !read || text === undefined || closed.current) return;
    if (waiting.current) { clearTimeout(waiting.current.timer); waiting.current = null; }
    if (text === stored.current) return;
    const write = () => {
      const before = stored.current;
      stored.current = text;
      void store.write(id, words ?? null, Date.now()).then((kept) => {
        if (kept !== false || !here.current || closed.current || waiting.current || stored.current !== text) return;
        // Not kept this time: once more in a while, or when Board is hidden.
        stored.current = before;
        waiting.current = { write, timer: setTimeout(flush, KEEP_AGAIN_MS) };
      });
    };
    if (text === "null") write(); else waiting.current = { write, timer: setTimeout(flush, KEEP_AFTER_MS) };
  }, [store, id, read, text, flush]);
  useEffect(() => {
    const hidden = () => { if (document.visibilityState === "hidden") flush(); };
    document.addEventListener("visibilitychange", hidden); window.addEventListener("pagehide", flush);
    return () => { document.removeEventListener("visibilitychange", hidden); window.removeEventListener("pagehide", flush); };
  }, [flush]);
  const done = () => {
    if (closed.current) return;
    closed.current = true;
    if (waiting.current) { clearTimeout(waiting.current.timer); waiting.current = null; }
    if (store && stored.current !== "null") { stored.current = "null"; void store.write(id, null, 0); }
  };
  return { from, done };
}

/** The words of a task that was only on this device go with it to the id it has once it is sent: `sentAs`. Answers which ones did. */
export async function wordsFollow(store: TypedStore, sentAs: (id: string) => string | undefined): Promise<Map<string, string>> {
  const went = new Map<string, string>();
  for (const id of await store.ids()) {
    const to = sentAs(id);
    if (!to) continue;
    const [kept, there] = await Promise.all([store.read(id), store.read(to)]);
    // Not kept under its new name: they stay where they are until the next look.
    if (kept && !there) { const { at, ...words } = kept; if (await store.write(to, words, at) === false) continue; }
    await store.write(id, null, 0);
    went.set(id, to);
  }
  return went;
}

/** The tasks here with words that were kept when Board was last closed, the newest first. Read once for each board. */
export function useLeftWords(store: TypedStore | undefined, on: boolean): { ids: string[]; drop: (id: string) => void; follow: (sentAs: (id: string) => string | undefined) => void } {
  const [ids, setIds] = useState<string[]>([]), names = useRef<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    setIds([]);
    if (!store || !on) return;
    let live = true;
    void (async () => {
      const kept: { id: string; at: number }[] = [];
      for (const id of await store.ids()) {
        const k = await store.read(id);
        if (k && Date.now() - k.at < MAX_AGE) kept.push({ id, at: k.at }); else if (k) void store.write(id, null, 0);
      }
      if (live) setIds(kept.sort((a, b) => b.at - a.at).map((k) => names.current.get(k.id) ?? k.id));
    })().catch(() => {});
    return () => { live = false; };
  }, [store, on]);
  return {
    ids, drop: useCallback((id) => setIds((was) => (was.includes(id) ? was.filter((x) => x !== id) : was)), []),
    follow: (sentAs) => {
      if (store) void wordsFollow(store, sentAs).then((went) => { if (went.size) { names.current = new Map([...names.current, ...went]); setIds((was) => was.map((id) => went.get(id) ?? id)); } }).catch(() => {});
    },
  };
}
