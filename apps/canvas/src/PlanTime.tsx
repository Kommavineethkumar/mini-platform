// "Plan time" on a shape (Labs, `labsBoardTime`): the shape menu's row and two commands open the kit's small panel with the next open
// times on the person's Schedule; one press sets one aside as an Only me event, with Undo in a notice; and a quiet mark under the shape
// says when it is, to that person alone. Pressing the mark opens Schedule on that day, and the event there leads back to the shape
// (`shapeTask`, links.ts). On any board, a view-only one too, since nothing on the board changes.
//
// When a shape is planned is read from Schedule, never kept: once as the board opens, when the person comes back to it, and after a
// press of theirs. Never on a timer. No Schedule here, or one that is older, turned off or refuses: no row and no mark.
//
// On the team's own board the panel has one more way, "Make an event for everyone…" (teamTimes.ts): Schedule's New event form, filled in
// from the shape, and nothing is saved until the person presses Create event there. Such an event names its shape on the shared schedule,
// so everyone on this board has its mark, with the people icon, above the one that is theirs alone. Asked of Schedule at the same moments.
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { frameHidden, Icon, motionLevel, TimesPanel, Toast } from "@mini/kit";
import { ADD_EVENT, canPlan, dayString, OPEN_TIME, openDay, planForm, planInput, PLANNED, readLength, readPlanned, readTimes, slotWords, UNDO_EVENT, type Length, type PlannedSlot, type Slot } from "@mini/kit/src/planTimeModel";
import { mini, type Kv } from "@mini/sdk";
import type { ContextRow } from "./BoardContextMenu";
import { canBeTask, taskWords } from "./boardTasks";
import { commands, type CommandContext } from "./commands";
import { KIND_NAME } from "./kinds";
import { LINK_APP, shapeTask, type LinkPlace } from "./links";
import { MarkRoom } from "./MarkRoom";
import type { Doc, Rect, ShapeId } from "./model";
import { afterAnswer, boardTimeLab, markName, markWords, freeRow, panelAt, pillWidth, plansHere, plansToKeep, PLAN_LENGTH_KEY, PLANS_KEY, readPlans, shapeOf, withPlan, type MarkAt, type PlanRow } from "./plannedTimes";
import { FROM_LIST, openEvent, readTeam, teamForm, teamName, teamNow, teamWords, type TeamSlot } from "./teamTimes";
import { around, meets, useSize, WORDS_ZOOM } from "./TaskMark";
import type { Viewport } from "./tools";
import "./madeMark.css";
import "./taskMark.css";
import "./planMark.css";

const NOT_ADDED = "That time was not added. Try again.", WAITS = "It waits for your approval in Mini.", NOT_GONE = "Could not undo that. Open it in Schedule instead.";
/** The notice with Undo stays this long: long enough to read the time and change one's mind. */
const NOTICE_MS = 8000;
/** Coming back is said twice (the pane shows, the window has focus): the second one within this time reads nothing. */
const AGAIN_MS = 1000;
/** Narrower than this on screen, a mark at each bottom corner would meet in the middle. */
const NARROW = 340;
/** About as many letters as a task mark has ("Ben · Doing"). */
const TASK_LETTERS = 12;
/** And about as many as a mark that is its icon alone takes. */
const ICON_LETTERS = 5;

/** Another app's action, or null when it is refused, waits for an approval or fails: the board just goes without. For reads. */
async function ask(action: string, input: unknown): Promise<unknown> {
  try { const r = await mini.invoke(action, input); return r.status === "ok" ? r.output ?? {} : null; } catch { return null; }
}
/**
 * One that changes something, on a press. When a rule asks first, `onWait` says so and the call waits: an allowed call is not run by
 * Mini itself, so the SDK sends the same one once more. Throws when it did not happen.
 */
async function write(action: string, input: unknown, onWait: () => void): Promise<Record<string, unknown>> {
  const r = await mini.invokeOrWait(action, input, { onPending: onWait });
  if (r.status !== "ok") throw Object.assign(new Error(""), { code: r.status === "denied" ? r.error?.code : undefined });
  return rec(r.output);
}
/** Why it did not happen, when the answer in Requests was the reason. */
const whyNot = (e: unknown, not: string, failed: string): string => {
  const { code } = rec(e);
  return code === "request_denied" ? `${not} You did not allow it.` : code === "request_expired" ? `${not} The request was not answered in time.` : failed;
};
const labNow = (): boolean => { try { return boardTimeLab(mini.settings); } catch { return false; /* not hosted yet */ } };
const contextKey = (): string => { try { const c = mini.context; return JSON.stringify([c?.account, c?.org, c?.workspace, c?.project]); } catch { return ""; } };
const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});
const sentence = (v: unknown, other: string): string => (typeof v === "string" && v.trim() ? v.slice(0, 200) : other);

export interface PlanTimeHost {
  kv: Kv | undefined;
  /** The copy board this view shows, or null for the shared one. */
  board: string | null;
  /** That board is open and loaded. */
  ready: boolean;
  place(): LinkPlace | null;
  doc: Doc; selection: readonly ShapeId[];
  /** The board's furniture is off: presenting, or an earlier version is up. */
  hidden: boolean;
  frameName(id: ShapeId): string;
  /** Shapes with a task mark in the same corner, and frames with "Made in Builder" in the other one. */
  tasks: ReadonlySet<ShapeId>; made: ReadonlySet<ShapeId>;
  /** The team's own board: its shapes can have an event for everyone. `canAdd`: this person may add one. */
  team: boolean; canAdd: boolean;
  /** Frames made for a meeting (MeetingBoard.tsx): each has its event and its own mark. */
  meetings: ReadonlySet<ShapeId>;
  /** What stands in a frame, as a short list. */
  frameNotes(id: ShapeId): string;
  layer: RefObject<HTMLDivElement>; stage: RefObject<HTMLElement>; vp: Viewport;
  bounds(id: ShapeId): Rect | undefined; placeMarks(): void;
  say(text: string, ok: boolean): void;
  /** The keyboard back on the board. */
  focus(): void;
}
export interface PlanTime {
  /** The shape menu's row: "Plan time…", or "Plan more time…" once it has one. */
  row: ContextRow | null;
  marks: ComponentChildren;
  /** The panel while it is open. */
  panel: ComponentChildren;
  /** After a press: the time that was set aside, with Undo. `at`: when it came, so a newer notice can take its place. */
  notice: { at: number; node: preact.JSX.Element } | null;
  /** How many rows of marks stand under a shape that anything else below it has to clear. */
  under(id: ShapeId): number;
}

interface Shown { here: string; can: boolean; planned: ReadonlyMap<string, readonly PlannedSlot[]>; /** Null where Schedule cannot say, or there is no team. */ team: ReadonlyMap<ShapeId, readonly TeamSlot[]> | null }
interface Notice { here: string; at: number; text: string; /** Until the person has answered. */ stays?: true; sub?: string; undo?: { id: string; version: number } }
const NONE: Shown = { here: "", can: false, planned: new Map(), team: null };

/** One write after another, so two presses in a row do not each write the book they read before the other. */
let writing: Promise<unknown> = Promise.resolve();

export function usePlanTime(host: PlanTimeHost): PlanTime {
  const [on, setOn] = useState(labNow);
  useEffect(() => mini.on("settings", (s) => setOn(boardTimeLab(s))), []);
  const live = useRef(host);
  live.current = host;
  const { board, selection, doc } = host;
  const place = on && host.ready ? host.place() : null;
  /** Which board of which place this is, or "" while there is none: an answer for another one is dropped. */
  const here = place ? JSON.stringify([contextKey(), board]) : "";
  const now = useRef({ here });
  now.current = { here };
  const [state, setState] = useState<Shown>(NONE);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [length, setLength] = useState<Length>("60");
  const [asking, setAsking] = useState<{ here: string; shape: ShapeId; task: string; title: string; from: string; at: { x: number; y: number } } | null>(null);

  const acts = useMemo(() => {
    /** What this pane knows, for a host whose storage does not answer. */
    let rows: PlanRow[] = [], reads = 0, last = { here: "", at: 0 }, busy = false;
    const book = async (): Promise<PlanRow[]> => {
      await writing;
      const { kv } = live.current;
      if (kv) try { rows = readPlans(await kv.get(PLANS_KEY)); } catch { /* what this pane knows */ }
      return rows;
    };
    const change = (next: (rows: PlanRow[]) => PlanRow[] | null): Promise<void> => {
      const { kv } = live.current;
      const run = writing.then(async () => {
        if (kv) try { rows = readPlans(await kv.get(PLANS_KEY)); } catch { /* as above */ }
        const to = next(rows);
        if (!to) return;
        rows = to;
        await kv?.set(PLANS_KEY, plansToKeep(to)).catch(() => { /* this pane still knows it */ });
      });
      writing = run.catch(() => {});
      return run;
    };
    const still = (at: string): boolean => at !== "" && now.current.here === at && at === JSON.stringify([contextKey(), live.current.board]);

    /** What Schedule has for this board's shapes now. */
    const read = async (why: "new" | "back"): Promise<void> => {
      const at = now.current.here;
      if (!at || (why === "back" && (busy || (last.here === at && Date.now() - last.at < AGAIN_MS)))) return;
      last = { here: at, at: Date.now() };
      const n = ++reads, current = () => reads === n && still(at);
      let can = false, teams = false;
      try {
        const listing = await mini.cap("actions.invoke", "list", {});
        can = canPlan(listing);
        teams = can && live.current.team && (rec(listing).actions as unknown[]).some((a) => rec(a).id === FROM_LIST);
      } catch { /* cannot tell: nothing is offered */ }
      const kept = can ? await book() : [];
      if (!current()) return;
      const where = live.current.place(), asked = can ? plansHere(kept, live.current.board, where) : [];
      const [out, all] = await Promise.all([asked.length ? ask(PLANNED, { app: LINK_APP, tasks: asked }) : null, teams ? ask(FROM_LIST, {}) : null]);
      if (!current()) return;
      const time = Date.now(), planned = new Map(asked.map((t) => [t, readPlanned(out, t, time)] as const).filter(([, all]) => all.length));
      setState({ here: at, can, planned, team: teams && where && Array.isArray(rec(all).events) ? readTeam(all, where, time) : null });
      const answer = rec(out);
      if (Array.isArray(answer.events) && answer.incomplete !== true && afterAnswer(kept, asked, (t) => planned.has(t), time)) void change((r) => afterAnswer(r, asked, (t) => planned.has(t), time));
    };
    /** One change at a time; a second press while it runs does nothing. */
    const once = async (run: (at: string) => Promise<void>): Promise<void> => {
      const at = now.current.here;
      if (busy || !at) return;
      busy = true;
      try { await run(at); } finally { busy = false; }
      if (still(at)) await read("new");
    };
    const tell = (at: string, text: string, ok: boolean) => { if (still(at)) { setNotice(null); live.current.say(text, ok); } };
    /** An earlier problem still shown would stand over it, so that goes. */
    const waits = (at: string) => { if (still(at)) { live.current.say("", false); setNotice({ here: at, at: Date.now(), text: WAITS, stays: true }); } };
    return {
      read,
      /** Remembered before Schedule is asked, so a time is found again though the answer to the press was lost. */
      remember: (task: string) => change((r) => withPlan(r, task, Date.now())),
      add: (what: { task: string; title: string }, s: Slot) => once(async (at) => {
        setNotice({ here: at, at: Date.now(), text: "Adding it to your Schedule…" });
        await change((r) => withPlan(r, what.task, Date.now()));
        let made: Record<string, unknown>;
        try { made = await write(ADD_EVENT, planInput(LINK_APP, { id: what.task, title: what.title }, s), () => waits(at)); }
        catch (e) { tell(at, whyNot(e, "That time was not added.", NOT_ADDED), false); return; }
        const { created, id, version, message } = made;
        if (created !== true) { tell(at, sentence(message, NOT_ADDED), false); return; }
        if (!still(at)) return;
        if (typeof id === "string") setState((was) => (was.here !== at ? was : { ...was, planned: new Map(was.planned).set(what.task, [...(was.planned.get(what.task) ?? []), { ...s, eventId: id }].sort((a, b) => a.start - b.start)) }));
        setNotice({ here: at, at: Date.now(), text: `Set aside ${slotWords(s, dayString(new Date())).replace(/^To(day|morrow)/, "to$1")}`, sub: "On your Schedule. Only you see it.",
          ...(typeof id === "string" && typeof version === "number" ? { undo: { id, version } } : {}) });
      }),
      takeBack: (u: { id: string; version: number }) => once(async (at) => {
        setNotice(null);
        let out: Record<string, unknown>;
        try { out = await write(UNDO_EVENT, u, () => waits(at)); } catch (e) { tell(at, whyNot(e, "It is still on your Schedule.", NOT_GONE), false); return; }
        const gone = out.removed === true;
        tell(at, gone ? "Taken off your Schedule." : sentence(out.message, NOT_GONE), gone);
      }),
    };
  }, []);

  useEffect(() => { if (here) void acts.read("new"); }, [here]);
  useEffect(() => {
    if (!on) return;
    const back = () => { void acts.read("back"); };
    let first = true, off = () => {};
    try { off = (mini as Partial<typeof mini>).onActive?.((active) => { if (active && !first) back(); first = false; }) ?? off; } catch { /* not hosted yet */ }
    window.addEventListener("focus", back);
    return () => { off(); window.removeEventListener("focus", back); };
  }, [on]);
  useEffect(() => {
    if (!on || !host.kv) return;
    let alive = true;
    host.kv.get(PLAN_LENGTH_KEY).then((v) => { if (alive) setLength(readLength(v)); }, () => { /* the usual hour */ });
    return () => { alive = false; };
  }, [on, host.kv]);
  useEffect(() => {
    if (!notice || notice.stays) return;
    const t = setTimeout(() => setNotice((n) => (n === notice ? null : n)), NOTICE_MS);
    return () => clearTimeout(t);
  }, [notice]);

  const mine = here && state.here === here ? state : NONE, today = dayString(new Date());
  const titleOf = (id: ShapeId): string => { const s = doc.get(id); return taskWords(s).title || (s?.kind === "frame" ? host.frameName(id) : "Shape"); };
  const plannedAt = (id: ShapeId): readonly PlannedSlot[] => {
    const task = place && shapeTask(id, board, place), time = Date.now();
    return task ? (mine.planned.get(task) ?? []).filter((p) => p.end > time) : [];
  };
  const openView = (view: Parameters<typeof mini.ui.openView>[0] | null) => { try { if (view) mini.ui.openView(view); } catch { host.say("Schedule could not be opened.", false); } };
  const openAt = ([first]: readonly PlannedSlot[]) => openView(first ? openDay(first.day, Date.now()) : null);
  const teamAt = (id: ShapeId): readonly TeamSlot[] => (mine.team && host.team && !host.meetings.has(id) ? teamNow(mine.team.get(id), Date.now()) : []);
  const openTeam = ([first]: readonly TeamSlot[]) => openView(first ? openEvent(first) : null);

  const only = selection.length === 1 && !host.hidden ? selection[0] : undefined;
  const task = mine.can && place && only !== undefined && canBeTask(doc.get(only)) ? shapeTask(only, board, place) : null;
  const has = only === undefined ? [] : plannedAt(only);
  const begin = () => {
    if (!only || !task) return;
    const s = doc.get(only), b = host.bounds(only), r = host.stage.current?.getBoundingClientRect(), { vp } = host;
    const edge = (x: number, y: number) => ({ x: (r?.left ?? 0) + (x - vp.x) * vp.zoom, y: (r?.top ?? 0) + (y - vp.y) * vp.zoom });
    const from = b && edge(b.x, b.y), to = b && edge(b.x + b.w, b.y + b.h);
    const at = from && to && r ? panelAt({ left: from.x, top: from.y, right: to.x, bottom: to.y }, r, { w: window.innerWidth, h: window.innerHeight }, !!everyone) : { x: 8, y: 8 };
    setNotice(null);
    setAsking({ here, shape: only, task, title: titleOf(only), from: (s && s.kind in KIND_NAME ? KIND_NAME[s.kind as keyof typeof KIND_NAME] : "shape").toLowerCase(), at });
  };
  const row: ContextRow | null = task ? { label: has.length ? "Plan more time…" : "Plan time…", icon: "cal", run: begin } : null;
  /** An event for everyone: the one this shape has, or Schedule's form for a new one. A shape whose event is over can have another. */
  const forAll = (id: ShapeId | undefined) => {
    if (!id || !mine.team || !host.team || host.meetings.has(id)) return undefined;
    const now = teamAt(id), coming = now.some((s) => !s.past);
    if (coming) return { coming, run: () => openTeam(now) };
    return host.canAdd && place ? { coming, run: (first: Slot | undefined) => {
      const s = doc.get(id);
      openView(teamForm(id, place, { title: titleOf(id), notes: s?.kind === "frame" ? host.frameNotes(id) : taskWords(s).notes }, Number(length), first, Date.now()));
    } } : undefined;
  };
  const everyone = task ? forAll(only) : undefined;
  const acting = useRef({ row, has, openAt, everyone, length });
  acting.current = { row, has, openAt, everyone, length };
  useEffect(() => {
    if (!on) return;
    const one = (c: CommandContext) => !c.presenting && c.selection.length === 1;
    const undo = [
      commands.register({ id: "time.plan", label: "Plan time", keywords: ["calendar", "schedule", "block", "when"], enabled: (c) => one(c) && !!acting.current.row, run: () => acting.current.row?.run() }),
      commands.register({ id: "time.open", label: "Open its time in Schedule", keywords: ["calendar", "planned", "when"], enabled: (c) => one(c) && acting.current.has.length > 0, run: () => acting.current.openAt(acting.current.has) }),
      commands.register({ id: "time.team", label: "Make an event for everyone", keywords: ["calendar", "schedule", "meeting", "team", "invite"], enabled: (c) => one(c) && acting.current.everyone?.coming === false,
        run: () => {
          const { everyone: make, length: l } = acting.current, at = now.current.here;
          void ask(OPEN_TIME, { minutes: Number(l), limit: 1 }).then((out) => { if (now.current.here === at) make?.run(readTimes(out, Date.now())?.[0]); });
        } }),
      commands.register({ id: "time.event", label: "Open its event in Schedule", keywords: ["calendar", "meeting", "team", "when"], enabled: (c) => one(c) && acting.current.everyone?.coming === true, run: () => acting.current.everyone?.run(undefined) }),
    ];
    return () => { for (const u of undo) u(); };
  }, [on]);

  // Shapes that are gone from the board, or folded away, show nothing; they are found again if they come back.
  const theirs = new Set([...mine.planned.keys()].flatMap((t) => shapeOf(t) ?? []));
  const marks = host.hidden || !mine.can ? [] : [...new Set([...mine.team?.keys() ?? [], ...theirs])].flatMap((shape): PlanMark[] => {
    if (!doc.has(shape)) return [];
    const team = teamAt(shape), own = theirs.has(shape) ? plannedAt(shape) : [];
    if (!team.length && !own.length) return [];
    const title = titleOf(shape);
    return [{
      shape,
      ...(team.length ? { team: { words: teamWords(team, today), name: teamName(title, team, today), open: () => openTeam(team) } } : {}),
      ...(own.length ? { own: { words: markWords(own, today), name: markName(title, own, today), open: () => openAt(own) } } : {}),
    }];
  });
  const byShape = new Map(marks.map((m) => [m.shape, m]));
  const narrow = (id: ShapeId) => (host.bounds(id)?.w ?? 0) * host.vp.zoom < NARROW;
  const ownRow = (id: ShapeId) => (host.tasks.has(id) || (host.made.has(id) && narrow(id)) ? 1 : 0);
  /** Three marks under one small note would be a pile: with one there already, the two times share a line, the person's own as its icon. */
  const oneLine = (m: PlanMark) => !!m.team && !!m.own && ownRow(m.shape) > 0;
  const linesOf = (m: PlanMark) => (m.team && m.own && !oneLine(m) ? 2 : 1);
  // A frame's mark goes below those of the notes in its corner. Far out they are icons, and nothing is moved.
  const rows = new Map<ShapeId, number>();
  if (host.vp.zoom >= WORDS_ZOOM && marks.some((m) => doc.get(m.shape)?.kind === "frame")) {
    const { zoom } = host.vp;
    const standing: MarkAt[] = [], put = (id: ShapeId, row: number, letters: number): MarkAt | null => { const b = host.bounds(id); return b ? { x: (b.x + b.w) * zoom, y: (b.y + b.h) * zoom, row, w: pillWidth(letters) } : null; };
    for (const id of host.tasks) { const at = put(id, 0, TASK_LETTERS); if (at) standing.push(at); }
    // The smaller first, so that a frame in a frame has its place before the one around it.
    const size = (id: ShapeId) => (doc.get(id)?.kind === "frame" ? host.bounds(id)?.w ?? 0 : -1);
    for (const m of [...marks].sort((a, b) => size(a.shape) - size(b.shape))) {
      const at = put(m.shape, ownRow(m.shape), Math.max(m.team?.words.length ?? 0, m.own?.words.length ?? 0) + (oneLine(m) ? ICON_LETTERS : 0));
      if (!at) continue;
      if (size(m.shape) >= 0) { at.row = freeRow(at, standing, linesOf(m)); rows.set(m.shape, at.row); }
      for (let i = 0; i < linesOf(m); i++) standing.push({ ...at, row: at.row + i });
    }
  }
  const rowOf = (id: ShapeId) => rows.get(id) ?? ownRow(id);

  const panel = asking && asking.here === here && doc.has(asking.shape) && !host.hidden ? asking : null;
  const close = () => { setAsking(null); host.focus(); }, panelAll = panel ? forAll(panel.shape) : undefined;
  return {
    row,
    under: (id) => { const m = byShape.get(id); return m && narrow(id) ? rowOf(id) + linesOf(m) : 0; },
    marks: on ? <PlanMarks marks={mine.here ? marks : null} layer={host.layer} place={host.placeMarks} stage={host.stage} vp={host.vp} bounds={host.bounds} rowOf={rowOf} oneLine={oneLine} /> : null,
    panel: panel && <TimesPanel at={panel.at} label={`Plan time for this ${panel.from}`} length={length} today={today} ask={ask} onClose={close}
      onLength={(l) => { setLength(l); void host.kv?.set(PLAN_LENGTH_KEY, l).catch(() => { /* for this time only */ }); }}
      onPick={(s) => { close(); void acts.add(panel, s); }}
      onForm={(first) => {
        close();
        void acts.remember(panel.task);
        openView(planForm(LINK_APP, { id: panel.task, title: panel.title }, length, first, Date.now()));
      }}
      also={panelAll && { icon: "users", label: panelAll.coming ? "Open its event in Schedule" : "Make an event for everyone…", run: (first) => { close(); panelAll.run(first); } }} />,
    notice: notice && notice.here === here ? { at: notice.at, node: <Toast icon="cal" text={notice.text} sub={notice.sub} onDismiss={() => setNotice(null)}
      {...(notice.undo ? { action: "Undo", onAction: () => { const u = notice.undo; host.focus(); if (u) void acts.takeBack(u); } } : {})} /> } : null,
  };
}

interface OneMark { words: string; name: string; open(): void }
/** What stands under one shape: when its event for everyone is, and the time this person set aside for it alone. */
interface PlanMark { shape: ShapeId; team?: OneMark; own?: OneMark }

/** The marks in view and a screen around it, as TaskMarks draws its own. */
function PlanMarks({ marks, layer, place, stage, vp, bounds, rowOf, oneLine }: {
  /** Null until Schedule was asked once. */
  marks: readonly PlanMark[] | null;
  layer: RefObject<HTMLDivElement>; place(): void; stage: RefObject<HTMLElement>; vp: Viewport;
  bounds(id: ShapeId): Rect | undefined; rowOf(id: ShapeId): number; oneLine(mark: PlanMark): boolean;
}) {
  const size = useSize(stage), focused = useRef<ShapeId | null>(null);
  // Marks that are there when the board opens do not move: one arrives only when its shape had none.
  const had = useRef<ReadonlySet<string> | null>(null), keys = (marks ?? []).flatMap((m) => [...(m.team ? [`team ${m.shape}`] : []), ...(m.own ? [`own ${m.shape}`] : [])]);
  const still = had.current === null || motionLevel() !== "full" || frameHidden();
  const arriving = new Set(still ? [] : keys.filter((k) => !had.current?.has(k)));
  if (marks) had.current = new Set(keys);
  const view = size && around(vp, size);
  const shown = (marks ?? []).filter((m) => { const b = bounds(m.shape); return !!b && (!view || meets(b, view) || focused.current === m.shape); });
  const small = vp.zoom < WORDS_ZOOM;
  const key = `${small}|${shown.map((m) => `${m.shape}/${rowOf(m.shape)}/${m.team?.words ?? ""}/${m.own?.words ?? ""}/${oneLine(m)}`).join("|")}`;
  useLayoutEffect(() => { place(); }, [key]);
  if (!shown.length) return null;
  const pill = (kind: "team" | "own", m: PlanMark) => {
    const one = m[kind];
    return one && (
      <button key={kind} type="button" class={`made-mark task-mark plan-mark${kind === "team" ? " team-mark" : ""}`} data-arriving={arriving.has(`${kind} ${m.shape}`) ? "" : undefined} title={one.name} aria-label={one.name}
        onAnimationEnd={(e) => { if (e.target === e.currentTarget) e.currentTarget.removeAttribute("data-arriving"); }}
        onFocus={() => { focused.current = m.shape; }} onBlur={() => { focused.current = null; }}
        onClick={one.open}>
        <Icon name={kind === "team" ? "users" : "cal"} size={12} /><span>{one.words}</span>
      </button>
    );
  };
  return (
    <div ref={layer} class="fb-pins made-pins task-pins plan-pins" data-small={small ? "" : undefined}>
      {shown.map((m) => (
        <div key={m.shape} class="pin-at" data-shape={m.shape}>
          <MarkRoom rows={rowOf(m.shape)} />
          {oneLine(m) ? <div class="mark-line">{pill("own", m)}{pill("team", m)}</div> : <>{pill("team", m)}{pill("own", m)}</>}
        </div>
      ))}
    </div>
  );
}
