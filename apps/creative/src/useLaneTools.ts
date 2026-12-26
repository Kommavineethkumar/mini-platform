// What people do to a session's lanes, each as one step with its own Undo: another name, colour or place, a new lane, one taken
// off and one brought back. What is written is worked out in laneItems.ts.
import { useCallback, useMemo, useRef } from "preact/hooks";
import type { Room } from "./rooms";
import { addLane, bringLaneBack, changeLane, laneEntryId, layoutOf, moveLane, newLaneId, removeLane, takerOf, type Color, type LaneItem, type LaneWrite, type Layout } from "./laneItems";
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

const same = (a: Item | undefined, b: LaneItem): boolean =>
  a?.t === "lane" && a.title === b.title && a.color === b.color && a.pos === b.pos && a.gone === b.gone;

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

  const write = useCallback((writes: readonly LaneWrite[], text: string | null) => {
    const r = now.current.room;
    if (!r || r.readOnly || writes.length === 0) return;
    const was = writes.map((w) => ({ ...w, old: r.get(w.id)?.value }));
    const shown = text === null ? null : offerUndo(r, {
      text, items: [], failed: "The lanes were not put back",
      restore: async () => {
        const mine = was.filter((w) => same(r.get(w.id)?.value, w.value));
        if (mine.length === 0) { now.current.notice(LANE_PASSED); return false; }
        const at = Date.now();
        await r.batch(mine.map(({ id, value, old }) => {
          if (old?.t === "lane") return { op: "set" as const, id, value: { ...old, by: now.current.me, at } };
          // A lane that is new goes; one that holds cards by now is taken off as any other, so they stay in sight.
          const lane = id.slice(laneEntryId("").length), layoutHere = layoutOf(r.entries(), now.current.kind);
          const to = value.gone === "" && now.current.cardsIn(lane) > 0 && lane.startsWith("own-") ? takerOf(layoutHere, lane, now.current.isFree) : null;
          return to ? { op: "set" as const, id, value: { ...value, gone: to.id, by: now.current.me, at } } : { op: "del" as const, id };
        }));
        now.current.said("The lanes are as they were.");
        return true;
      },
    });
    track(r.batch(writes.map((w) => ({ op: "set" as const, id: w.id, value: w.value })))).catch((e: unknown) => {
      if (shown?.()) dropUndo();
      failed(LANE_FAILED)(e);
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
