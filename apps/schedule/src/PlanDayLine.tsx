// "Plan today in one pass" (Labs, `labsPlanDay`, planDay.ts): the calm line above the calendar, the plan it opens, and the
// blocks it adds. A plan is written once, as Only me events, in the room the River's planned blocks go to, and one Undo takes
// back exactly those that are still as they were written. No event that was already there is ever changed.
import { mini, type CollabRoom } from "@mini/sdk";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton } from "@mini/kit";
import { plannedTasks } from "./about";
import { shortLength, workDay } from "./lengths";
import { MINUTE, addDays, dayKey, eventProblem, expandEvents, isWeekend, startOfDay, type Person, type ScheduleEvent, type Stored } from "./model";
import type { OverlayClient } from "./overlays";
import { PlanDayDialog } from "./PlanDayDialog";
import { BOARD, blockId, blocks, dayName, freeIn, keyOf, nextPlanDay, planEvent, roomsOf, takenBy, isWholeDay, things as thingsWord, thingsFor, type Before, type PlanBlock } from "./planDay";
import { withItems, withoutEvents, type PlanBook, type PlanItem } from "./planRecord";
import { readSources, type PlanRead } from "./planSources";
import { askedOf, type Replies } from "./RepliesView";
import { isOut } from "./replies";
import { PLANNED_NOTE } from "./river";
import type { PlanBookState } from "./usePlanBook";

type Room = CollabRoom<ScheduleEvent, never>;
/** What was just added: the event and the version that was written. */
interface Added { day: number; room: Room; events: { id: string; seq: number }[] }

/** How often the apps are asked again while Schedule is in view, like its other dates from other apps. */
const REFRESH_MS = 5 * 60_000;

export interface PlanDayProps {
  stored: Stored[];
  me: Person;
  /** A local schedule: every event on it is this person's, whatever name its host has. */
  allMine: boolean;
  /** Who said what about an event (replies.ts): one this person is not coming to does not take their time. */
  turnout: Replies["turnout"];
  /** Others in this shared schedule see when this person is busy with their Only me events (busy.ts). */
  othersSeeBusy?: boolean;
  now: number;
  hour12: boolean;
  /** Both rooms have been read, so an open time is one. */
  ready: boolean;
  /** Where a block is written now, and null when nothing can be kept for this person alone. */
  roomNow: () => Room | null;
  roomKind: "private" | "own";
  /** The calendar shows today in Week, Day or Agenda: the line may stand above it. */
  lineHere: boolean;
  /** The board in front is a personal one, and the project it is for when it is a project's. */
  personal: boolean;
  project: string | undefined;
  client: OverlayClient;
  plan: PlanBookState;
  /** Goes up each time the person asks for the plan from the menu or the keyboard. */
  asked: number;
  /** Whether this has its line up (or may in a moment), so no other line stands beside it. */
  onLine: (speaks: boolean) => void;
}

const eventOf = (stored: Stored[], i: PlanItem): Stored | undefined => stored.find((s) => s.id === i.event && s.private === (i.room === "private"));

/** What the plans so far say of each thing, with where its block is on the calendar now. */
function beforeOf(book: PlanBook, stored: Stored[]): Before[] {
  return book.plans.flatMap((p) => p.items.map((i): Before => {
    const e = eventOf(stored, i);
    return { key: keyOf(i), day: p.day, minutes: Math.round((i.end - i.start) / MINUTE), ...(e ? { block: { start: e.value.start, end: e.value.end } } : {}) };
  }));
}

export function PlanDay({ stored, me, allMine, turnout, othersSeeBusy = false, now, hour12, ready, roomNow, roomKind, lineHere, personal, project, client, plan, asked, onLine }: PlanDayProps) {
  const [read, setRead] = useState<PlanRead | null>(null);
  const [open, setOpen] = useState<{ day: number; read: boolean } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<Added | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const turn = useRef(0);
  const refresh = async () => {
    const mine = ++turn.current;
    const got = await readSources(client, { now: Date.now(), personal });
    if (!alive.current || turn.current !== mine) return false;
    setRead(got);
    return true;
  };
  const again = useRef(refresh);
  again.current = refresh;
  // Asked at once and now and then, and again when Schedule comes back into view: a task finished a moment ago is not offered.
  useEffect(() => mini.activeInterval(() => void again.current(), REFRESH_MS, { immediate: true }), []);
  useEffect(() => { try { return mini.on("visibility", (v) => { if (v) void again.current(); }); } catch { return undefined; } }, []);

  const book = plan.book;
  const today = startOfDay(now);
  const before = useMemo(() => (book ? beforeOf(book, stored) : []), [book, stored]);
  /** Tasks with time set aside for them already, from Board or from the River. */
  const booked = useMemo(() => plannedTasks(stored, BOARD, now), [stored, now]);
  const bookedNow = useRef(booked);
  bookedNow.current = booked;
  /** A block the River made before events said what they are for is only named after its task. */
  const inRiver = useMemo(() => new Set(stored.filter((s) => s.value.notes === PLANNED_NOTE && !s.value.about && s.value.end > now).map((s) => s.value.title)), [stored, now]);
  const onDay = (day: number) => {
    const all = expandEvents(stored, { start: day, end: addDays(day, 1) });
    const taken = takenBy(all, allMine ? null : me, (o) => isOut(turnout(askedOf(o))));
    return { taken, events: [...taken, ...all.filter((o) => isWholeDay(o.value))], rooms: roomsOf(taken.map((o) => o.value), day, now) };
  };
  const thingsOn = (day: number, from: PlanRead) =>
    thingsFor({ board: from.board, notes: from.notes, day: dayKey(day), personal, before, booked, now }).filter((t) => t.source !== "board" || !inRiver.has(t.title.slice(0, 120)));
  const plannedOn = (day: number): boolean => !!book?.plans.find((p) => p.day === dayKey(day))?.items.some((i) => eventOf(stored, i));

  // Today, while there is time left on it; else the next working day.
  const next = nextPlanDay(today);
  const roomToday = useMemo(() => onDay(today).rooms, [stored, me.id, me.name, allMine, turnout, today, now]);
  const target = roomToday.length > 0 ? today : next;
  const settled = ready && read !== null && book !== null;
  const offer = (() => {
    if (!settled || !lineHere || plannedOn(target) || book.hidden === dayKey(today)) return null;
    const list = thingsOn(target, read);
    // A weekend is only brought up for what is due on it, not for work that is under way.
    if (list.length === 0 || (isWeekend(today) && !list.some((t) => t.due === dayKey(target)))) return null;
    const free = freeIn(target === today ? roomToday : onDay(target).rooms);
    return { count: list.length, free };
  })();
  const receipt = added !== null || said !== null;
  const speaks = receipt || offer !== null || (lineHere && !settled);
  useLayoutEffect(() => { onLine(speaks); }, [speaks]);
  useEffect(() => () => onLine(false), []);
  // Words about a press give way to the next thing there is to say.
  useEffect(() => { if (said && offer) { const t = setTimeout(() => setSaid(null), 8000); return () => clearTimeout(t); } return undefined; }, [said, offer !== null]);

  const show = (day: number) => {
    setNote(null);
    setSaid(null);
    setOpen({ day, read: false });
    // Read again on opening: a plan is made from what is open now.
    void Promise.all([again.current(), plan.fresh()]).finally(() => { if (alive.current) setOpen((o) => (o?.day === day ? { day, read: true } : o)); });
  };
  const showNow = useRef(show);
  showNow.current = show;
  const last = useRef(asked);
  // Asked for while the day is on, today is what is meant, even when it turns out to be full.
  useEffect(() => { if (asked !== last.current) { last.current = asked; showNow.current(now < workDay(today).to ? today : target); } }, [asked]);
  // The day turned while the plan was open: what it was for has passed.
  useEffect(() => {
    if (!open || open.day >= today) return;
    showNow.current(today);
    setNote("It is a new day, so this is the plan for today.");
  }, [today, open?.day]);

  const line = useRef<HTMLElement>(null);
  const refocus = useRef(false);
  useLayoutEffect(() => {
    if (!refocus.current || busy || open) return;
    refocus.current = false;
    (line.current?.querySelector<HTMLElement>("button") ?? line.current)?.focus({ preventScroll: true });
  });

  const writing = useRef(false);
  const once = async (run: () => Promise<void>) => {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    try { await run(); }
    finally { writing.current = false; if (alive.current) setBusy(false); }
  };
  const add = (day: number, wanted: PlanBlock[]) => void once(async () => {
    setNote(null);
    const room = roomNow();
    if (!room) { setNote("Your Only me events are not available right now, so nothing was added."); return; }
    // Another window, or Board, may have planned the same things since this one opened. What is on the calendar is not added again.
    const fresh = await plan.fresh();
    const key = dayKey(day);
    const has = (id: string) => room.get(id) !== undefined;
    const twice = wanted.some((b) => b.parts.some((x) => {
      if (x.thing.source === "board" && bookedNow.current.has(x.thing.id)) return true;
      const first = room.get(blockId(key, x.thing.key, () => false));
      return (first && first.value.end > Date.now()) || fresh.plans.some((p) => p.items.some((i) => keyOf(i) === x.thing.key && (room.get(i.event)?.value.end ?? 0) > Date.now()));
    }));
    if (!alive.current || roomNow() !== room) return;
    if (twice) { setNote("Some of this was planned somewhere else a moment ago. This is what is left."); return; }
    const ops = wanted.map((b) => ({ b, id: blockId(key, b.parts[0].thing.key, has), value: planEvent(b, me) }));
    const problem = ops.map((o) => eventProblem(o.value)).find((x) => x !== null);
    if (problem) { setNote(problem); return; }
    const seqs = new Map<string, number>();
    let failed: unknown;
    try { await room.batch(ops.map((o) => ({ op: "set" as const, id: o.id, value: o.value, ifSeq: 0 })), { onApplied: (i, seq) => { const o = ops[i]; if (o) seqs.set(o.id, seq); } }); }
    catch (e) { failed = e; }
    // What is on the calendar now is what was added, whatever the answer said.
    const done = ops.filter((o) => { const e = room.get(o.id); return e !== undefined && !e.pending && (failed === undefined || seqs.has(o.id)); });
    if (done.length > 0) {
      const items = done.flatMap(({ b, id }) => b.parts.map((x): PlanItem => ({
        event: id, room: roomKind, source: x.thing.source, id: x.thing.id, title: x.thing.title, start: x.start, end: x.end, open: x.thing.open,
        ...(x.thing.source === "board" && project ? { project } : {}), ...(x.thing.carried !== undefined ? { carried: true as const } : {}),
      })));
      await plan.change((b) => withItems(b, key, items, dayKey(Date.now())));
    }
    if (!alive.current) return;
    if (failed !== undefined || done.length < ops.length) {
      setNote(`${done.length === 0 ? "Nothing was added" : `${done.length} of ${blocks(ops.length)} ${done.length === 1 ? "was" : "were"} added`}: ${failed instanceof Error ? failed.message : "the rest could not be saved."}`);
      if (done.length === 0) return;
    }
    setAdded({ day, room, events: done.map((o) => ({ id: o.id, seq: seqs.get(o.id) ?? room.get(o.id)?.seq ?? 0 })) });
    if (failed === undefined) { refocus.current = true; setOpen(null); }
  });
  const undo = (a: Added) => void once(async () => {
    const room = roomNow();
    if (room !== a.room) { setAdded(null); setSaid("This schedule changed, so the blocks were left as they are."); return; }
    const mine = a.events.filter((e) => room.get(e.id)?.seq === e.seq);
    const changed = a.events.filter((e) => { const at = room.get(e.id); return at !== undefined && at.seq !== e.seq; }).length;
    refocus.current = true;
    try { if (mine.length > 0) await room.batch(mine.map((e) => ({ op: "del" as const, id: e.id, ifSeq: e.seq }))); }
    catch (e) { if (alive.current) setSaid(`The blocks could not be taken back: ${e instanceof Error ? e.message : String(e)}`); return; }
    await plan.change((b) => withoutEvents(b, new Set(mine.map((e) => e.id))));
    if (!alive.current) return;
    setAdded(null);
    const rest = changed === 1 ? "1 block changed since and was left as it is." : `${changed} blocks changed since and were left as they are.`;
    setSaid([mine.length > 0 ? `Took ${blocks(mine.length)} back.` : changed === 0 ? "Those blocks are already gone." : "", changed > 0 ? rest : ""].filter(Boolean).join(" "));
  });

  const name = dayName(target, now);
  const shown = open?.read && settled ? onDay(open.day) : null;
  return <>
    {(receipt || offer) && (
      <section ref={line} class="hold-line plan-line" aria-label="Plan" tabIndex={-1}>
        <Icon name={added ? "lock" : "sun"} size={13} />
        <span class="hold-said">
          <span role="status">{said ?? (added ? `Added ${blocks(added.events.length)} to ${dayName(added.day, now)}. ${othersSeeBusy ? "Others here see only that you are busy then." : "Only you see them."}` : null)}</span>
          {!receipt && offer && <span>{thingsWord(offer.count)} for {name}, {offer.free > 0 ? `${shortLength(offer.free)} free` : "no free time"}</span>}
        </span>
        {added ? <>
          <Button key="undo" size="sm" disabled={busy} onClick={() => undo(added)}>{busy ? "Undoing…" : "Undo"}</Button>
          <Button key="done" size="sm" kind="ghost" disabled={busy} onClick={() => { setSaid(null); setAdded(null); }}>Done</Button>
        </> : offer ? <>
          <Button key="plan" size="sm" haspopup="dialog" onClick={() => show(target)}>{`Plan ${name}`}</Button>
          <span class="grow" />
          <IconButton key="hide" icon="x" size={13} label="Hide this for today" onClick={() => { setSaid(null); void plan.change((b) => ({ ...b, hidden: dayKey(today) })); }} />
        </> : <Button key="ok" size="sm" kind="ghost" onClick={() => setSaid(null)}>Done</Button>}
      </section>
    )}
    {open && (
      <PlanDayDialog key={open.day} day={open.day} now={now} hour12={hour12} things={shown && read ? thingsOn(open.day, read) : null} rooms={shown?.rooms ?? onDay(open.day).rooms}
        events={shown?.events ?? []} silent={read?.silent ?? []} denied={read?.denied === true} planned={plannedOn(open.day)} othersSeeBusy={othersSeeBusy} note={note} busy={busy}
        onAdd={(wanted) => add(open.day, wanted)} onRetry={() => show(open.day)} other={open.day === today ? { name: dayName(next, now), go: () => show(next) } : undefined}
        onClose={() => { if (!writing.current) setOpen(null); }} />
    )}
  </>;
}
