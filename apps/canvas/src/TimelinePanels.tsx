// A timeline on the board (timeline.ts), in one hook: the small panel that adds one, makes one of a frame or changes its days, the panel
// that puts a thing on a date, and the commands and menu rows that open them. The board draws the ruler itself (timelineDraw.ts) and
// drops settle in App's `moveBy`.
//
// The Labs switch `labsBoardTime` is for making a timeline and changing its days. One that is on the board is the board's: anyone who
// opens it sees its dates and can move things on it, whatever their own switch says.
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Field, Popover, Segmented } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { ContextRow } from "./BoardContextMenu";
import { commands, needsEditable, type CommandContext } from "./commands";
import { fitViewport } from "./fit";
import { DEFAULT_FILL } from "./kinds";
import { isLocked } from "./layerFlags";
import { between } from "./fractional";
import { edgePos, isBox, type BoxShape, type Doc, type DocOp, type ShapeId } from "./model";
import { boardTimeLab, panelAt } from "./plannedTimes";
import { clearMiddle, STARTER_GAP } from "./starters";
import type { Layout } from "./spatial";
import {
  columnOf, COLUMN, covers, dateOps, dayAt, daysOf, daysOps, daysPhrase, daysSaid, daysSentence, leftOut, makeOps, MARGIN, outside, RULER, showOf, SHOWS, SHOW_LABEL, sizeFor, startOf, stepOps,
  ruledTo, timelineFor, timelineOf, timelineUnder, TIMELINE_NAME, todayKey, weekStart, type Show, type Timeline,
} from "./timeline";
import { anyTimeline } from "./timelineAim";
import type { Viewport } from "./tools";
import "./timeline.css";

const labNow = (): boolean => { try { return boardTimeLab(mini.settings); } catch { return false; /* not hosted yet */ } };
export const TIMELINE_BLURB = "Weeks across, notes on their dates";
const WIDTH = 288;
/** Its frame is shown whole down to this zoom; on a narrower board it opens on today, at a size the dates can be read in. */
const READS = 0.4, NEAR = 0.6;

export interface TimelineHost {
  layout(): Layout; doc: Doc; selection: readonly ShapeId[]; readOnly: boolean;
  /** Presenting, or an earlier version is up. */
  hidden: boolean;
  stage: RefObject<HTMLElement>; vp: Viewport; zoomMin: number;
  /** Nothing is under way in a hand or being typed. */
  idle(): boolean;
  middle(): { x: number; y: number }; nextId(): ShapeId; fits(more: number): boolean;
  commit(ops: DocOp[]): boolean;
  glide(ids: readonly ShapeId[]): void; arrive(id: ShapeId): void; select(ids: ShapeId[]): void; easeTo(v: Viewport): void;
  name(id: ShapeId): string;
  /** The status line, for screen readers. */
  tell(text: string): void;
  /** A sentence everyone sees. */
  toast(text: string): void;
  invalidate(): void; focus(): void;
}
export interface Timelines {
  /** For the shape menu, behind "More…". */
  rows: ContextRow[];
  panel: ComponentChildren;
  /** The starter layout; absent with the switch off. */
  starter?: () => void;
  /** For the shape's description: the days it is on, or a timeline covers. */
  said(id: ShapeId): string | null;
  /** A column earlier or later. False when nothing selected is on a timeline: the key is not taken. */
  step(by: -1 | 1): boolean;
}
type Asking = { at: { x: number; y: number } } & ({ what: "add" } | { what: "make" | "days" | "date"; id: ShapeId });

export function useTimelines(host: TimelineHost): Timelines {
  const [on, setOn] = useState(labNow);
  useEffect(() => mini.on("settings", (s) => setOn(boardTimeLab(s))), []);
  const h = useRef(host);
  h.current = host;
  const { doc, selection } = host, write = !host.readOnly && !host.hidden;
  const [asking, setAsking] = useState<Asking | null>(null);

  // Today moves on at midnight, on a board that is left open too.
  const any = anyTimeline(doc);
  useEffect(() => {
    if (!any) return;
    let t: ReturnType<typeof setTimeout>;
    const wait = () => { const n = new Date(); t = setTimeout(() => { h.current.invalidate(); wait(); }, new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1).getTime() - n.getTime() + 1500); };
    wait();
    return () => clearTimeout(t);
  }, [any]);

  const show = (id: ShapeId, t: Timeline) => {
    const { layout, stage, zoomMin, easeTo } = h.current, b = layout().bounds(id), w = stage.current?.clientWidth ?? 0, height = stage.current?.clientHeight ?? 0;
    if (!b || !w || !height) return;
    const whole = fitViewport(b, { width: w, height, pad: 64, zoomMin, zoomMax: 1 });
    if (whole.zoom >= READS) { easeTo(whole); return; }
    // From its first day, or with today a little in from the left once that is further on.
    const zoom = Math.min(NEAR, Math.max(READS, (height - 160) / b.h)), now = dayAt(t, todayKey()) ?? 0;
    easeTo({ zoom, x: b.x + Math.max(0, Math.min(now * b.w - b.w / t.count, b.w - w / zoom)) - 24 / zoom, y: b.y - 72 / zoom });
  };
  const add = (t: Timeline, withNotes = false) => {
    const { layout, middle, nextId, fits, commit, arrive, select, tell, readOnly, idle } = h.current;
    if (readOnly || !idle() || !fits(withNotes ? 4 : 1)) return;
    const l = layout(), size = sizeFor(t), taken = [...l.doc.keys()].flatMap((id) => { const b = isBox(l.doc.get(id)) ? l.bounds(id) : undefined; return b ? [b] : []; });
    const at = clearMiddle(middle(), size, taken), id = nextId();
    const frame: BoxShape = { kind: "frame", parent: { id: "root", pos: edgePos(l.doc, l.tree, "root", "front") }, x: Math.round(at.x - size.w / 2), y: Math.round(at.y - size.h / 2), ...size, rot: 0, ...DEFAULT_FILL.frame, text: TIMELINE_NAME, timeline: ruledTo(t, size.w) };
    const ops: DocOp[] = [{ op: "create", id, shape: frame }];
    if (withNotes) {
      // Three empty notes show what it is for: one now, one next, and one that lasts.
      let pos: string | null = null;
      for (const [col, row, cols] of [[0, 0, 1], [1, 1, 1], [2, 0, 2]] as const) {
        pos = between(pos, null);
        ops.push({ op: "create", id: nextId(), shape: { kind: "sticky", parent: { id, pos }, x: col * COLUMN + MARGIN, y: RULER + 24 + row * 184, w: cols * COLUMN - 2 * MARGIN, h: 160, rot: 0, ...DEFAULT_FILL.sticky } });
      }
    }
    if (!commit(ops)) return;
    arrive(id);
    select([id]);
    show(id, t);
    tell(`Timeline added, from ${daysSaid(covers(t), todayKey())}. Undo takes it back.`);
  };

  const only = selection.length === 1 ? selection[0] : undefined, one = only === undefined ? undefined : doc.get(only);
  const frame = write && isBox(one) && one.kind === "frame" && !isLocked(one) ? only : undefined, timeline = frame !== undefined ? timelineOf(one) : undefined;
  const thing = write && only !== undefined && !isLocked(one) ? timelineUnder(doc, host.layout().tree, only) : null;

  /** Where a panel opens: by the shape, or for a new timeline high in the middle of the board. */
  const place = (id?: ShapeId): { x: number; y: number } => {
    const r = h.current.stage.current?.getBoundingClientRect(), b = id && h.current.layout().bounds(id), { vp } = h.current;
    if (!r) return { x: 8, y: 8 };
    if (!b) return { x: r.left + Math.max(8, (r.width - WIDTH) / 2), y: r.top + Math.min(96, r.height / 6) };
    const x = r.left + (b.x - vp.x) * vp.zoom, y = r.top + (b.y - vp.y) * vp.zoom;
    return panelAt({ left: x, top: y, right: x + b.w * vp.zoom, bottom: y + b.h * vp.zoom }, r, { w: window.innerWidth, h: window.innerHeight });
  };
  const ask = (what: Asking["what"], id?: ShapeId) => { if (h.current.idle()) setAsking(what === "add" ? { what, at: place() } : id ? { what, id, at: place(id) } : null); };
  const close = () => { setAsking(null); h.current.focus(); };

  const step = (by: -1 | 1): boolean => {
    const { layout, selection: ids, commit, glide, name, tell, toast, readOnly, idle } = h.current, { doc: d, tree } = layout();
    const mine = ids.filter((id) => timelineUnder(d, tree, id));
    if (!mine.length || mine.length !== ids.length) return false;
    if (readOnly || !idle()) return true;
    if (mine.some((id) => isLocked(d.get(id)))) { toast("This is locked. Unlock it in Layers to move it."); return true; }
    const steps = mine.map((id) => stepOps(d, tree, id, by));
    if (steps.some((s) => s === null)) { tell(by < 0 ? "This is as early as the timeline goes." : "This is as late as the timeline goes."); return true; }
    const ops = steps.flatMap((s) => s ?? []);
    glide(ops.map((o) => o.id));
    if (!commit(ops)) return true;
    const after = layout(), [first] = mine, days = first ? daysOf(after.doc, after.tree, first) : null;
    if (first && days) tell(mine.length === 1 ? `${name(first)} is ${daysPhrase(days, todayKey())}.` : `${mine.length} shapes moved.`);
    return true;
  };

  const rows: ContextRow[] = [
    ...(thing && only ? [{ label: "Set its date…", icon: "cal", run: () => ask("date", only) }] : []),
    ...(on && frame !== undefined ? [timeline ? { label: "Change its days…", icon: "cal", run: () => ask("days", frame) } : { label: "Make this a timeline…", icon: "cal", run: () => ask("make", frame) }] : []),
  ];
  const act = useRef({ on, frame, timeline, thing, only, ask, step });
  act.current = { on, frame, timeline, thing, only, ask, step };
  useEffect(() => {
    const can = (c: CommandContext) => !c.presenting && needsEditable(c), later = (run: () => void) => { requestAnimationFrame(run); };
    const undo = [
      commands.register({ id: "timeline.add", label: "Add a timeline…", keywords: ["plan", "roadmap", "gantt", "calendar", "dates", "weeks", "months"], enabled: (c) => act.current.on && can(c), run: () => later(() => act.current.ask("add")) }),
      commands.register({ id: "timeline.make", label: "Make this a timeline…", keywords: ["plan", "roadmap", "dates", "frame"], enabled: (c) => act.current.on && can(c) && act.current.frame !== undefined && !act.current.timeline, run: () => later(() => act.current.ask("make", act.current.frame)) }),
      commands.register({ id: "timeline.days", label: "Change its days…", keywords: ["timeline", "range", "start", "weeks", "months"], enabled: (c) => act.current.on && can(c) && !!act.current.timeline, run: () => later(() => act.current.ask("days", act.current.frame)) }),
      commands.register({ id: "timeline.date", label: "Set its date…", keywords: ["timeline", "day", "when", "move to"], enabled: (c) => can(c) && !!act.current.thing, run: () => later(() => act.current.ask("date", act.current.only)) }),
      commands.register({ id: "timeline.earlier", label: "Move it earlier on the timeline", shortcut: "Mod+Left", keywords: ["date", "before", "day", "week"], enabled: (c) => can(c) && !!act.current.thing, run: () => { act.current.step(-1); } }),
      commands.register({ id: "timeline.later", label: "Move it later on the timeline", shortcut: "Mod+Right", keywords: ["date", "after", "day", "week"], enabled: (c) => can(c) && !!act.current.thing, run: () => { act.current.step(1); } }),
    ];
    return () => { for (const u of undo) u(); };
  }, []);

  /** Room to grow for a frame that becomes a timeline: as far as the next thing to its right, for a frame that lies straight on the board. */
  const roomBeside = (id: ShapeId): number => {
    const l = h.current.layout(), b = l.bounds(id), s = l.doc.get(id);
    if (!b || !isBox(s) || l.tree.parents.get(id) !== "root" || s.rot) return 0;
    const next = (l.tree.children.get("root") ?? []).flatMap((o) => { const r = o === id ? undefined : l.bounds(o); return r && r.x >= b.x + b.w && r.y < b.y + b.h && r.y + r.h > b.y ? [r.x] : []; });
    return Math.min(...next) - STARTER_GAP - b.x;
  };
  const apply = (what: "make" | "days", id: ShapeId, t: Timeline) => {
    const { layout, commit, glide, tell } = h.current, { doc: d, tree } = layout();
    const ops = what === "make" ? makeOps(d, tree, id, t, roomBeside(id)) : daysOps(d, tree, id, t).ops;
    if (!ops.length) return;
    glide(ops.map((o) => o.id).filter((o) => o !== id));
    if (!commit(ops)) return;
    if (what === "make") show(id, t);
    tell(`${what === "make" ? "This frame is a timeline now" : "The timeline's days changed"}, from ${daysSaid(covers(t), todayKey())}.`);
  };

  const open = asking && write && (asking.what === "add" || doc.has(asking.id)) ? asking : null;
  let panel: ComponentChildren = null;
  if (open?.what === "date") {
    const at = timelineUnder(doc, host.layout().tree, open.id), days = daysOf(doc, host.layout().tree, open.id);
    panel = at && <DatePanel at={open.at} t={at.t} day={days?.day ?? (columnOf(at.t, todayKey()) === null ? at.t.from : todayKey())} name={host.name(open.id)} onClose={close}
      onPick={(day) => {
        const { layout, commit, glide, name, tell } = h.current, l = layout(), ops = dateOps(l.doc, l.tree, open.id, day);
        if (!ops) return false;
        close();
        glide([open.id]);
        if (ops.length && !commit(ops)) return true;
        const after = layout(), now = daysOf(after.doc, after.tree, open.id);
        if (now) tell(`${name(open.id)} is ${daysPhrase(now, todayKey())}.`);
        return true;
      }} />;
  } else if (open) {
    const id = open.what === "add" ? undefined : open.id, was = id ? timelineOf(doc.get(id)) : undefined, l = host.layout();
    panel = <DaysPanel key={`${open.what}${id ?? ""}`} at={open.at} what={open.what as "add" | "make" | "days"} was={was} onClose={close}
      left={(t) => (open.what === "days" && id ? daysOps(l.doc, l.tree, id, t).left : 0)}
      onPick={(t) => { close(); if (open.what === "add") add(t); else if (id) apply(open.what as "make" | "days", id, t); }} />;
  }
  return {
    rows, panel, step,
    ...(on && write ? { starter: () => add(timelineFor("weeks", todayKey(), weekStart()), true) } : {}),
    said: (id) => {
      const s = doc.get(id), t = timelineOf(s), days = t ? null : daysOf(doc, h.current.layout().tree, id);
      return t ? `A timeline from ${daysSaid(covers(t), todayKey())}.` : days && daysSentence(days, todayKey());
    },
  };
}

const PRESS = { add: "Add timeline", make: "Make timeline", days: "Change days" } as const;
const PANEL = { add: "Add a timeline", make: "Make this a timeline", days: "Change its days" } as const;

/** Two questions with an answer already in them: from when, and how much of it. */
function DaysPanel({ at, what, was, left, onPick, onClose }: {
  at: { x: number; y: number }; what: "add" | "make" | "days"; was: Timeline | undefined;
  /** How many things the new days would leave out. */
  left(t: Timeline): number; onPick(t: Timeline): void; onClose(): void;
}) {
  const [show, setShow] = useState<Show>(was ? showOf(was) : "days"), [start, setStart] = useState(() => was?.from ?? startOf("week", todayKey(), weekStart()));
  const whole = /^\d{4}-\d{2}-\d{2}$/.test(start), next = whole ? timelineFor(show, start, weekStart()) : null;
  // The same choice as it has now keeps what it has, also a length that this version does not offer.
  const t = next && was && next.by === was.by && next.from === was.from ? was : next, out = t ? left(t) : 0;
  const go = () => { if (t && !out) onPick(t); };
  return (
    <Popover x={at.x} y={at.y} width={WIDTH} role="dialog" modal label={PANEL[what]} onClose={onClose}>
      <div class="timeline-pop">
        <Field label="Start" type="date" value={start} onInput={setStart} onEnter={go} />
        <div>
          <span class="lbl" aria-hidden="true">Show</span>
          <Segmented kind="choice" label="Show" items={SHOWS.map((s) => ({ value: s, label: SHOW_LABEL[s] }))} value={show} onChange={setShow} />
        </div>
        <p role={out ? "alert" : undefined} data-problem={out ? "" : undefined}>{out ? leftOut(out) : t ? `From ${daysSaid(covers(t), todayKey())}, ${t.by === "month" ? "a month" : t.by === "week" ? "a week" : "a day"} in each column.` : "Choose the day it starts on."}</p>
        <Button kind="primary" disabled={!t || out > 0} onClick={go}>{PRESS[what]}</Button>
      </div>
    </Popover>
  );
}

function DatePanel({ at, t, day, name, onPick, onClose }: { at: { x: number; y: number }; t: Timeline; day: string; name: string; /** False: it does not fit there. */ onPick(day: string): boolean; onClose(): void }) {
  const [to, setTo] = useState(day), [no, setNo] = useState(false);
  const go = () => { if (to && !onPick(to)) setNo(true); }, { day: min, until: max } = covers(t);
  const past = to !== "" && (to < min || to > max);
  return (
    <Popover x={at.x} y={at.y} width={WIDTH} role="dialog" modal label={`Set the date of ${name}`} onClose={onClose}>
      <div class="timeline-pop">
        <Field label={t.by === "day" ? "Date" : t.by === "week" ? "A day in its week" : "A day in its month"} type="date" value={to} onInput={(v) => { setTo(v); setNo(false); }} onEnter={go}
          {...(past || no ? { error: no && !past ? "It would reach past the end of this timeline there." : outside(t, todayKey()) } : {})} />
        <Button kind="primary" disabled={!to || past} onClick={go}>Move it there</Button>
      </div>
    </Popover>
  );
}
