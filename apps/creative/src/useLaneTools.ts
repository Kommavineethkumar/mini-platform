// What people do to a session's lanes, each as one step with its own Undo: another name, colour or place, a new lane, one taken
// off and one brought back. What is written is worked out in laneItems.ts.
//
// Each write says what it was made from (`base`), so two changes of one lane made at the same time, or by someone who was offline,
// both count. Only where both changed the same thing does the one that came first stay.
import { useCallback, useMemo, useRef } from "preact/hooks";
import { CollabConflictError } from "@mini/sdk";
import type { Room } from "./rooms";
import { addLane, bringLaneBack, changeLane, itemNow, laneEntryId, layoutOf, moveLane, newLaneId, removeLane, takerOf, type Color, type LaneItem, type LaneWrite, type Layout } from "./laneItems";
import { cardCount, type Item, type Kind, type Person } from "./model";
import type { Removed } from "./undo";

export const LANE_FAILED = "The lanes were not changed";
export const LANE_PASSED = "Someone changed this lane after you did, so it stays as it is.";

/** What the notice says of a lane that was taken off, and where its cards are. */
export const removedText = (title: string, cards: number, to: string): string =>
  cards === 0 ? `${title} removed` : `${title} removed. ${cards === 1 ? "Its card is" : `Its ${cardCount(cards)} are`} in ${to} now.`;

export interface LaneTools {
  layout: Layout;
  rename: (id: string, title: string) => void;
  color: (id: string, color: Color | "") => void;
  move: (id: string, index: number) => void;
  /** The new lane's id, or null when it could not be added. */
  add: (title: string, color: Color | "", index?: number) => string | null;
  remove: (id: string) => void;
  back: (id: string) => void;
  /** Whether a lane can be taken off: never the last one, nor one the host locked. */
  removable: (id: string) => boolean;
}

const FIELDS = ["title", "color", "pos", "gone"] as const;
type Part = Partial<Pick<LaneItem, (typeof FIELDS)[number]>>;
/** What `next` has other than `was`: all that a change is about. */
const changedIn = (was: LaneItem, next: LaneItem): (typeof FIELDS)[number][] => FIELDS.filter((k) => was[k] !== next[k]);
const pick = (v: LaneItem, keys: readonly (typeof FIELDS)[number][]): Part => Object.fromEntries(keys.map((k) => [k, v[k]]));
/** Whether a lane still has what a change made of it. */
const has = (v: Item | undefined, part: Part): boolean => v?.t === "lane" && FIELDS.every((k) => part[k] === undefined || part[k] === v[k]);

/** What to say of a change of a lane that was refused later, since someone else changed the same thing first. Null when nothing was lost by it. */
export function laneOvertaken(mine: Item, theirs: Item | undefined): string | null {
  if (mine.t !== "lane" || theirs?.t !== "lane" || has(theirs, mine)) return null;
  return mine.title !== theirs.title ? `Someone else renamed this lane first, so it is called “${theirs.title}” and not “${mine.title}”.` : `Someone else changed the lane “${theirs.title}” first, so your change of it did not count.`;
}

export function useLaneTools({ on, room, kind, layout, me, cardsIn, isFree, track, failed, offerUndo, dropUndo, notice, said }: {
  on: boolean;
  room: Room<Item> | null;
  kind: Kind;
  layout: Layout;
  me: Person;
  /** How many cards a lane shows now. */
  cardsIn: (lane: string) => number;
  /** Whether this person may put cards in a lane (Keep the room calm). */
  isFree: (lane: string) => boolean;
  track: <T>(p: Promise<T>) => Promise<T>;
  failed: (what: string, of?: string, again?: () => void) => (e: unknown) => void;
  offerUndo: (r: Room<Item>, removed: Removed<Item>) => () => boolean;
  dropUndo: () => void;
  notice: (text: string) => void;
  said: (text: string) => void;
}): LaneTools | undefined {
  const now = useRef({ room, kind, me, cardsIn, isFree, notice, said });
  now.current = { room, kind, me, cardsIn, isFree, notice, said };
  /** The lanes as the room has them at this moment: two quick presses each go by the one before. */
  const lanesNow = useCallback((): Layout | null => (now.current.room ? layoutOf(now.current.room.entries(), now.current.kind) : null), []);

  /** What a lane nobody had touched was when this person first changed it, until that change is at the portal. */
  const untouched = useRef<{ room: Room<Item> | null; of: Map<string, LaneItem> }>({ room: null, of: new Map() });
  const write = useCallback((writes: readonly LaneWrite[], text: string | null) => {
    const r = now.current.room;
    if (!r || r.readOnly || writes.length === 0) return;
    const here = layoutOf(r.entries(), now.current.kind);
    if (untouched.current.room !== r) untouched.current = { room: r, of: new Map() };
    const starts = untouched.current.of;
    const was = writes.map(({ id, value }) => {
      const stored = r.get(id)?.value, old = stored?.t === "lane" ? stored : undefined, own = old ?? itemNow(here, id.slice(laneEntryId("").length), value.by, value.at);
      // Who and when stay as they were unless the lane goes or comes back, or two changes at once would never agree on them.
      const keys = own ? changedIn(own, value) : [], next = own && !keys.includes("gone") ? { ...value, by: own.by, at: own.at } : value;
      // Changed again before the first change is sent: made from the lane as it was before both, or the first is lost where a teammate was sooner.
      if (!r.get(id)?.pending) starts.delete(id);
      return { id, value: next, old, from: own, keys, base: starts.get(id) ?? own };
    }).filter((w) => !w.from || w.keys.length > 0);
    for (const w of was) if (w.from && !w.old) starts.set(w.id, w.from);
    const shown = text === null ? null : offerUndo(r, {
      text, items: [], failed: "The lanes were not put back",
      restore: async () => {
        const mine = was.flatMap((w) => { const v = r.get(w.id)?.value; return v?.t === "lane" && has(v, w.from ? pick(w.value, w.keys) : w.value) ? [{ ...w, is: v }] : []; });
        if (mine.length === 0) { now.current.notice(LANE_PASSED); return false; }
        const at = Date.now();
        await r.batch(mine.map(({ id, value, old, from, keys, is }) => {
          // Only what this step changed goes back. A lane nobody had touched before, nor since, has no entry again.
          if (from && (old || !has(is, value))) return { op: "set" as const, id, value: { ...is, ...pick(from, keys), ...(keys.includes("gone") ? { by: now.current.me, at } : {}) }, base: is };
          // A lane that is new goes; one that holds cards by now is taken off as any other, so they stay in sight.
          const lane = id.slice(laneEntryId("").length), layoutHere = layoutOf(r.entries(), now.current.kind);
          const to = is.gone === "" && now.current.cardsIn(lane) > 0 && lane.startsWith("own-") ? takerOf(layoutHere, lane, now.current.isFree) : null;
          return to ? { op: "set" as const, id, value: { ...is, gone: to.id, by: now.current.me, at }, base: is } : { op: "del" as const, id, seen: true as const };
        }));
        now.current.said("The lanes are as they were.");
        return true;
      },
    });
    const done = (w: (typeof was)[number]) => has(r.get(w.id)?.value, w.from ? pick(w.value, w.keys) : w.value);
    const op = ({ id, value, base }: (typeof was)[number]) => ({ op: "set" as const, id, value, ...(base ? { base } : {}) });
    // The portal joins nothing to a lane it has no entry of. So that one goes as new, and is joined to theirs if somebody was first.
    const first = was.map((w) => (w.from && !w.old ? { op: "set" as const, id: w.id, value: w.value, ifSeq: 0 } : op(w)));
    track(r.batch(first).then(async () => {
      // Kept on this device for now, where nobody can say yet who was first: it waits with what it was made from.
      const waits = was.filter((w) => w.from && !w.old && r.get(w.id)?.pending && has(r.get(w.id)?.value, w.value));
      if (waits.length > 0) await r.batch(waits.map(op));
    }, async (e: unknown) => {
      const again = e instanceof CollabConflictError ? was.filter((w) => w.from && !w.old && r.get(w.id) && !done(w)) : [];
      if (again.length > 0) await r.batch(again.map(op));
      // Also as asked when someone else made the very same change a moment earlier.
      if (!was.every(done)) throw e;
    })).catch((e: unknown) => {
      if (shown?.()) dropUndo();
      const late = was.map((w) => laneOvertaken(w.value, r.get(w.id)?.value)).find((t) => t !== null);
      if (late && e instanceof CollabConflictError) now.current.notice(late); else failed(LANE_FAILED)(e);
    });
  }, [offerUndo, dropUndo, track, failed]);

  const does = useMemo(() => ({
    rename(id: string, title: string) {
      const l = lanesNow(), w = l && changeLane(l, id, { title }, now.current.me, Date.now());
      if (w) write([w], `Lane renamed to ${w.value.title}`);
    },
    color(id: string, color: Color | "") {
      const l = lanesNow(), w = l && changeLane(l, id, { color }, now.current.me, Date.now());
      if (w) { write([w], null); now.current.said(color ? `${w.value.title} is ${color} now.` : `${w.value.title} has the session's colour.`); }
    },
    move(id: string, index: number) {
      const l = lanesNow(), title = l?.lanes.find((x) => x.id === id)?.title;
      if (l && title) write(moveLane(l, id, index, now.current.me, Date.now()), `${title} moved`);
    },
    add(title: string, color: Color | "", index?: number) {
      const l = lanesNow(), id = newLaneId(), w = l ? addLane(l, { id, title, color }, now.current.me, Date.now(), index) : [];
      if (w.length === 0) return null;
      write(w, `${title.replace(/\s+/g, " ").trim()} added`);
      return id;
    },
    remove(id: string) {
      const l = lanesNow(), title = l?.lanes.find((x) => x.id === id)?.title, to = l && takerOf(l, id, now.current.isFree);
      const w = l && to && removeLane(l, id, to.id, now.current.me, Date.now());
      if (w && to && title) write([w], removedText(title, now.current.cardsIn(id), to.title));
    },
    back(id: string) {
      const l = lanesNow(), w = l && bringLaneBack(l, id, now.current.me, Date.now());
      if (w) write([w], `${w.value.title} is back`);
    },
  }), [lanesNow, write]);
  return useMemo(() => (on ? {
    ...does, layout,
    removable: (id: string) => layout.lanes.length > 1 && isFree(id) && takerOf(layout, id, isFree) !== null,
  } : undefined), [on, does, layout, isFree]);
}
