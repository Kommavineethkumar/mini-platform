// A card's details in a session (cardDetails.ts): what is written, kept while it is not stored, and taken back, and which card is open.
// The session hands all of it down in one context, so a card takes one line to show its marks (CardDetailMarks), and a change to the
// details redraws only those. The screen itself is CardDetails.tsx.
import { createContext } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { CollabConflictError } from "@mini/sdk";
import {
  coverId, coverItem, DETAIL_LIMITS, detailsOf, newSteps, NO_DETAIL, notesId, notesItem, posAt,
  type Cover, type CardStep, type Details, type StepView,
} from "./cardDetailRules";
import { mergeWords } from "./mergeWords";
import type { Entry, Item, Person } from "./model";
import { explain, type Room } from "./rooms";
import { Overtaken, SharedWords, type LeftWords } from "./sharedWords";

export const NOTES_LOST = "The card you were writing notes on was deleted, so your last words were not saved. Copy them if you still need them.";
export const NOTES_LOOK_ONLY = "You can only view this session now, so your last words in a card's notes were not saved. Copy them if you still need them.";
export const DETAILS_FAILED = "The card's details were not saved";
export const STEPS_FULL = `A checklist holds up to ${DETAIL_LIMITS.steps} steps.`;

/** Something done here that can be taken back: said in the dialog with Undo beside it. `undo` settles false when someone changed it since. */
export interface Took { text: string; undo: () => Promise<boolean> }

export interface CardDetailsHere {
  details: Details;
  readonly: boolean;
  /** Other people have this session too. */
  shared: boolean;
  /** The card whose details are open. */
  opened: string | null;
  open(card: string): void;
  close(): void;
  /** Whether this person can write in this card's details now: not while they can only look, and not in a locked lane. */
  writes(card: string): boolean;
  /** A card's notes as this person writes them, among everyone else who does. */
  words(card: string): SharedWords;
  /** Told when `words` changed; returns the way to stop. */
  heard(card: string, run: () => void): () => void;
  /** Adds steps and says how many there was no room for. */
  add(card: string, texts: readonly string[]): number;
  tick(card: string, step: StepView, done: boolean): void;
  /** Changes a step's words, written from `base`. No words take the step out. */
  rename(card: string, step: StepView, base: string, text: string): Took | null;
  moveTo(card: string, step: StepView, to: number): void;
  remove(card: string, steps: readonly StepView[]): Took;
  cover(card: string, cover: Cover | null): Took;
}
export const CardDetailsContext = createContext<CardDetailsHere | null>(null);

export interface UseCardDetails {
  room: Room<Item> | null;
  /** The board as this person reads it: cards that are face down for them are left out, with their details. `details`: read from it (`detailsOf`). */
  details: Details; entries: readonly Entry<Item>[];
  ready: boolean; me: Person; readonly: boolean; namesOff: boolean;
  /** Whether the card's lane is locked (calm.ts). */
  locked: (card: string) => boolean;
  /** Where words that are not stored yet are kept, and the key of a card's in it. */
  unsent?: Map<string, string>; keyOf: (card: string) => string;
  track: <T>(p: Promise<T>) => Promise<T>;
  failed: (text: string) => void;
  lost: (id: string, text: string, reason: string) => void;
}

const readLeft = (kept: string | undefined): LeftWords | undefined => {
  try {
    const v = JSON.parse(kept ?? "null") as Partial<LeftWords> | null;
    return v && typeof v.base === "string" && typeof v.text === "string" ? { base: v.base, text: v.text } : undefined;
  } catch { return undefined; }
};
const TRIES = 5;
const isConflict = (e: unknown): boolean => e instanceof CollabConflictError || (e as { collabCode?: unknown } | null)?.collabCode === "collab_conflict";

export function useCardDetails(o: UseCardDetails): CardDetailsHere {
  const now = useRef(o);
  now.current = o;
  const { details } = o;
  const [opened, setOpened] = useState<string | null>(null);

  const texts = useRef(new Map<string, SharedWords>()), ears = useRef(new Map<string, Set<() => void>>());
  /** Who to write beside a change: nobody on a card without a name, or while names are off. */
  const self = (card: string): Person | null => {
    const c = now.current.room?.get(card)?.value;
    return now.current.namesOff || (c?.t === "card" && c.anon) ? null : now.current.me;
  };
  const writes = useCallback((card: string) => {
    const { room, readonly, locked } = now.current;
    return !!room && !readonly && !room.readOnly && room.get(card)?.value.t === "card" && !locked(card);
  }, []);
  /** Lets go of a card's words once they are stored and nobody has them open. */
  const letGo = (card: string) => { const w = texts.current.get(card); if (w && !w.unsaved && !ears.current.get(card)?.size) texts.current.delete(card); };

  const words = useCallback((card: string): SharedWords => {
    const there = texts.current.get(card);
    if (there) return there;
    const { room, unsent, keyOf } = now.current, id = notesId(card), key = keyOf(card);
    const w = new SharedWords({
      read: () => {
        if (!room || room.status === "closed" || room.status === "access-removed" || room.get(card)?.value.t !== "card") return null;
        const e = room.get(id), v = e?.value;
        return { text: v?.t === "detail" && v.part === "notes" ? v.text : "", pending: e?.pending === true };
      },
      write: async (text) => {
        if (!room || !writes(card)) throw new Error("You can only view these notes now.");
        try { return { pending: (await now.current.track(room.update(id, notesItem(card, text, self(card), Date.now())))).pending === true }; }
        catch (e) { throw isConflict(e) ? new Overtaken() : e; }
      },
      changed: (t) => {
        if (t.unsaved) unsent?.set(key, JSON.stringify(t.left)); else unsent?.delete(key);
        for (const run of ears.current.get(card) ?? []) run();
        letGo(card);
      },
      failed: (e) => { if (!ears.current.get(card)?.size) now.current.failed(`${DETAILS_FAILED}: ${explain(e)}`); },
    }, readLeft(unsent?.get(key)));
    texts.current.set(card, w);
    return w;
  }, [o.room]);

  const heard = useCallback((card: string, run: () => void) => {
    const set = ears.current.get(card) ?? new Set();
    ears.current.set(card, set.add(run));
    return () => { set.delete(run); void texts.current.get(card)?.flush().finally(() => letGo(card)); };
  }, []);

  useEffect(() => {
    const { room } = o;
    if (!room) return;
    const giveBack = (reason: string, gone: (card: string) => boolean) => {
      for (const [card, w] of [...texts.current]) {
        if (!gone(card)) continue;
        texts.current.delete(card);
        now.current.unsent?.delete(now.current.keyOf(card));
        if (w.unsaved && w.text.trim() !== "") now.current.lost(`notes-${card}`, w.text, reason);
      }
    };
    const off = [
      room.subscribe("change", () => {
        giveBack(NOTES_LOST, (card) => room.get(card) === undefined);
        for (const w of [...texts.current.values()]) w.heard();
      }),
      room.subscribe("conflict", ({ id, theirs }) => {
        const v = theirs?.value;
        for (const [card, w] of texts.current) if (id === notesId(card)) w.refused(v?.t === "detail" && v.part === "notes" ? v.text : "");
      }),
      room.subscribe("access", ({ readOnly }) => { if (readOnly) giveBack(NOTES_LOOK_ONLY, () => true); }),
    ];
    // The window going away takes the last moment of typing with it, unless it is sent now.
    const leave = () => { for (const w of texts.current.values()) void w.flush(); };
    const hidden = () => { if (document.visibilityState === "hidden") leave(); };
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      for (const f of off) f?.();
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", hidden);
      texts.current.clear();
    };
  }, [o.room]);

  // Words from an earlier visit that never reached the room go on their way once it is open again.
  useEffect(() => {
    const { unsent, keyOf } = now.current;
    if (!o.ready || o.readonly || !unsent) return;
    const at = keyOf("");
    for (const key of [...unsent.keys()]) if (key.startsWith(at) && o.room?.get(key.slice(at.length))?.value.t === "card") words(key.slice(at.length));
  }, [o.ready, o.readonly, o.room]);

  // The open card left the board: there is nothing to look at any more.
  useEffect(() => {
    if (opened !== null && o.ready && !o.entries.some((e) => e.id === opened && e.value.t === "card")) setOpened(null);
  }, [opened, o.ready, o.entries]);

  const said = (e: unknown) => now.current.failed(`${DETAILS_FAILED}: ${explain(e)}`);
  /** Changes a step as it is now, whoever changed it last; `make` gives the change from what it says then. False when it is gone. */
  const change = async (id: string, make: (v: CardStep) => Partial<CardStep> | null): Promise<boolean> => {
    for (let i = 0; ; i++) {
      const { room, track } = now.current, v = room?.get(id)?.value;
      if (!room || v?.t !== "detail" || v.part !== "step") return false;
      const to = make(v);
      if (!to) return true;
      try { await track(room.patch(id, to as Partial<Item>, v)); return true; }
      catch (e) { if (!isConflict(e) || i >= TRIES) throw e; }
    }
  };
  const batch = (ops: ({ op: "set"; id: string; value: Item } | { op: "del"; id: string })[]): Promise<boolean> => {
    const { room, track } = now.current;
    return room ? track(room.batch(ops)).then(() => true, (e: unknown) => { said(e); return false; }) : Promise.resolve(false);
  };
  const remove = (card: string, steps: readonly StepView[]): Took => {
    void batch(steps.map((s) => ({ op: "del" as const, id: s.id })));
    return {
      text: steps.length === 1 ? "Step removed" : `${steps.length} steps removed`,
      undo: () => { const r = now.current.room; return writes(card) ? batch(steps.filter((s) => r?.get(s.id) === undefined).map((s) => ({ op: "set" as const, id: s.id, value: s.value }))) : Promise.resolve(false); },
    };
  };

  const open = useCallback((card: string) => setOpened(card), []), close = useCallback(() => setOpened(null), []);
  return useMemo<CardDetailsHere>(() => ({
    details, readonly: o.readonly, shared: !!o.room && o.room.scope.kind !== "personal", opened, open, close, writes, words, heard,
    add(card, list) {
      if (!writes(card)) return 0;
      const there = detailsOf(now.current.room?.entries() ?? []).get(card)?.steps ?? [];
      const ops = newSteps(card, list, there, self(card), Date.now());
      if (ops.length > 0) void batch(ops);
      return list.length - ops.length;
    },
    tick(card, step, done) {
      if (writes(card)) change(step.id, (v) => (v.done === done ? null : { done, by: self(card), at: Date.now() })).catch(said);
    },
    rename(card, step, base, text) {
      if (!writes(card)) return null;
      if (text.trim() === "") return base.trim() === "" ? null : remove(card, [step]);
      if (text !== base) change(step.id, (v) => { const next = mergeWords(base, text, v.text).slice(0, DETAIL_LIMITS.stepHeld); return next === v.text ? null : { text: next }; }).catch(said);
      return null;
    },
    moveTo(card, step, to) {
      if (!writes(card)) return;
      const pos = posAt((now.current.details.get(card) ?? NO_DETAIL).steps, step.id, to);
      if (pos !== null) change(step.id, () => ({ pos })).catch(said);
    },
    remove,
    cover(card, cover) {
      const was = (now.current.details.get(card) ?? NO_DETAIL).cover, id = coverId(card);
      const write = (c: Cover | null) => batch([{ op: "set", id, value: coverItem(card, c, self(card), Date.now()) }]);
      void write(cover);
      return {
        text: cover ? "Cover changed" : "Cover taken off",
        undo: () => { const v = now.current.room?.get(id)?.value; return v?.t === "detail" && v.part === "cover" && v.cover === cover && writes(card) ? write(was) : Promise.resolve(false); },
      };
    },
  }), [details, opened, o.readonly, o.room, writes, words, heard]);
}
