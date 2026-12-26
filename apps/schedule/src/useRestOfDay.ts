// "Move the rest of the day" (Labs, `labsRestOfDay`): what the line above the grid, the panel and the grid's dashed blocks share.
// What may move and where it goes is in restOfDay.ts, the write in fitWrites.ts, its undo in undo.ts.
//
// The new times are worked out from the schedule as it is at each draw, never kept: a block moved by hand or a meeting that is moved
// shows in them at once. Only a press of Move writes, and only over the versions that were shown. No action, assistant or other app
// can press it: a view parameter opens the panel and says nothing about what is in it.
import { oneRead } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { askedNow } from "./about";
import { fitRange } from "./fitTasks";
import { write, type BlockRoom, type Change, type Written } from "./fitWrites";
import { takesTimeOf } from "./freeTime";
import { MINUTE, addDays, clock, dayKey, eventProblem, expandEvents, startOfDay, type Occurrence, type Person, type Span, type Stored } from "./model";
import { askedOf, type Replies } from "./RepliesView";
import { isOut } from "./replies";
import { DEFAULT_LATER, blockOfRunning, fixedToday, fromTomorrow, layOut, mineToday, moves, onNow, overrun, readRunning, type Fixed, type Later, type Mine, type Overrun, type Placed, type Running } from "./restOfDay";
import { DONE_KEY, handoffKey, readDone, withDone } from "./sentIn";
import { blocksOf } from "./taskBlocks";
import type { WorkHours } from "./workHours";

const STATUS = "focus.session.status.v1";
/** Focus is asked again this often while one of today's blocks is on or ahead, and Schedule is on screen. */
const LOOK_MS = MINUTE;
/** `storage.kv`: the line that was hidden last, with its day. It is not said again that day, on this device. */
const HIDDEN_KEY = "schedule:restOfDayHidden";

export interface RestArgs {
  on: boolean;
  /** Which schedule is open; null while it is opening. */
  place: string | null;
  /** Both rooms have been read. */
  ready: boolean;
  /** There is a room that stays on this device, and it can be written to. */
  canWrite: boolean;
  stored: Stored[];
  allMine: boolean;
  me: Person;
  turnout: Replies["turnout"];
  /** What the person has on in their other workspaces, as far as it is shown here (otherPlaces.ts). */
  away: readonly Fixed[];
  hours: WorkHours | undefined;
  now: number;
  hour12: boolean;
  /** Focus is installed and on. */
  focusHere: boolean;
  roomNow: () => BlockRoom | null;
  /** Today comes into view, in Week or Day. */
  onShow: () => void;
  onCannot: (why: string) => void;
  onWritten: (written: Written[], said: string) => void;
}

/** `rest`: time set aside that is still to come. `earlier`: that has passed, and may not have been used. `own`: other events of the person's alone. */
export type Group = "rest" | "earlier" | "own";
export interface Row {
  block: Mine;
  group: Group;
  /** Among those that move. */
  taken: boolean;
  placed: Placed | null;
  /** Where it ends up: its own time when it stays. */
  end: Span;
  /** It has no room left today. */
  short: boolean;
}

export interface RestOfDay {
  open: boolean;
  start: () => void;
  close: () => void;
  /** Focus goes on into the next block. */
  line: Overrun | null;
  hide: () => void;
  later: Later;
  setLater: (later: Later) => void;
  /** What is on now, when anything is. */
  on: Mine | null;
  rows: Row[];
  tick: (id: string, on: boolean) => void;
  /** What has no room today goes to the next open time, or stays. */
  rest: "next" | "stay";
  setRest: (rest: "next" | "stay") => void;
  /** There is an open time for it in the days ahead. */
  hasNext: boolean;
  moving: number;
  move: () => void;
  writing: boolean;
  note: string | null;
  /** The new times for the grid, under the ids of the events they are for, and where those are now. */
  ghosts: Occurrence[];
  was: ReadonlyMap<string, Span>;
}

const occurrenceId = (b: Mine): string => `${b.private ? "me:" : ""}${b.id}`;

/** The block Focus is running, read while it is of use. An answer for another schedule, or one that comes late, is dropped. */
function useRunning(place: string | null): Running | null {
  const [read, setRead] = useState<{ place: string; running: Running | null } | null>(null);
  useEffect(() => {
    if (place === null) return;
    let turn = 0;
    const stop = mini.activeInterval(() => {
      const mine = ++turn;
      oneRead(mini, STATUS, {}).then((r) => { if (mine === turn) setRead({ place, running: readRunning(r, Date.now()) }); }, () => { if (mine === turn) setRead(null); });
    }, LOOK_MS, { immediate: true, resume: "always" });
    return () => { turn = -1; stop(); };
  }, [place]);
  return read?.place === place ? read.running : null;
}

/** The line that was hidden last; undefined until that is known, so that it does not flash up. */
function useHidden(on: boolean): [string | null | undefined, (key: string) => void] {
  const [hidden, setHidden] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!on) return;
    let live = true;
    mini.cap<{ value?: unknown }>("storage.kv", "get", { key: HIDDEN_KEY })
      .then((r) => { if (live) setHidden(typeof r?.value === "string" ? r.value : null); }, () => { if (live) setHidden(null); });
    return () => { live = false; };
  }, [on]);
  return [hidden, (key) => {
    setHidden(key);
    mini.cap("storage.kv", "set", { key: HIDDEN_KEY, value: key }).catch(() => { /* hidden while Schedule is open */ });
  }];
}

export function useRestOfDay(a: RestArgs): RestOfDay {
  const { now, stored, allMine, me, hour12, hours } = a;
  const place = a.on && a.canWrite ? a.place : null;
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<Later | null>(null);
  const [ticks, setTicks] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [rest, setRest] = useState<"next" | "stay">("next");
  const [note, setNote] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [hidden, hideLine] = useHidden(place !== null);
  const busyNow = useRef(false), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const day = startOfDay(now), at = `${place ?? ""} ${dayKey(now)}`;
  const atNow = useRef(at);
  const reset = () => { setOpen(false); setChosen(null); setTicks(new Map()); setRest("next"); setNote(null); };
  // Another schedule, another day, or the switch off: nothing of the last one stays.
  useEffect(() => { if (atNow.current !== at) { atNow.current = at; reset(); } }, [at]);

  const mine = useMemo(() => (place === null ? [] : mineToday(stored, { allMine, me, now })), [place, stored, allMine, me.id, now]);
  const running = useRunning(a.focusHere && mine.some((b) => b.planned && b.end > now) ? place : null);
  const focusOn = running ? blockOfRunning(mine, running) : undefined;
  /** What Focus says is on, as `layOut` takes it. */
  const named = running ? focusOn?.id ?? null : undefined;
  /** The step that is enough for what Focus says, until the person chooses one: Focus may answer after the panel is open. */
  const late = running && overrun(mine, focusOn, running, now), later = chosen ?? late?.later ?? DEFAULT_LATER;

  const plan = useMemo(() => {
    if (!open) return { rows: [] as Row[], hasNext: false, on: null as Mine | null };
    const listed = mine.map((b) => ({ b, group: (!b.planned ? "own" : b.end > now || b.id === named ? "rest" : "earlier") as Group })).filter(({ b, group }) => group !== "own" || b.end > now);
    const going = listed.filter(({ b, group }) => ticks.get(b.id) ?? group === "rest").map(({ b }) => b), ids = new Set(going.map((b) => b.id));
    const takenIn = (range: Span) => expandEvents(stored, range).filter((o) => !ids.has(o.eventId) && (allMine || (takesTimeOf(o, me, me) && !isOut(a.turnout(askedOf(o))))));
    const placed = layOut({ blocks: going, fixed: fixedToday(takenIn({ start: day, end: addDays(day, 1) }), a.away, ids, now), now, later, on: named, hours });
    const short = placed.filter((p) => p.to === null).map((p) => p.block);
    const next = short.length === 0 ? new Map<string, Span>()
      : fromTomorrow({ blocks: short, busy: [...takenIn(fitRange(now, now)).map((o) => o.value), ...a.away], held: blocksOf(stored, allMine, day).filter((b) => !ids.has(b.id)).map((b) => b.value), now, hours });
    const rows = listed.map(({ b, group }): Row => {
      const p = placed.find((x) => x.block === b) ?? null;
      return { block: b, group, taken: ids.has(b.id), placed: p, end: p?.to ?? (p && rest === "next" ? next.get(b.id) : undefined) ?? { start: b.start, end: b.end }, short: p !== null && p.to === null };
    });
    return { rows, hasNext: next.size > 0, on: onNow(going, now, named) ?? null };
  }, [open, mine, stored, allMine, me.id, a.turnout, a.away, hours, ticks, later, rest, named, now]);
  const changed = plan.rows.filter((r) => r.taken && moves(r.block, r.end));

  const lineKey = late ? `${dayKey(now)} ${late.block?.id ?? ""} ${late.next.id}` : "";
  const start = () => { reset(); setOpen(true); a.onShow(); };
  const close = () => { if (!busyNow.current) reset(); };

  // The launcher, or Focus on the person's press, opens the panel. A restored window comes back with what it was opened with, so one
  // that was dealt with is remembered (sentIn.ts).
  const [asked, setAsked] = useState(false);
  const labOn = useRef(a.on);
  labOn.current = a.on;
  useEffect(() => {
    try {
      return mini.onViewParams(async (p, h) => {
        if (h?.resume || p?.restOfDay !== true || (p.at !== undefined && !askedNow(p.at, Date.now()))) return;
        if (h?.initial) {
          if (!labOn.current) return;
          const key = handoffKey(mini.view?.instance, p);
          const list = await mini.cap<{ value?: unknown }>("storage.kv", "get", { key: DONE_KEY }).then((r) => readDone(r?.value), (): string[] => []);
          if (list.includes(key)) return;
          mini.cap("storage.kv", "set", { key: DONE_KEY, value: withDone(list, key) }).catch(() => { /* opened once more after a restart */ });
        }
        setAsked(true);
      });
    } catch { return undefined; /* not hosted yet */ }
  }, []);
  useEffect(() => {
    if (!asked || a.place === null || !a.ready) return;
    setAsked(false);
    if (!a.on) a.onCannot("Move the rest of the day is off. Turn it on in Settings › Advanced › Labs, then try again.");
    else if (!a.canWrite) a.onCannot("Your Only me events are not open here, so nothing can be moved.");
    else start();
  }, [asked, a.place, a.ready, a.on, a.canWrite]);

  const move = async () => {
    const room = a.roomNow(), pressed = Date.now(), wanted = changed.length;
    if (busyNow.current || wanted === 0) return;
    if (!room) { setNote("Your Only me events are not available right now, so nothing was moved."); return; }
    // The page was asleep: these times are from before.
    if (changed.some((r) => !r.placed?.goesOn && r.end.start < pressed - 5 * MINUTE)) { setNote("Some of these times have passed. Choose again how much later it is."); return; }
    const changes = changed.flatMap((r): Change[] => {
      const entry = room.get(r.block.id);
      // Over what is on screen, and nothing newer.
      if (!entry || entry.pending || entry.value.start !== r.block.start || entry.value.end !== r.block.end) return [];
      const after = { ...entry.value, start: r.end.start, end: r.end.end };
      return eventProblem(after) !== null ? [] : [{ id: r.block.id, before: entry.value, after, ifSeq: entry.seq }];
    });
    busyNow.current = true;
    setWriting(true); setNote(null);
    const from = atNow.current;
    const { written, error } = await write(room, changes);
    busyNow.current = false;
    if (!alive.current) return;
    setWriting(false);
    if (atNow.current !== from) return;
    const n = written.length;
    if (n === 0) { setNote(error instanceof Error ? `Nothing was moved: ${error.message}` : "Nothing was moved, because it changed a moment ago. Look at the new times, then try again."); return; }
    // What is written is written: the same step again would move it twice.
    reset();
    const one = n === 1 ? changed.find((r) => r.block.id === written[0]?.id) : undefined;
    a.onWritten(written, one?.placed?.goesOn ? `“${one.block.title}” goes on until ${clock(one.end.end, hour12)}` : one ? `Moved “${one.block.title}”` : `Moved ${n} blocks`);
    if (n < wanted) a.onCannot(`${wanted - n} of ${wanted} blocks could not be moved, because ${wanted - n === 1 ? "it" : "they"} changed a moment ago.`);
  };

  const ghosts = useMemo(() => changed.flatMap((r): Occurrence[] => {
    const s = stored.find((x) => x.id === r.block.id && x.private === r.block.private);
    return s ? [{ id: occurrenceId(r.block), eventId: s.id, value: { ...s.value, start: r.end.start, end: r.end.end }, day: dayKey(r.end.start), repeating: false, private: s.private, readOnly: true }] : [];
  }), [plan, stored]);
  const was = useMemo(() => new Map(changed.map((r) => [occurrenceId(r.block), { start: r.block.start, end: r.block.end }] as const)), [plan]);

  return {
    open, start, close, line: place !== null && a.ready && !open && late && hidden !== undefined && hidden !== lineKey ? late : null, hide: () => hideLine(lineKey),
    later, setLater: (next) => { setChosen(next); setNote(null); }, on: plan.on, rows: plan.rows,
    tick: (id, on) => { setNote(null); setTicks((m) => new Map(m).set(id, on)); },
    rest, setRest, hasNext: plan.hasNext, moving: changed.length, move: () => void move(), writing, note, ghosts, was,
  };
}
