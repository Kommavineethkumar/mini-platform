// The timeline of a session, live (cardDays.ts): the cards on it as the room and the Board say now, and what can be done with them. Each
// change is written where that date is kept (the action item, or the card's own days in the room), so it shows everywhere that says it, and
// one press of Undo takes it back. The last day of a Board task and who has it are shown here and changed on the Board.
import { createContext } from "preact";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { motionLevel } from "@mini/kit";
import { actionId, ownerChoices } from "./actionItems";
import type { CardTasks } from "./CardTask";
import { oneLine, type Board, type CardView, type Entry, type Item, type Person } from "./model";
import type { Room } from "./rooms";
import { newWhen, reach, coloursOf, rowsOf, spanWords, whensOf, type Row, type Span } from "./cardDays";
import { whenId, type When } from "./timelineItems";
import type { Removed } from "./undo";
import { dayOf } from "./whoWhen";

export const DATES_FAILED = "The dates were not saved";
export const TOOK_BACK = "The dates are back as they were";
export const CHANGED_SINCE = "Someone changed this card's dates since, so they stay as they are.";
/** How long the name of someone who moved a card stays on it. */
const MOVED_MS = 2600;

export interface Change { start?: string | null; end?: string | null; who?: Person | null }
export interface TimelineArgs {
  room: Room<Item> | null; entries: readonly Entry<Item>[]; board: Board; me: Person; here: readonly Person[]; hues: ReadonlyMap<string, number>;
  readonly: boolean; tasks: CardTasks;
  /** While names are off, nothing says who just changed a card. */
  namesOff?: boolean;
  track<T>(p: Promise<T>): Promise<T>; failed(what: string): (e: unknown) => void;
  offerUndo(room: Room<Item>, removed: Removed<Item>): () => boolean; dropUndo(): void;
  said(text: string): void; tell(text: string): void;
}
export interface TimelineHere {
  rows: readonly Row[]; of(card: string): Row | undefined;
  /** The cards of the board that are not on it, by lane. */
  rest: readonly { title: string; id: string; cards: readonly CardView[] }[];
  today: string; me: Person; hues: ReadonlyMap<string, number>; readonly: boolean;
  /** Whether its last day and who has it can be changed here: a Board task keeps both. */
  canEnd(row: Row): boolean;
  change(row: Row, to: Change): void;
  add(cards: readonly string[]): void;
  takeOff(row: Row): void;
  /** Who it can be given to, with the one who has it. */
  people(row: Row): Person[];
  /** Who just moved a card, for the ones that came from somebody else. */
  moved: ReadonlyMap<string, Person>;
  openTask(task: string): void;
}

const Here = createContext<{ row(card: string): Row | undefined; readonly: boolean; show(card: string): void; add(card: string): void } | null>(null);
export const TimelineProvider = Here.Provider;
export const useTimelineHere = () => useContext(Here);

const sayDay = (): string => dayOf(Date.now());
/** Today, still right after midnight. */
function useToday(): string {
  const [today, setToday] = useState(sayDay);
  useEffect(() => {
    const t = setInterval(() => setToday(sayDay()), 60_000);
    return () => clearInterval(t);
  }, []);
  return today;
}

// Recent names are passive, local presentation receipts for a currently visible dated card, not retained room history.
function useRecentTimelineMoves(room: Room<Item> | null, me: string, namesOff: boolean, about: readonly Entry<Item>[], byCard: ReadonlyMap<string, Row>): ReadonlyMap<string, Person> {
  const allowed = !namesOff && motionLevel() === "full";
  const owner = useMemo(() => ({ room, me, allowed }), [room, me, allowed]);
  type Receipt = { by: Person; at: number; timer: ReturnType<typeof setTimeout> };
  type Visit = { owner: typeof owner; seen: Map<string, number> | null; receipts: Map<string, Receipt> };
  const live = useRef<Visit | null>(null);
  const [paint, setPaint] = useState<{ owner: typeof owner; receipts: ReadonlyMap<string, Receipt> } | null>(null);
  const visible = useMemo(() => new Map([...whensOf(about)].filter(([id]) => Boolean(byCard.get(id)?.by))), [about, byCard]);

  // Retire the lifetime before another room, viewer or Names Off visit can display or expire its receipts.
  useLayoutEffect(() => {
    const visit: Visit = { owner, seen: null, receipts: new Map() };
    live.current = visit;
    setPaint(null);
    return () => {
      if (live.current === visit) live.current = null;
      for (const receipt of visit.receipts.values()) clearTimeout(receipt.timer);
      visit.receipts.clear();
    };
  }, [owner]);
  useLayoutEffect(() => {
    const visit = live.current;
    if (!visit || visit.owner !== owner) return;
    const before = visit.seen;
    visit.seen = new Map([...visible].map(([id, w]) => [id, w.at]));
    const publish = () => {
      if (live.current === visit) setPaint({ owner, receipts: new Map(visit.receipts) });
    };
    let changed = false;
    // A newer revision, a departed card or one that is no longer shown by name retires its old caption.
    for (const [id, receipt] of visit.receipts) {
      if (visible.get(id)?.at === receipt.at) continue;
      clearTimeout(receipt.timer);
      visit.receipts.delete(id);
      changed = true;
    }
    if (room && allowed && before) {
      for (const [id, w] of visible) {
        // Only compare two observed, visible versions of the same card. A newly revealed card is not a move.
        if (!before.has(id) || before.get(id) === w.at || w.by.id === me) continue;
        const receipt: Receipt = { by: w.by, at: w.at, timer: setTimeout(() => {
          if (live.current !== visit || visit.receipts.get(id) !== receipt) return;
          visit.receipts.delete(id);
          publish();
        }, MOVED_MS) };
        visit.receipts.set(id, receipt);
        changed = true;
      }
    }
    // Unrelated room updates don't cancel an earlier card's independent expiry.
    if (changed) publish();
  }, [owner, visible, room, allowed, me]);
  const output = new Map<string, Person>();
  if (allowed && paint?.owner === owner) {
    for (const [id, r] of paint.receipts) if (visible.get(id)?.at === r.at) output.set(id, r.by);
  }
  return output;
}

export function useTimeline(o: TimelineArgs): TimelineHere {
  const { room, entries, board, me, here, tasks, readonly } = o;
  const today = useToday();
  const writers = useMemo(() => {
    const out = new Map<string, Person>();
    for (const l of board.lanes) for (const c of l.cards) if (c.card.by) out.set(c.card.by.id, { id: c.card.by.id, name: c.card.by.name });
    return [...out.values()];
  }, [board]);
  const people = useMemo(() => [me, ...here, ...writers], [me, here, writers]);
  // The room's own changes that say something about dates; a vote or a new letter on a card draws no row again.
  const about = useMemo(() => entries.filter((e) => e.value.t === "when" || e.value.t === "todo"), [entries]);
  const rows = useMemo(() => rowsOf(about, board.lanes, { task: tasks.task, stands: (card) => tasks.shown.get(card)?.standing }, people, today), [about, board, tasks, people, today]);

  const byCard = useMemo(() => new Map(rows.map((r) => [r.card, r] as const)), [rows]);
  const rest = useMemo(() => board.lanes.map((l) => ({ id: l.lane.id, title: l.lane.title, cards: l.cards.filter((c) => !byCard.has(c.id)) })).filter((l) => l.cards.length > 0), [board, byCard]);

  const moved = useRecentTimelineMoves(room, me.id, Boolean(o.namesOff), about, byCard);
  const now = useRef({ ...o, byCard, people });
  now.current = { ...o, byCard, people };

  const canEnd = useCallback((r: Row) => !readonly && r.keeper !== "task", [readonly]);

  const api = useMemo(() => {
    /** Writes a card's dates where each is kept. */
    const write = async (r: Room<Item>, row: Row, to: Span & { who: Person | null }): Promise<void> => {
      const { me: self } = now.current, card = row.card, had = r.get(whenId(card))?.value, item = r.get(actionId(card))?.value;
      const mine = row.keeper === "here", ends = to.end !== row.end, whose = (to.who?.id ?? "") !== (row.who?.id ?? "") || (to.who?.name ?? "") !== (row.who?.name ?? "");
      if (item?.t === "todo" && row.keeper === "action" && (ends || whose)) await r.update(actionId(card), { ...item, ...(ends ? { due: to.end } : {}), ...(whose ? { owner: to.who } : {}) });
      // The last day of a card with a task or an action item is theirs alone, so none is kept here beside it.
      if (mine || to.start !== row.start || had?.t === "when") {
        const late = to.start !== null && to.end !== null && to.start > to.end;
        await r.update(whenId(card), { t: "when", card, start: late ? to.end : to.start, end: mine ? to.end : null, who: mine ? to.who : null, by: { id: self.id, name: self.name }, at: Date.now() });
      }
    };
    const change = (row: Row, to: Change): void => {
      const r = now.current.room, next = { start: row.start, end: row.end, who: row.who, ...to };
      if (!r || now.current.readonly) return;
      const words = "who" in to ? (next.who ? `${next.who.id === now.current.me.id ? "You have" : `${next.who.name} has`} it now` : "No one has it now") : reach(next) ? `Set to ${spanWords(next)}` : "Its dates are cleared";
      const offered = now.current.offerUndo(r, {
        text: words, items: [], said: true, of: row.card, failed: "The dates were not put back",
        restore: async () => {
          const is = now.current.byCard.get(row.card);
          if (!is || is.start !== next.start || is.end !== next.end || (is.who?.name ?? "") !== (next.who?.name ?? "")) { now.current.tell(CHANGED_SINCE); return false; }
          await write(r, is, { start: row.start, end: row.end, who: row.who });
          now.current.said(TOOK_BACK);
          return true;
        },
      });
      now.current.track(write(r, row, next)).then(() => now.current.said(`${oneLine(row.text, 60)}. ${words}`), (e: unknown) => { if (offered()) now.current.dropUndo(); now.current.failed(DATES_FAILED)(e); });
    };
    const add = (cards: readonly string[]): void => {
      const r = now.current.room, { me: self } = now.current;
      if (!r || now.current.readonly) return;
      const at = Date.now(), all = now.current.people;
      const put = cards.flatMap((id): { id: string; value: When; was: Item | undefined }[] => {
        const c = r.get(id)?.value, was = r.get(whenId(id))?.value;
        if (c?.t !== "card" || (was?.t === "when" && !was.off)) return [];
        const value = was?.t === "when" ? { t: "when" as const, card: id, start: was.start, end: was.end, who: was.who, by: { id: self.id, name: self.name }, at } : newWhen(id, c, all, { id: self.id, name: self.name }, at);
        return [{ id: whenId(id), value, was }];
      });
      if (!put.length) return;
      const text = put.length === 1 ? "On the timeline" : `${put.length} cards are on the timeline`;
      const offered = now.current.offerUndo(r, { text, items: [], said: true, failed: "The timeline was not put back", restore: async () => {
        // One that somebody has given a date since stays.
        const still = put.filter((p) => { const v = r.get(p.id)?.value; return v?.t === "when" && v.at === at; });
        if (!still.length) { now.current.tell(CHANGED_SINCE); return false; }
        await r.batch(still.map((p) => (p.was ? { op: "set" as const, id: p.id, value: p.was } : { op: "del" as const, id: p.id })));
        return true;
      } });
      now.current.track(r.batch(put.map((p) => ({ op: "set" as const, id: p.id, value: p.value })))).then(() => now.current.said(text), (e: unknown) => { if (offered()) now.current.dropUndo(); now.current.failed("The timeline was not saved")(e); });
    };
    const takeOff = (row: Row): void => {
      const r = now.current.room, { me: self } = now.current, id = whenId(row.card), was = r?.get(id)?.value;
      if (!r || now.current.readonly) return;
      const at = Date.now(), kept = was?.t === "when" ? was : null;
      const offered = now.current.offerUndo(r, { text: "Taken off the timeline", items: [], said: true, of: row.card, failed: "The timeline was not put back", restore: async () => {
        const v = r.get(id)?.value;
        if (v !== undefined && !(v.t === "when" && v.at === at)) { now.current.tell(CHANGED_SINCE); return false; }
        if (kept) await r.update(id, kept); else await r.remove(id);
        return true;
      } });
      // One with a task or an action item would come back by itself: that it was taken off is kept.
      const gone = row.keeper === "here" ? r.remove(id) : r.update(id, { t: "when", card: row.card, start: row.start, end: null, who: null, off: true, by: { id: self.id, name: self.name }, at }).then(() => undefined);
      now.current.track(gone).then(() => now.current.said("Taken off the timeline"), (e: unknown) => { if (offered()) now.current.dropUndo(); now.current.failed("The timeline was not saved")(e); });
    };
    return { change, add, takeOff };
  }, []);

  const peopleFor = useCallback((row: Row): Person[] => {
    const all = ownerChoices(me, here, writers, 40), has = row.who;
    return has && !all.some((p) => p.id === has.id) ? [...all, has] : all;
  }, [me, here, writers]);
  const colours = useMemo(() => coloursOf(rows, o.hues), [rows, o.hues]);

  return { rows, of: (card) => byCard.get(card), rest, today, me, hues: colours, readonly, canEnd, ...api, people: peopleFor, moved, openTask: tasks.open };
}
