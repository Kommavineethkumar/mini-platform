// Sizing the work in a session (sizes.ts): what is written for a round, a choice and an agreed size, and how the last one is taken
// back. The session hands the sizes down in one context, so a card takes no new prop to show its own, and a change to one size redraws
// only what shows it. The screen itself is SizeStage.tsx.
import { createContext } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Entry, Item, Person } from "./model";
import { explain, type Room } from "./rooms";
import {
  newSizing, NO_SIZES, pickId, sizeId, sizesOf, sizeText, SIZING_ID, sizingOf, stepFrom, tableOf, turned, usualScale,
  type CardSize, type Scale, type Sizes, type Sizing, type SizeItem, type Table,
} from "./sizes";
import type { Took } from "./useCardDetails";

export const SIZES_FAILED = "The size was not saved";
type Op = { op: "set"; id: string; value: SizeItem } | { op: "del"; id: string };

export interface SizesHere {
  sizes: Sizes;
  /** The card everyone is sizing now. */
  on: string | null;
  /** The scale a size is chosen in on a card that has none. */
  scale: Scale;
  writes(card: string): boolean;
  /** Gives a card a size, or takes it off (`size` null). */
  give(card: string, scale: Scale, size: string | null): Took;
}
export const SizesContext = createContext<SizesHere | null>(null);

export interface SizingHere {
  table: Table | null;
  /** The last size kept here, until it is taken back or another one is kept. */
  kept: { card: string; text: string } | null;
  start(scale: Scale, cards: readonly string[]): void;
  choose(pick: string | null): void;
  show(): void;
  again(): void;
  /** Keeps this size on the card that is on, and goes to the next one. */
  keep(size: string): void;
  step(by: 1 | -1): void;
  undo(): void;
  finish(): void;
}

export interface UseSizes {
  room: Room<Item> | null; ready: boolean; me: Person; readonly: boolean;
  /** The room as this person reads it (cards that are face down for them left out), and all of it, for the round. */
  entries: readonly Entry<Item>[]; all: readonly Entry<Item>[];
  /** Everyone who has the session open, this person among them. */
  here: readonly Person[];
  locked: (card: string) => boolean;
  track: <T>(p: Promise<T>) => Promise<T>;
  failed: (text: string) => void; said: (text: string) => void;
}

export function useSizes(o: UseSizes): { cards: SizesHere; round: SizingHere } {
  const now = useRef(o);
  now.current = o;
  const last = useRef(NO_SIZES);
  const sizes = useMemo(() => (last.current = sizesOf(o.entries, last.current)), [o.entries]);
  const s = useMemo(() => (o.ready ? sizingOf(o.all) : null), [o.all, o.ready]);
  const table = useMemo(() => (s ? tableOf(o.all, s, o.here, o.me.id) : null), [s, o.all, o.here, o.me.id]);
  const [kept, setKept] = useState<{ card: string; text: string; was: CardSize | undefined; at: number } | null>(null);
  useEffect(() => { setKept(null); }, [o.room, s === null]);

  const batch = useCallback((ops: Op[]): Promise<boolean> => {
    const { room, track, readonly } = now.current;
    if (!room || readonly || room.readOnly || ops.length === 0) return Promise.resolve(false);
    return track(room.batch(ops)).then(() => true, (e: unknown) => { now.current.failed(`${SIZES_FAILED}: ${explain(e)}`); return false; });
  }, []);
  const there = (card: string): boolean => now.current.room?.get(card)?.value.t === "card";
  const writes = useCallback((card: string) => { const { room, readonly, locked } = now.current; return !!room && !readonly && !room.readOnly && there(card) && !locked(card); }, []);
  const held = (card: string): CardSize | undefined => { const v = now.current.room?.get(sizeId(card))?.value; return v?.t === "size" ? v : undefined; };
  const put = (card: string, scale: Scale, size: string, people: number, at: number): Op => ({ op: "set", id: sizeId(card), value: { t: "size", card, scale, size, people, by: now.current.me, at } });
  /** Puts back what a card had, unless someone gave it another size since. */
  const back = (card: string, at: number | null, was: CardSize | undefined): Op[] | null =>
    ((held(card)?.at ?? null) !== at || !there(card) ? null : was ? [{ op: "set", id: sizeId(card), value: was }] : at === null ? [] : [{ op: "del", id: sizeId(card) }]);

  const give = useCallback((card: string, scale: Scale, size: string | null): Took => {
    const was = held(card), at = Date.now();
    if (writes(card)) void batch(size === null ? (was ? [{ op: "del", id: sizeId(card) }] : []) : [put(card, scale, size, 1, at)]);
    return {
      text: size === null ? "Size taken off" : `${sizeText(scale, size)} set`,
      undo: () => { const ops = writes(card) ? back(card, size === null ? null : at, was) : null; return ops ? batch(ops) : Promise.resolve(false); },
    };
  }, []);

  const on = s?.on || null, scale = s?.scale ?? usualScale(sizes);
  const cards = useMemo<SizesHere>(() => ({ sizes, on, scale, writes, give }), [sizes, on, scale, o.readonly, o.room, writes, give]);

  /** The round as the room holds it now, so a press never answers a card that is no longer on. */
  const live = (): Sizing | null => { const v = now.current.room?.get(SIZING_ID)?.value; return v?.t === "sizing" ? v : null; };
  const set = (value: Sizing): Op => ({ op: "set", id: SIZING_ID, value });
  const round: SizingHere = {
    table, kept,
    start(as, list) { if (list.length > 0) void batch([set(newSizing(as, list, now.current.me, Date.now()))]); },
    choose(pick) {
      const r = live(), { me } = now.current;
      if (!r || r.on === "" || r.shown) return;
      void batch(pick === null ? [{ op: "del", id: pickId(me.id) }] : [{ op: "set", id: pickId(me.id), value: { t: "sizepick", turn: r.turn, pick, by: me, at: Date.now() } }]);
    },
    show() { const r = live(); if (r?.on && !r.shown) void batch([set({ ...r, shown: true })]); },
    again() { const r = live(); if (r?.on) void batch([set(turned(r, r.on, Date.now()))]); },
    keep(size) {
      const r = live(), t = table;
      if (!r || !t || r.on === "" || r.on !== t.s.on) return;
      if (!writes(r.on)) { now.current.failed("This card can't be changed now, so its size was not kept."); return; }
      const card = r.on, at = Date.now(), was = held(card);
      void batch([put(card, r.scale, size, Math.max(1, t.chosen), at), set(turned(r, stepFrom(r, 1, there), at))]).then((ok) => {
        if (!ok) return;
        setKept({ card, text: sizeText(r.scale, size), was, at });
        now.current.said(`Kept ${sizeText(r.scale, size)}`);
      });
    },
    step(by) {
      const r = live();
      if (!r) return;
      // From the end, back is the last card of the round.
      const to = r.on === "" ? (by === -1 ? [...r.cards].reverse().find(there) ?? "" : "") : stepFrom(r, by, there);
      if (to !== "" || by === 1) void batch([set(turned(r, to, Date.now()))]);
    },
    undo() {
      const k = kept, r = live();
      if (!k || !r) return;
      const ops = back(k.card, k.at, k.was);
      setKept(null);
      if (!ops) { now.current.said("Someone changed this size since, so it stays as it is"); return; }
      void batch([...ops, ...(r.cards.includes(k.card) ? [set(turned(r, k.card, Date.now()))] : [])]).then((ok) => { if (ok) now.current.said(`Took back ${k.text}`); });
    },
    finish() {
      const { room } = now.current;
      if (!room) return;
      void batch([SIZING_ID, ...room.entries().flatMap((e) => (e.value.t === "sizepick" ? [e.id] : []))].map((id) => ({ op: "del" as const, id })));
    },
  };
  return { cards, round };
}
