// One `storage.kv` key of a lab, followed live for the workspace in front. A change shows at once and is written in the order
// it was asked; one that could not be saved goes back to what is stored. Two Focus windows stay in step (store.ts).
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { changeKey, NOT_READ, readKey } from "./store";

/** How a key is read and written. `parse` takes anything, `pack` answers what to store in place of `stored`, `undefined` for nothing.
 *  It throws when that would lose something of the person's that could not be read. Constant. */
export interface KeptKey<T> { key: string; parse: (stored: unknown) => T; pack: (value: T, stored: unknown) => unknown }

export interface Kept<T> {
  /** What is kept, with the changes still being written; undefined until it has been read, and while the lab is off. */
  value: T | undefined;
  /** Change it. `fn` is pure and may run more than once; the same value back means nothing to write. True once it is saved. */
  change: (fn: (value: T) => T) => Promise<boolean>;
  /** Why the last change was refused, when what is stored could not be read; else "". */
  refused: () => string;
}

type Held<T> = { workspace: string; base: T; pending: ((value: T) => T)[] };

export function useKept<T>(on: boolean, workspace: string | undefined, kept: KeptKey<T>): Kept<T> {
  const [held, setHeld] = useState<Held<T>>();
  const at = useRef<string>();
  at.current = on ? workspace : undefined;
  const last = useRef<Promise<unknown>>(Promise.resolve()), why = useRef("");

  const settle = (ws: string, stored: { v: unknown } | undefined, fn?: (value: T) => T) => {
    if (at.current !== ws) return;
    setHeld((h) => {
      const mine = h?.workspace === ws ? h : undefined;
      if (!stored && !mine) return h;
      return { workspace: ws, base: stored || !mine ? kept.parse(stored?.v) : mine.base, pending: (mine?.pending ?? []).filter((p) => p !== fn) };
    });
  };
  const load = () => {
    const ws = at.current;
    // One that could not be read shows nothing: a lab's extra is never in the way of a block.
    if (ws) last.current = last.current.then(() => readKey(mini, kept.key, ws)).then((v) => settle(ws, { v }), () => settle(ws, undefined));
  };
  useEffect(() => {
    setHeld(undefined);
    if (!on || !workspace) return;
    load();
    const offStorage = mini.on("storage.changed", (e) => { if (e.appId === "dev.mini.focus" && e.workspace === workspace && e.key === kept.key) load(); });
    const offVisible = mini.on("visibility", (v: boolean) => { if (v) load(); });
    return () => { offStorage(); offVisible(); };
  }, [on, workspace]);
  useEffect(() => () => { at.current = undefined; }, []);

  const mine = on && held?.workspace === workspace ? held : undefined;
  return {
    refused: () => why.current,
    value: mine?.pending.reduce((v, fn) => fn(v), mine.base),
    change: (fn) => {
      const ws = at.current;
      if (!ws) return Promise.resolve(false);
      setHeld((h) => (h?.workspace === ws ? { ...h, pending: [...h.pending, fn] } : h));
      const run = last.current.then(() => changeKey(mini, kept.key, ws, (stored) => {
        const value = kept.parse(stored), next = fn(value);
        return next === value ? stored : kept.pack(next, stored);
      })).then((v) => { why.current = ""; settle(ws, { v }, fn); return true; }, (e: unknown) => { why.current = e instanceof Error && e.message === NOT_READ ? NOT_READ : ""; settle(ws, undefined, fn); return false; });
      last.current = run;
      return run;
    },
  };
}
