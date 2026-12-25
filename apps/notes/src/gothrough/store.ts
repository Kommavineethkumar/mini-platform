// Where a person is in a note's list, and the last times through it: Notes' own storage on this device and in this workspace, one key
// a note (model.ts). The note itself is never written here. A change is made on what is stored now, so two windows going through the
// same list add to each other's answers, and every call names its workspace, so the host refuses one that comes after a switch.
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { keptOf, keptToChange, NOTHING, type Kept } from "./model";

type Ws = string | undefined;
export type Change = (k: Kept) => Kept;

/** `known`: what storage held when it was last read or written here. It is tried first, so an answer is on its way at the press. */
async function changeKept(key: string, change: Change, known: unknown, ws: Ws): Promise<Kept> {
  for (let tries = 0, stored = known; tries < 6; tries++) {
    if (tries) stored = await mini.kv.get(key, ws) ?? undefined;
    const next = change(keptToChange(stored)), swapped = mini.kv.compareExchange ? await mini.kv.compareExchange(key, stored, next, ws) : undefined;
    if (swapped === undefined) await mini.kv.set(key, next, ws);
    if (swapped !== false) return next;
  }
  throw new Error("changed meanwhile");
}

export interface KeptHere {
  /** Null until it is read, or while `key` is null. */
  kept: Kept | null;
  /** Shown at once, stored after the changes before it. */
  change: (change: Change) => void;
  /** The last change could not be stored: the person's place holds only while Notes is open. */
  failed: boolean;
}

export function useKept(key: string | null, ws: Ws): KeptHere {
  const at = key === null ? null : `${ws}\n${key}`;
  const [state, setState] = useState<{ at: string; kept: Kept } | null>(null);
  const [failed, setFailed] = useState(false);
  const live = useRef({ at, kept: NOTHING, waiting: 0, turn: 0, raw: undefined as unknown }), queue = useRef<Promise<unknown>>(Promise.resolve());
  if (live.current.at !== at) live.current = { at, kept: NOTHING, waiting: 0, turn: 0, raw: undefined };
  const show = (of: typeof live.current, kept: Kept) => {
    if (of !== live.current || !of.at) return;
    of.kept = kept;
    setState({ at: of.at, kept });
  };
  useEffect(() => {
    setFailed(false);
    if (key === null) { setState(null); return; }
    const of = live.current;
    let asked = 0;
    const read = async () => {
      const turn = of.turn, request = ++asked, raw = await mini.kv.get(key, ws).then((v) => ({ v }), () => null);
      // What was answered here meanwhile is newer than what was read.
      if (!of.waiting && turn === of.turn && request === asked) { if (raw) of.raw = raw.v ?? undefined; show(of, raw ? keptOf(raw.v) : of.kept); }
    };
    void read();
    return mini.on("storage.changed", (e) => {
      const { workspace: where, key: what } = (e ?? {}) as { workspace?: string; key?: string };
      if (what === key && (!where || where === ws) && !of.waiting) void read();
    });
  }, [at]);
  const change = (fn: Change) => {
    if (key === null) return;
    const of = live.current;
    of.waiting++; of.turn++;
    show(of, fn(of.kept));
    queue.current = queue.current.then(() => changeKept(key, fn, of.raw, ws)).then(
      (kept) => { of.raw = kept; if (!--of.waiting) show(of, kept); if (of === live.current) setFailed(false); },
      () => { of.waiting--; if (of === live.current) setFailed(true); });
  };
  return { kept: state && state.at === at ? state.kept : null, change, failed };
}
