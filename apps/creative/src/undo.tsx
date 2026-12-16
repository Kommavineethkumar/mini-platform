// A removal that can be taken back for a few seconds: one quiet notice with Undo, never a confirm dialog.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Banner, Button } from "@mini/kit";
import type { Room } from "./rooms";

/** How long the latest removal can be taken back. */
export const UNDO_MS = 6000;

/** What a removal took away: the item first, then anything that went with it (a card's votes), with their values. */
export interface Removed<T> {
  /** The notice, such as "Card deleted". */
  text: string;
  items: { id: string; value: T }[];
}

interface Offer<T> { room: Room<T>; removed: Removed<T>; seq: number }

/**
 * The latest removal in `room`, offered back for UNDO_MS. A second removal replaces the first; a room that is left,
 * closed, replaced or turns read-only drops the offer. The time stands still while the notice has the keyboard.
 */
export function useUndo<T>(room: Room<T> | null) {
  const [offer, setOffer] = useState<Offer<T> | null>(null);
  const [held, setHeld] = useState(false);
  const seq = useRef(0);
  const drop = useCallback(() => { seq.current++; setOffer(null); setHeld(false); }, []);

  useLayoutEffect(() => {
    drop();
    if (!room) return;
    const off = [
      // Light test rooms may not report events; a real room always does.
      room.subscribe?.("replaced", drop),
      room.subscribe?.("access", ({ readOnly }) => { if (readOnly) drop(); }),
      room.subscribe?.("status", ({ status }) => { if (status === "closed" || status === "access-removed") drop(); }),
    ];
    return () => { for (const remove of off) remove?.(); drop(); };
  }, [room, drop]);

  useEffect(() => {
    if (!offer || held) return;
    const t = setTimeout(() => { if (seq.current === offer.seq) drop(); }, UNDO_MS);
    return () => clearTimeout(t);
  }, [offer, held, drop]);

  /** Offer this removal back. Returns a check that says whether it is still the one offered. */
  const offerUndo = useCallback((r: Room<T>, removed: Removed<T>): (() => boolean) => {
    const n = ++seq.current;
    setHeld(false);
    setOffer({ room: r, removed, seq: n });
    return () => seq.current === n;
  }, []);

  /** Puts the item back with its id and value. Says nothing (resolves false) when the moment has passed: the room
   *  changed, or the item is back already because someone made it again. */
  const undo = useCallback(async (): Promise<boolean> => {
    const o = offer;
    if (!o || seq.current !== o.seq) return false;
    drop();
    const r = o.room;
    const [first, ...rest] = o.removed.items;
    if (!first || r !== room || r.status === "closed" || r.status === "access-removed" || r.readOnly || r.get(first.id) !== undefined) return false;
    const missing = rest.filter((i) => r.get(i.id) === undefined);
    if (missing.length === 0) await r.update(first.id, first.value);
    else await r.batch([first, ...missing].map((i) => ({ op: "set" as const, id: i.id, value: i.value })));
    return true;
  }, [offer, room, drop]);

  return { offer: offer && offer.room === room ? offer.removed : null, offerUndo, undo, drop, hold: setHeld };
}

/** The notice itself: the words, an Undo button and a way to put it away. */
export function UndoNotice({ text, onUndo, onDismiss, hold }: { text: string; onUndo: () => void; onDismiss: () => void; hold: (on: boolean) => void }) {
  // In a slot that opens to the notice's height, so the screen below eases down to make room rather than jumping.
  return (
    <div class="creative-undo-slot">
    <Banner class="creative-notice creative-undo" tone="info" toneLabel="" role="status" dismissLabel="Dismiss"
      onDismiss={onDismiss} action={<Button size="sm" onClick={onUndo}>Undo</Button>}
      attrs={{
        onFocusIn: () => hold(true),
        onFocusOut: (e: FocusEvent) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) hold(false); },
      }}>
      {text}
    </Banner>
    </div>
  );
}
