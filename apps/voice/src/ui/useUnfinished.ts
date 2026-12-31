// Keeps what is being written in Voice until it is finished (core/unfinished.ts): close the pane or restart Mini, and the words are back.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { isPersonalWorkspaceId } from "@mini/types/workspace";
import { readStored, unfinishedKey, UNFINISHED_MS, type What } from "../core/unfinished";

/** How long typing rests before the words are written. */
export const KEEP_AFTER_MS = 600;
interface Home { workspace: string; person: string }

/** Whose words these are and where, or null while that is not known: nothing is read or written then. */
function homeNow(): Home | null {
  try {
    const workspace = mini.context.workspace;
    if (!workspace) return null;
    if (isPersonalWorkspaceId(workspace)) return { workspace, person: "" };
    // Somebody who looks at their own copy in a team's workspace is still signed in to it.
    const person = (mini.collab.scope().self ?? mini.collab.teamScope?.()?.self)?.id;
    return person ? { workspace, person } : null;
  } catch { return null; }
}
const same = (a: Home | null, b: Home | null) => a?.workspace === b?.workspace && a?.person === b?.person;

/** Whether something waits here, without opening it. */
export async function hasUnfinished(what: What, read: (v: unknown) => unknown): Promise<boolean> {
  const home = homeNow();
  if (!home) return false;
  try { return !!read(readStored(await mini.kv.get(unfinishedKey(what, home.person), home.workspace), Date.now())?.value); } catch { return false; }
}

/**
 * `value`: what is unfinished now, or null when nothing is. `restore` gets what was kept, once, when nothing is written yet. Words
 * that are here before it is read leave it where it is, and it comes back when they are finished. `leave`: somebody else is signed in
 * now, or nobody, so what is on screen is not theirs; or the same words, unchanged here, were finished in another window (`elsewhere`). `from`: when the words that came back were written, until they are finished.
 */
export function useUnfinished<T>(what: What, value: T | null, o: { read: (v: unknown) => T | null; restore: (v: T) => void; leave: (elsewhere?: true) => void }): { from: number | null; ready: boolean } {
  const [home, setHome] = useState(homeNow);
  const [from, setFrom] = useState<number | null>(null);
  /** The home whose words were read. Nothing is written over words that were not. */
  const [read, setRead] = useState<Home | null>(null);
  const [looked, setLooked] = useState(!home);
  const now = useRef({ ...o, value, home });
  now.current = { ...o, value, home: now.current.home };
  /** When the words that are stored were written. */
  const at = useRef(0);
  const stored = useRef<string | null>(null), pending = useRef<{ timer: ReturnType<typeof setTimeout>; write: () => void } | null>(null);
  /** Places the words on screen were taken along from. */
  const behind = useRef(new Set<string>());
  const flush = useCallback(() => { const p = pending.current; pending.current = null; if (p) { clearTimeout(p.timer); p.write(); } }, []);
  const forget = (h: Home) => void mini.kv.delete(unfinishedKey(what, h.person), h.workspace).catch(() => { /* the sweep takes it */ });

  useEffect(() => {
    const moved = () => {
      const next = homeNow(), was = now.current.home;
      if (same(next, was)) return;
      let here = "";
      try { here = mini.context.workspace; } catch { /* not hosted */ }
      if (was && was.workspace === here) {
        if (pending.current) clearTimeout(pending.current.timer);
        pending.current = null; stored.current = null;
        forget(was); now.current.value = null; now.current.leave(); setFrom(null);
      } else {
        flush();
        if (was && now.current.value !== null) behind.current.add(unfinishedKey(what, was.person) + was.workspace);
      }
      now.current.home = next; setHome(next);
    };
    moved();
    const offs = [mini.on("context", moved)];
    try { offs.push(mini.collab.onScope(moved)); } catch { /* a person's own workspace */ }
    return () => { for (const off of offs) off?.(); };
  }, []);

  const empty = value === null;
  useEffect(() => {
    if (!home || same(read, home)) return;
    let live = true;
    void mini.kv.get(unfinishedKey(what, home.person), home.workspace).then((raw) => {
      if (!live) return;
      const kept = readStored(raw, Date.now()), old = kept && now.current.read(kept.value), place = unfinishedKey(what, home.person) + home.workspace;
      const taken = behind.current.delete(place);
      setLooked(true);
      if (old && kept && !taken) {
        if (now.current.value !== null) return;
        stored.current = JSON.stringify(old); at.current = kept.at;
        now.current.restore(old); setFrom(kept.at);
      } else stored.current = old ? JSON.stringify(old) : null;
      setRead(home);
    }, () => { if (live) setLooked(true); /* unreadable: Voice works as before, and nothing is written over it */ });
    return () => { live = false; };
  }, [home, read, empty]);

  const text = value === null ? null : JSON.stringify(value);
  const seen = useRef(text);
  useEffect(() => { if (text === null && seen.current !== null) setFrom(null); seen.current = text; }, [text]);
  useEffect(() => {
    if (!home || !same(read, home)) return;
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = null;
    if (text === stored.current) return;
    const write = () => {
      const before = stored.current, key = unfinishedKey(what, home.person);
      stored.current = text; at.current = Date.now();
      const done = text === null ? mini.kv.delete(key, home.workspace) : mini.kv.set(key, { at: Date.now(), value: JSON.parse(text) }, home.workspace);
      // Not kept this time: the next change tries again.
      void done.catch(() => { if (stored.current === text) stored.current = before; });
    };
    // What is finished is cleared away at once, so it cannot come back.
    if (text === null) write(); else pending.current = { write, timer: setTimeout(flush, KEEP_AFTER_MS) };
  }, [home, read, text]);

  // The same words can be open in two windows. Finished in one, they go from the other, or they would be kept or sent twice. Words that
  // were changed here since stay, and so do old ones, which the sweep may have taken.
  const shown = useRef(text);
  shown.current = text;
  useEffect(() => {
    if (!home || !same(read, home)) return;
    const key = unfinishedKey(what, home.person), unchanged = () => shown.current !== null && shown.current === stored.current && Date.now() - at.current < UNFINISHED_MS - 24 * 60 * 60_000;
    let live = true;
    const off = mini.on("storage.changed", (e) => {
      if (e.key !== key || (e.workspace !== undefined && e.workspace !== home.workspace) || !unchanged()) return;
      void mini.kv.get(key, home.workspace).then((raw) => {
        if (!live || (raw !== null && raw !== undefined) || !unchanged()) return;
        stored.current = null; now.current.leave(true); setFrom(null);
      }, () => { /* not known, so they stay */ });
    });
    return () => { live = false; off?.(); };
  }, [home, read]);

  useEffect(() => {
    const hidden = () => { if (document.visibilityState === "hidden") flush(); };
    document.addEventListener("visibilitychange", hidden); window.addEventListener("pagehide", flush);
    const off = mini.on("lifecycle", ({ state }) => { if (state === "discarding") flush(); });
    return () => { document.removeEventListener("visibilitychange", hidden); window.removeEventListener("pagehide", flush); off?.(); flush(); };
  }, []);
  return { from, ready: looked };
}
