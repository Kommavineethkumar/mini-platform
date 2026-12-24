// When what is inside a card's thing (thingInside.ts) is read, and for how long it is kept. It is read only for a card that is in sight,
// large enough, and near enough for its words to be drawn; once the board has rested, so never while it is moved; and again only when
// its app says that the thing changed. A card that goes, or is made small, takes what was read with it.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Shape } from "./model";
import { levelAt } from "./thingDraw";
import { hasMore, insideAction, largeEnough, letGo, PICTURES_HELD, readInside, type Inside } from "./thingInside";
import { askFor, pooled, type ReadAt } from "./thingReads";
import { isPicture, thingKey, type KnownThing, type Offered, type Thing, type ThingState } from "./things";

/** The board rests this long before anything is read. */
const REST_MS = 250;
/** An app that did not answer is asked again no sooner than this. */
const RETRY_MS = 60_000;
/** Smaller than this on the screen, a picture says nothing. */
const SEEN = 48;

export interface InsidesHost {
  /** The board and the place it reads, as one key; "" while nothing is read (the lab is off, or no board is open). */
  at: string;
  /** Every card, with its shape. */
  cards: readonly { shape: Shape; thing: Thing }[];
  states: ReadonlyMap<string, ThingState>;
  offered: Offered;
  read: () => Pick<ReadAt, "board"> | null;
  /** What is in sight now: the cards there, how near the board is, and the same as one key. */
  view: string;
  seen: () => { shapes: ReadonlySet<Shape>; zoom: number } | null;
}
export interface Insides {
  inside: ReadonlyMap<string, Inside>;
  /** What is inside this one, read now if it is not held. Rejects when its app did not answer. */
  get(t: Thing, state: KnownThing): Promise<Inside>;
  /** Looks again, once the board rests: after the apps were asked how their things are. */
  again: () => void;
}

interface Held { mark: string; inside: Inside }
const NONE: ReadonlyMap<string, Inside> = new Map();
/** Let go once the board has been painted without it. */
const later = (i: Inside | undefined) => { if (i?.is === "picture") setTimeout(() => letGo(i), 1000); };

export function useInsides(host: InsidesHost): Insides {
  const live = useRef(host);
  live.current = host;
  const { at, cards, states, offered, view } = host;
  const [shown, setShown] = useState<{ at: string; inside: ReadonlyMap<string, Inside> }>({ at: "", inside: NONE });
  const self = useMemo(() => {
    let of = "";
    const held = new Map<string, Held>(), asking = new Map<string, Promise<Inside>>(), failed = new Map<string, number>();
    const tell = () => setShown({ at: of, inside: new Map([...held].map(([k, h]) => [k, h.inside])) });
    const drop = (k: string) => { later(held.get(k)?.inside); return held.delete(k); };
    const clear = () => { const had = held.size > 0; for (const k of [...held.keys()]) drop(k); failed.clear(); if (had) tell(); };
    const get = (t: Thing, state: KnownThing): Promise<Inside> => {
      const k = thingKey(t), mark = state.mark ?? "", has = held.get(k), from = live.current.at;
      if (has && has.mark === mark && has.inside.is !== "coming") return Promise.resolve(has.inside);
      const now = asking.get(k);
      if (now) return now;
      const place = live.current.read();
      const run = readInside(t, state, askFor(t.kind, place?.board)).then((inside) => {
        // Another board, or the lab is off: nobody waits for it.
        if (live.current.at !== from || of !== from) { letGo(inside); return inside; }
        drop(k); failed.delete(k); held.set(k, { mark, inside }); tell();
        return inside;
      }).finally(() => { asking.delete(k); });
      asking.set(k, run);
      return run;
    };
    const look = () => {
      if (!of) return;
      const { cards, states, offered, seen } = live.current, sight = seen();
      const large = new Map(cards.filter((c) => largeEnough(c.shape as { w: number; h: number })).map((c) => [thingKey(c.thing), c.thing]));
      let changed = false;
      for (const k of [...held.keys()]) { const s = states.get(k); if (!large.has(k) || s?.is === "gone" || (s?.is === "known" && !s.more)) changed = drop(k) || changed; }
      if (!sight) { if (changed) tell(); return; }
      const near = new Map<string, { t: Thing; state: KnownThing }>(), words = levelAt(sight.zoom) === null;
      for (const { shape, thing: t } of cards) {
        const k = thingKey(t), state = states.get(k), box = shape as { w: number; h: number }, action = insideAction(t);
        if (!large.has(k) || !largeEnough(box) || !sight.shapes.has(shape) || state?.is !== "known" || !state.more || !action || !offered?.has(action)) continue;
        if (words || (isPicture(t) && Math.max(box.w, box.h) * sight.zoom >= SEEN)) near.set(k, { t, state });
      }
      // Pictures weigh the most: past what may be held, those out of sight go first, and then no more are read.
      let pictures = [...held].filter(([, h]) => h.inside.is === "picture" || h.inside.is === "coming").length;
      const room = (): boolean => {
        if (pictures < PICTURES_HELD) return true;
        const far = [...held].find(([k, h]) => h.inside.is === "picture" && !near.has(k));
        if (!far) return false;
        drop(far[0]); pictures--; changed = true;
        return true;
      };
      const ask: { t: Thing; state: KnownThing }[] = [];
      for (const [k, n] of near) {
        const has = held.get(k);
        if (asking.has(k) || (has && has.mark === (n.state.mark ?? "")) || Date.now() - (failed.get(k) ?? 0) < RETRY_MS) continue;
        if (!has && isPicture(n.t)) { if (!room()) continue; held.set(k, { mark: "", inside: { is: "coming" } }); pictures++; changed = true; }
        ask.push(n);
      }
      if (changed) tell();
      void pooled(ask, async ({ t, state }) => {
        try { await get(t, state); } catch {
          const k = thingKey(t);
          failed.set(k, Date.now());
          if (held.get(k)?.inside.is === "coming") { held.delete(k); tell(); }
        }
      });
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const again = () => { clearTimeout(timer); timer = setTimeout(look, REST_MS); };
    return { get, look, again, start: (next: string) => { if (of !== next) { clear(); of = next; } }, stop: () => { of = ""; clearTimeout(timer); clear(); } };
  }, []);
  useEffect(() => { self.start(at); }, [self, at]);
  useEffect(() => self.stop, [self]);
  // Every change of what is in sight starts the wait again, so a board being moved or zoomed asks for nothing.
  useEffect(() => {
    if (!at || !cards.length) { self.look(); return; }
    const timer = setTimeout(self.look, REST_MS);
    return () => clearTimeout(timer);
  }, [self, at, cards, states, offered, view]);
  return { inside: at && shown.at === at ? shown.inside : NONE, get: self.get, again: self.again };
}

/** Whether "Show more" is offered for a thing as it is now. */
export const canShowMore = (t: Thing, state: ThingState | undefined, offered: Offered): boolean => state?.is === "known" && hasMore(t, state, offered);
