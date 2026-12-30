// The notes older than the ones the list holds (it answers the newest 200), for the cards: read once from Notes' own storage on
// this device, some at a time, when the person has scrolled near the end or asked for an order that needs them all. Reads only.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { explain } from "../api";
import { KEY_PREFIX, LISTED, view, type NoteView } from "../core";
import { readNotes, type NotesKv } from "../tags/library";
import type { Ref } from "../ui/types";

export type Older = { state: "idle" } | { state: "reading"; done: number; total: number } | { state: "ready" } | { state: "error"; words: string };
const IDLE: Older = { state: "idle" };
const NONE: ReadonlyMap<string, NoteView> = new Map();
const PART = 180;

/** `on`: the cards are in use over the person's own notes. `listed`: what the list holds now. */
export function useOlder(on: boolean, listed: readonly NoteView[] | null, workspace: Ref<string | undefined>) {
  const [older, setOlder] = useState<Older>(IDLE);
  const [notes, setNotes] = useState<ReadonlyMap<string, NoteView>>(NONE);
  const ws = workspace.current;
  const more = on && (listed?.length ?? 0) >= LISTED;
  const run = useRef(0);
  // A new visit retires reads immediately, before the old effect's cleanup runs.
  const owner = useRef({ on, ws });
  if (owner.current.on !== on || owner.current.ws !== ws) owner.current = { on, ws };
  const known = useRef(listed);
  known.current = listed;
  useEffect(() => () => { run.current++; }, []);
  useEffect(() => { run.current++; setOlder(IDLE); setNotes(NONE); }, [on, ws]);

  const read = useCallback(async () => {
    const here = owner.current, mine = ++run.current, at = here.ws, kv = mini.kv as unknown as NotesKv;
    const over = () => !here.on || here !== owner.current || mine !== run.current || at !== workspace.current || at !== mini.context?.workspace;
    if (over()) return;
    setOlder({ state: "reading", done: 0, total: 0 });
    try {
      const have = new Set(known.current?.map((n) => n.id));
      // The newest first, by when they were made (the ids say so): what is read early is most likely what comes next.
      const ids = (await kv.list(KEY_PREFIX, at)).map((k) => k.slice(KEY_PREFIX.length)).filter((id) => !have.has(id)).reverse();
      // The listed ones too: one that newer notes push off the list is still a card.
      const all = new Map(known.current?.map((n) => [n.id, n]));
      for (let i = 0; i < ids.length && !over(); i += PART) {
        setOlder({ state: "reading", done: i, total: ids.length });
        for (const n of await readNotes(kv, ids.slice(i, i + PART), at, undefined, over)) all.set(n.id, view(n));
      }
      if (over()) return;
      setNotes(all); setOlder({ state: "ready" });
    } catch (e) { if (!over()) setOlder({ state: "error", words: explain(e) }); }
  }, []);
  const state = useRef(older.state);
  state.current = older.state;
  const want = useCallback(() => { if (state.current === "idle") { state.current = "reading"; void read(); } }, [read]);
  const again = useCallback(() => { state.current = "reading"; void read(); }, [read]);

  // One that is changed, deleted or put back anywhere while the cards are in use is read again by itself.
  const ready = more && older.state === "ready";
  const readyNow = useRef(ready);
  readyNow.current = ready;
  useEffect(() => {
    if (!ready) return;
    const here = owner.current, mine = run.current, at = here.ws, ids = new Set<string>(), kv = mini.kv as unknown as NotesKv;
    let live = true, timer = 0, change = 0;
    const latest = new Map<string, number>();
    const over = () => !live || !readyNow.current || here !== owner.current || mine !== run.current || at !== workspace.current || at !== mini.context?.workspace;
    const follow = async () => {
      if (over()) return;
      const asked = [...ids];
      const versions = new Map(asked.map((id) => [id, latest.get(id)]));
      ids.clear();
      const got = await readNotes(kv, asked, at, undefined, over).catch(() => null);
      if (!got || over()) return;
      const found = new Map(got.map((n) => [n.id, view(n)]));
      setNotes((cur) => {
        if (over()) return cur;
        const next = new Map(cur);
        // A newer change of this note supersedes its old read, but not the reads of its siblings.
        for (const id of asked) if (versions.get(id) === latest.get(id)) {
          const n = found.get(id); if (n) next.set(id, n); else next.delete(id);
        }
        return next;
      });
    };
    const off = mini.on("storage.changed", (e) => {
      const { workspace: of, key } = (e ?? {}) as { workspace?: string; key?: string };
      if (over() || typeof key !== "string" || !key.startsWith(KEY_PREFIX) || (of && of !== at)) return;
      const id = key.slice(KEY_PREFIX.length);
      latest.set(id, ++change);
      ids.add(id);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void follow(), 300);
    });
    return () => { live = false; off(); window.clearTimeout(timer); };
  }, [ready, ws]);

  return { older: more ? older : IDLE, notes: ready ? notes : NONE, /** Notes stand past the listed ones that were not read yet. */ more: more && older.state !== "ready", want, again };
}
