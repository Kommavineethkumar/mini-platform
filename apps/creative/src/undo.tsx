// A removal, or another change (a card moved, labelled or edited, a session renamed, a pasted list), that can be taken back for a few
// seconds: one quiet notice with Undo, never a confirm dialog.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Banner, Button, formatShortcut, modPressed } from "@mini/kit";
import type { Room } from "./rooms";
import { closeNotice } from "./slide";
import { UNDO_KEYS } from "./shortcuts";

/** How long the latest removal can be taken back. */
export const UNDO_MS = 6000;

/** What a removal took away: the item first, then anything that went with it (a card's votes), with their values. */
export interface Removed<T> {
  /** The notice, such as "Card deleted". */
  text: string;
  items: { id: string; value: T }[];
  /** Which of what went with the item may still come back, asked as it is put back. */
  fits?: (rest: { id: string; value: T }[]) => { id: string; value: T }[];
  /**
   * A step that was not a removal (a card moved to another lane; Builder telling the session what changed, sessionInStep.ts):
   * how to take it back, in place of putting `items` back. Resolves false when the moment has passed.
   */
  restore?: () => Promise<boolean>;
  /** With `restore`: the item it was about, which gets the keyboard back. */
  of?: string;
  /** What the screen says, before the reason, when taking it back does not go through; without it, that a card could not be put back. */
  failed?: string;
  /** Where the step went, when that is somewhere else: the notice offers Open (or `word`) before Undo. `label` is the button's whole name. */
  open?: { label: string; word?: string; run: () => void };
  /** The screen's status line says this step already, so the notice is not read out as well. */
  said?: boolean;
}

/** A renamed session, on the list and in the session itself. */
export const RENAMED = "Session renamed";
export const RENAME_UNDO_FAILED = "The title was not put back";
/** Undo of a rename, when someone has renamed the session again or taken it off the list meanwhile: that stays. */
export const RENAME_PASSED = "Someone changed this session after you renamed it, so its title stays as it is.";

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
    const attempt = seq.current;
    const r = o.room;
    if (r !== room || r.status === "closed" || r.status === "access-removed" || r.readOnly) return false;
    // An in-flight write still belongs to its original room. Do not let a later receipt replace
    // the notice for a newer removal or for a room that was left, replaced or lost access.
    try {
      if (o.removed.restore) {
        const restored = await o.removed.restore();
        return restored && seq.current === attempt;
      }
      const [first, ...rest] = o.removed.items;
      if (!first || r.get(first.id) !== undefined) return false;
      const gone = rest.filter((i) => r.get(i.id) === undefined), missing = o.removed.fits?.(gone) ?? gone;
      if (missing.length === 0) await r.update(first.id, first.value);
      else await r.batch([first, ...missing].map((i) => ({ op: "set" as const, id: i.id, value: i.value })));
      return seq.current === attempt;
    } catch (error) {
      if (seq.current !== attempt) return false;
      throw error;
    }
  }, [offer, room, drop]);

  // Other async actions can remember whether Undo still belongs to the same moment.
  const snapshot = useCallback(() => {
    const n = seq.current;
    return () => seq.current === n;
  }, []);

  return { offer: offer && offer.room === room ? offer.removed : null, offerUndo, undo, drop, hold: setHeld, snapshot };
}

/** Whether a key press belongs to a field, which has an undo of its own for what is typed in it. */
const inField = (at: EventTarget | null): boolean => at instanceof HTMLElement && (at.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName));

interface UndoProps { text: string; said?: boolean; open?: Removed<unknown>["open"]; onUndo: () => void; onDismiss: () => void; hold: (on: boolean) => void }

/** The notice in a slot that opens to its height, so the screen below eases down to make room rather than jumping, and closes
 *  again as the notice fades when it is put away. In a session the slot is in `.creative-undo-float` (styles.css), which lies over
 *  the foot of the board, and nothing moves. A second removal only changes the words in place. */
export function UndoNotice(props: UndoProps) {
  return <NoticeSlot class="creative-undo-slot"><UndoBanner {...props} /></NoticeSlot>;
}

/** The notice itself: the words, an Undo button and a way to put it away. While it shows, Ctrl+Z (Command+Z on a Mac) is its Undo. */
function UndoBanner({ text, onUndo, onDismiss, hold, said = false, open }: UndoProps) {
  const undoNow = useRef(onUndo);
  undoNow.current = onUndo;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!modPressed(e) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "z" || e.repeat || e.defaultPrevented || e.isComposing || inField(e.target)) return;
      // An open menu or dialog keeps the keyboard.
      if (document.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"]')) return;
      e.preventDefault();
      undoNow.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return (
    <Banner class="creative-notice creative-undo" tone="info" toneLabel="" role={said ? "note" : "status"} dismissLabel="Dismiss"
      onDismiss={onDismiss} action={<>
        {open && <Button size="sm" kind="ghost" label={open.label} onClick={open.run}>{open.word ?? "Open"}</Button>}
        <Button size="sm" title={`Undo (${formatShortcut(UNDO_KEYS)})`} onClick={onUndo}>Undo</Button>
      </>}
      attrs={{
        onFocusIn: () => hold(true),
        onFocusOut: (e: FocusEvent) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) hold(false); },
      }}>
      {text}
    </Banner>
  );
}

/**
 * A notice's place at the top of a screen. It opens to the notice's height as the notice settles in (styles.css), and
 * when the notice goes, a still picture of it fades while the place closes (slide.ts closeNotice). The words are in the
 * document from the first frame, so they are read out and found at once. `inPlace`: it takes the place of a line of the same
 * height that was there already, so there is nothing to open.
 */
export function NoticeSlot({ class: cls, inPlace = false, children }: { class: string; inPlace?: boolean; children: ComponentChildren }) {
  const at = useRef<HTMLDivElement>(null);
  // As it came in: one that is there already never opens again.
  const [still] = useState(inPlace);
  useLayoutEffect(() => () => { closeNotice(at.current); }, []);
  return <div ref={at} class={`creative-notice-slot ${cls}${still ? " in-place" : ""}`}>{children}</div>;
}
