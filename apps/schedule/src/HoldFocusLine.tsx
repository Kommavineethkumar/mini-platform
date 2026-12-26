// "Hold focus time" (Labs, holdFocus.ts): one calm line above Week and Day. It says how many open stretches the week has,
// offers one, and a press writes it as an Only me block, in the room the River's planned blocks go to. The undo is the River's
// too: it takes the block back only while it is exactly as it was written.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import type { CollabRoom } from "@mini/sdk";
import { Button, Icon, MenuItem, Popover } from "@mini/kit";
import { FOCUS_LISTED, FOCUS_TITLE, bestStretch, focusBlock, focusStretches, holdLabel, stretchesSaid } from "./holdFocus";
import { addDays, eventProblem, expandEvents, rangeLabel, startOfDay, weekDays, type Person, type ScheduleEvent, type Span, type Stored, type WeekStart } from "./model";
import { keptSpans, type KeptTime } from "./kept";
import type { WorkHours } from "./workHours";

type Room = CollabRoom<ScheduleEvent, never>;
interface Held { id: string; seq: number; when: string; room: Room }

const LIST_WIDTH = 240;
const NONE: readonly KeptTime[] = [];

export interface HoldFocusProps {
  stored: Stored[];
  /** The first day shown, and whether it is the only one. */
  day: number;
  oneDay: boolean;
  weekStart: WeekStart;
  me: Person;
  /** A local schedule: every event on it is this person's, whatever name its host has. */
  allMine: boolean;
  /** Others in this shared schedule see when this person is busy with their Only me events (busy.ts). */
  othersSeeBusy?: boolean;
  now: number;
  hour12: boolean;
  /** Where a held block is written now: the Only me room, or the schedule itself when it is a local one. Null when neither is open. */
  roomNow: () => Room | null;
  /** Another line has the place above the grid. This one gives way, unless it has something to say about its own last press. */
  quiet?: boolean;
  /** That line, when it is drawn in this place. */
  instead?: ComponentChildren;
  /** The person's own working hours (workHours.ts). */
  hours?: WorkHours | undefined;
  /** The times the team keeps free of meetings (kept.ts): focus time goes there first. */
  kept?: readonly KeptTime[];
  /** The way to the events of the week and back (travel.ts). */
  also?: readonly Span[];
}

export function HoldFocusLine({ stored, day, oneDay, weekStart, me, allMine, othersSeeBusy, now, hour12, roomNow, quiet, instead, hours, kept = NONE, also = [] }: HoldFocusProps) {
  const [held, setHeld] = useState<Held | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [listAt, setListAt] = useState<{ x: number; y: number } | null>(null);
  const writing = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // A press replaces the buttons it was made with: focus goes to the first of the new ones, never to nothing.
  const line = useRef<HTMLElement>(null);
  const refocus = useRef(false);
  useLayoutEffect(() => {
    if (busy || !refocus.current) return;
    refocus.current = false;
    // Someone who has moved on to another control since keeps their place.
    const at = document.activeElement;
    if (at && at !== document.body && !line.current?.contains(at)) return;
    (line.current?.querySelector<HTMLElement>("button") ?? line.current)?.focus({ preventScroll: true });
  });

  const week = useMemo(() => weekDays(day, weekStart), [day, weekStart]);
  const weekEnd = addDays(week[week.length - 1] ?? day, 1);
  const occurrences = useMemo(() => expandEvents(stored, { start: week[0] ?? day, end: weekEnd }), [stored, week]);
  const free = useMemo(() => keptSpans(kept, { start: week[0] ?? day, end: weekEnd }), [kept, week]);
  const all = focusStretches(occurrences, week, allMine ? null : me, now, hours, free, also);
  const best = bestStretch(all, oneDay ? day : null);
  const today = startOfDay(now);
  // Words about the last press belong to the week it was made in.
  useEffect(() => setNote(null), [week[0]]);

  /** One write at a time; what came of it is drawn at once, and nothing is said once the line is gone (the lab was switched off, or another schedule opened). */
  const write = async (run: () => Promise<{ held: Held | null; note?: string }>, failed: string) => {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setNote(null);
    let after: Awaited<ReturnType<typeof run>> | null = null;
    let problem: string | null = null;
    try { after = await run(); }
    catch (e) { problem = `${failed}: ${e instanceof Error ? e.message : String(e)}`; }
    writing.current = false;
    if (!alive.current) return;
    refocus.current = true;
    setBusy(false);
    if (after) setHeld(after.held);
    setNote(problem ?? after?.note ?? null);
  };
  const hold = (span: Span) => void write(async () => {
    const room = roomNow();
    const value = focusBlock(me, span);
    if (!room) return { held: null, note: "Your Only me events are not available right now, so nothing was held." };
    const problem = eventProblem(value);
    if (problem) return { held: null, note: problem };
    const id = crypto.randomUUID();
    const saved = await room.update(id, value);
    return { held: { id, seq: saved.seq, when: holdLabel(span, hour12), room } };
  }, "The time could not be held");
  const undo = (h: Held) => void write(async () => {
    const current = roomNow() === h.room ? h.room.get(h.id) : undefined;
    if (!current) return { held: null, note: "That block is already gone." };
    if (current.seq !== h.seq) return { held: null, note: "That block changed after you held it, so it was left as it is. Open it to delete it." };
    await h.room.remove(h.id, { ifSeq: h.seq });
    return { held: null, note: `Took “${FOCUS_TITLE}” back off, ${h.when}.` };
  }, "The block could not be taken back");

  if (quiet && !held && !note) return <>{instead}</>;
  // A week that has passed has nothing left to hold.
  if (!held && !note && weekEnd <= today) return null;
  return (
    <section ref={line} class="hold-line" aria-label={FOCUS_TITLE} tabIndex={-1}>
      <Icon name={held ? "lock" : "clock"} size={14} />
      <span class="hold-said">
        <span role="status">{held ? `Held ${held.when} as “${FOCUS_TITLE}”, only on this device.${othersSeeBusy ? " Others here see that you are busy then." : ""}` : note}</span>
        {!held && weekEnd > today && <span> {stretchesSaid(all.length, week.includes(today) ? "this" : "shown")}</span>}
      </span>
      {held ? <>
        <Button key="undo" size="sm" disabled={busy} onClick={() => undo(held)}>{busy ? "Undoing…" : "Undo"}</Button>
        <Button key="done" size="sm" kind="ghost" disabled={busy} onClick={() => { refocus.current = true; setHeld(null); }}>Done</Button>
      </> : best && <>
        <Button key="hold" size="sm" disabled={busy} title={`${best.kept ? "In time kept free of meetings here. " : ""}Adds “${FOCUS_TITLE}” as an Only me event. ${othersSeeBusy ? "Others here see only that you are busy then." : "Nobody is told."}`} onClick={() => hold(best.hold)}>
          {busy ? "Holding…" : `Hold ${holdLabel(best.hold, hour12)}`}
        </Button>
        {all.length > 1 && <Button key="other" size="sm" kind="ghost" haspopup="menu" expanded={!!listAt} disabled={busy} onClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setListAt(listAt ? null : { x: r.left, y: r.bottom + 4 });
        }}>Other times</Button>}
      </>}
      {listAt && !held && (
        <Popover x={listAt.x} y={listAt.y} width={LIST_WIDTH} label="Other times to hold" onClose={() => setListAt(null)}>
          {all.filter((s) => s !== best).slice(0, FOCUS_LISTED).map((s) => (
            <MenuItem key={s.open.start} onClick={() => { setListAt(null); hold(s.hold); }}
              sub={s.kept ? "kept free of meetings" : s.open.end > s.hold.end ? `open ${rangeLabel(s.open.start, s.open.end, hour12)}` : undefined}>{`Hold ${holdLabel(s.hold, hour12)}`}</MenuItem>
          ))}
        </Popover>
      )}
    </section>
  );
}
