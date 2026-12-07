// The current row of a frame's list (Lamp's strip, a column of chats), with the press shown at once: pressing a row marks it
// current before the app answers. The pressed row stays current only while the app is on its way there: a command that throws
// clears it, one that resolves keeps it until the store's own current changes or SETTLE_MS passes without it doing so, and any
// change of the store's current (or of the app in focus) clears it.
import { useEffect, useRef, useState } from "preact/hooks";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { sidebarCommand } from "../sidebar/commands";

/** How long a press that worked waits for the store to follow before the store's current shows again. */
const SETTLE_MS = 1500;

/** A press waiting for the store: the row's key and which press it was. */
export interface Pressed { key: string; id: number }
export type PressEvent =
  | { type: "press"; key: string; id: number }
  | { type: "store" }
  | { type: "settled"; id: number; ok: boolean }
  | { type: "expired"; id: number };

export function reducePick(p: Pressed | null, e: PressEvent): Pressed | null {
  switch (e.type) {
    case "press": return { key: e.key, id: e.id };
    case "store": return null;
    case "settled": return p && p.id === e.id && !e.ok ? null : p;
    case "expired": return p && p.id === e.id ? null : p;
  }
}

/** The key shown as current: the pressed row while it is still listed, else the store's. */
export function shownCurrent(p: Pressed | null, keys: readonly string[], storeKey: string | null): string | null {
  return p && keys.includes(p.key) ? p.key : storeKey;
}

/** The current row among `rows` (the store's selection, or a press on its way) and the press itself. */
export function useOptimisticCurrent(rows: readonly SbEntry[], appId: string | null): { currentKey: string | null; activate(e: SbEntry): Promise<void> } {
  const selected = rows.find((e) => e.selected);
  const storeKey = selected ? keyOf(selected) : null;
  const [pressed, setPressed] = useState<Pressed | null>(null);
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const send = (e: PressEvent) => setPressed((p) => reducePick(p, e));

  useEffect(() => { send({ type: "store" }); }, [storeKey, appId]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const activate = async (e: SbEntry): Promise<void> => {
    const id = ++seq.current;
    send({ type: "press", key: keyOf(e), id });
    // sidebarCommand toasts an app's error and resolves null, as it does for an app that did it and answered nothing, so only a
    // throw tells a failure apart; a refusal that resolves is cleared by the wait below, when the store has not followed.
    let ok = true;
    try { await sidebarCommand(e, "activate"); } catch { ok = false; }
    send({ type: "settled", id, ok });
    if (!ok) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => send({ type: "expired", id }), SETTLE_MS);
  };

  return { currentKey: shownCurrent(pressed, rows.map(keyOf), storeKey), activate };
}
