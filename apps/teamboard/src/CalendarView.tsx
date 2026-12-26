// biome-ignore-all lint/a11y/useSemanticElements: a grid of days that is moved about in, with buttons in them, is no table of data
// biome-ignore-all lint/a11y/useFocusableInteractive: its days take the keyboard, not its rows and headings
// biome-ignore-all lint/a11y/useKeyWithClickEvents: the keys of a day are heard by the grid around it (onKey)
// The board on a calendar: a month or a week of days, each with the tasks that are due then and the milestones that end then. A task
// is dragged to another day, or moved with Alt and an arrow, and each move is the board's own change of a due date, with its rules and
// its undo. Tasks without a date wait beside it, and are dragged in and out. calendar.ts says what stands where.
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton, Popover, Segmented, SETTLE_SM, useListMotion, useSettle } from "@mini/kit";
import { homeWeek } from "@mini/types/region";
import { edgeScroll, type EdgeScroll } from "@mini/sdk/dragging";
import { assigneeKind, assigneeName, dueInfo } from "./core";
import type { Column, Milestone, Task } from "./core";
import { addDays, dayLabel, isDay, shortDay } from "./plan";
import { AssigneeMark, BlockedPill } from "./parts";
import { WaitingMark } from "./OfflineNotes";
import { blockedByServer } from "./triage";
import { isTyping } from "./keys";
import { addDayOf } from "./week";
import { countWord, dayFor, dayName, dayShort, dayWords, fitDay, layCalendar, nearestDay, pageName, turn } from "./calendar";
import type { CalendarDay, CalendarMode } from "./calendar";
import "./calendar.css";

const NARROW = "(max-width: 700px)";
/** Lines a day of a month has before its room is measured, the most a day of a week draws, and tasks without a date before "Show more". */
const LINES = 3, WEEK_LINES = 60, NONE_CAP = 40;
/** How long something is held over Previous or Next before the page turns, and before it turns again. */
const TURN_MS = 550, AGAIN_MS = 850;

export interface CalendarViewProps {
  /** The tasks that pass the board's search and filters. */
  tasks: Task[]; milestones: Milestone[]; columns: Column[]; doneColumn: string | undefined; today: string; selected: string | null; canWrite: boolean;
  /** Names the filters: when it changes, the tasks are other tasks. */ view: string;
  /** What to say when the search or the filters leave nothing. */ noMatches?: ComponentChildren | undefined;
  mode: CalendarMode; /** Left out where the week is a view of its own. */ onMode?: ((m: CalendarMode) => void) | undefined;
  /** The tasks without a date are folded away. */ folded: boolean; onFolded: (folded: boolean) => void;
  msTitles: ReadonlyMap<string, string>;
  /** "Also on: Notes" for a linked task, else "". */ alsoOn?: ((taskId: string) => string) | undefined;
  onOpen: (t: Task) => void; onOpenMilestone: (m: Milestone) => void; onMenu: (taskId: string, by?: Element) => void;
  /** Saves one new date with the board's own undo. Nothing comes back when it was not saved (the board said why). */
  onMove: (t: Task, due: string | null) => Promise<Task | undefined>;
  /** The day of a task changed while it was dragged, so it was left there. */ onSuperseded: () => void;
  /** Where the board is adding a task, the form for it, and how to leave it (false: something is still written there). */
  adding: string | null; onAdd: (day: string) => void; addForm: (day: string) => ComponentChildren; leaveAdd: () => boolean;
  /** Something above the calendar has the keyboard. */ covered: boolean;
  /** T is Plan today's (Labs) outside the calendar itself. */ planKey: boolean;
  say: (words: string) => void;
  /** Forces the narrow or the wide layout; by default the width decides. */ narrow?: boolean;
}

function useNarrow(force: boolean | undefined): boolean {
  const query = () => (typeof matchMedia === "function" ? matchMedia(NARROW) : null);
  const [narrow, setNarrow] = useState(() => !!query()?.matches);
  useEffect(() => {
    const m = query(), on = () => setNarrow(!!m?.matches);
    on();
    m?.addEventListener?.("change", on);
    return () => m?.removeEventListener?.("change", on);
  }, []);
  return force ?? narrow;
}

/** Where something that is dragged would land: a day, no date, or the button that turns the page. */
type Place = string | "none" | "prev" | "next" | null;
interface Held { task: Task; due: string | null; pointer: number; x0: number; y0: number; x: number; y: number; moved: boolean; over: Place }
const isTurn = (p: Place): p is "prev" | "next" => p === "prev" || p === "next";
const inside = (el: Element | null | undefined, x: number, y: number): boolean => {
  const r = el?.getBoundingClientRect();
  return !!r && r.width > 0 && r.height > 0 && x >= r.left && x < r.right && y >= r.top && y < r.bottom;
};

export function CalendarView(p: CalendarViewProps) {
  const { today, mode } = p;
  const narrow = useNarrow(p.narrow), week = homeWeek(), first = week.first;
  const root = useRef<HTMLElement>(null), scroller = useRef<HTMLDivElement>(null), rows = useRef<HTMLDivElement>(null), probe = useRef<HTMLDivElement>(null);
  const now = useRef(p);
  now.current = p;
  /** A day of the page looked at, and the day that is chosen in it. Null: today, whatever day that gets. */
  const [page, setPage] = useState<string | null>(null), [chosen, setChosen] = useState<string | null>(null);
  const pageDay = page ?? today;
  const [lines, setLines] = useState(LINES);
  /** The day whose whole list is open, and where. */
  const [whole, setWhole] = useState<{ day: string; x: number; y: number } | null>(null);
  const [cap, setCap] = useState(NONE_CAP);
  /** Dates on their way to the board: the task is on its new day from the first moment. */
  const [moving, setMoving] = useState<ReadonlyMap<string, string | null>>(() => new Map());
  /** The task that was moved last has to be seen, also on a full day. */
  const quiet = useRef(false);
  const [last, setLast] = useState<string | null>(null);
  const dueOf = (t: Task): string | null => (moving.has(t.id) ? moving.get(t.id) ?? null : t.due);

  const cal = useMemo(() => layCalendar({ tasks: p.tasks, milestones: p.milestones, columns: p.columns, doneColumn: p.doneColumn, today, mode, at: pageDay, week, dueOf }),
    [p.tasks, p.milestones, p.columns, p.doneColumn, today, mode, pageDay, first, moving]);
  const all = cal.weeks.flat(), here = (day: string | null): boolean => !!day && day >= cal.start && day <= cal.end;
  const at = here(chosen) ? chosen as string : all.find((d) => d.today && d.inside)?.day ?? all.find((d) => d.inside)?.day ?? cal.start;
  const atDay = all.find((d) => d.day === at) as CalendarDay;
  const column = useMemo(() => new Map(p.columns.map((c, n) => [c.id, { name: c.name, n }])), [p.columns]);
  const nothing = p.tasks.length === 0 && p.milestones.length === 0;

  // ---- where the keyboard goes when what had it is drawn somewhere else
  const want = useRef<(() => HTMLElement | null | undefined) | null>(null);
  useLayoutEffect(() => {
    const find = want.current;
    want.current = null;
    find?.()?.focus({ preventScroll: false });
  });
  const cellOf = (day: string) => rows.current?.querySelector<HTMLElement>(`[data-day="${day}"]`);
  const taskOf = (id: string) => [...(root.current?.querySelectorAll<HTMLElement>("[data-task]") ?? [])].find((el) => el.dataset.task === id);

  // ---- how many lines a day of a month has room for
  useLayoutEffect(() => {
    const box = rows.current;
    if (!box || narrow || mode === "week") return;
    const measure = () => {
      const row = box.querySelector<HTMLElement>(".cal-row"), line = probe.current?.offsetHeight ?? 0, head = row?.querySelector<HTMLElement>(".cal-day-h")?.offsetHeight ?? 0;
      if (row && line > 0 && row.offsetHeight > 0) setLines(Math.max(2, Math.floor((row.offsetHeight - head - 6) / line)));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    if (probe.current) ro.observe(probe.current);
    return () => ro.disconnect();
  }, [narrow, mode, cal.weeks.length, nothing]);

  // ---- another page
  const turns = useRef(0);
  useSettle(rows, turns.current, SETTLE_SM);
  const show = (day: string, focus: boolean): boolean => {
    const turned = !(mode === "week" ? here(day) : day.slice(0, 7) === pageDay.slice(0, 7));
    if (turned) {
      if (!p.leaveAdd()) return false;
      turns.current++;
      setPage(day === today ? null : day);
      setWhole(null);
      p.say(pageName(day, mode, first));
    }
    setChosen(day);
    if (focus) want.current = () => cellOf(day);
    return true;
  };
  const go = (by: 1 | -1) => show(turn(mode === "week" ? at : at.slice(0, 7) === pageDay.slice(0, 7) ? at : pageDay, mode, by), !!rows.current?.contains(document.activeElement));
  const toToday = (focus = false) => { if (show(today, focus)) setPage(null); };

  // ---- one task to another day
  const live = useRef(true), wanted = useRef(new Map<string, string | null>()), flight = useRef(new Set<string>());
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const send = async (t: Task) => {
    const { id } = t;
    if (flight.current.has(id)) return; // the save under way goes on to the newest day by itself
    flight.current.add(id);
    let cur = t;
    try {
      for (let to = wanted.current.get(id); to !== undefined && to !== cur.due; to = wanted.current.get(id)) {
        const saved = await now.current.onMove(cur, to);
        if (!saved) break;
        cur = saved;
      }
    } finally {
      flight.current.delete(id); wanted.current.delete(id);
      if (live.current) setMoving((m) => { const n = new Map(m); n.delete(id); return n; });
    }
  };
  const moveTo = (t: Task, to: string | null) => {
    if (dueOf(t) === to) return;
    wanted.current.set(t.id, to);
    setMoving((m) => new Map(m).set(t.id, to));
    setLast(t.id);
    void send(t);
  };
  /** Alt and an arrow on a task: a day or a week further, and the keyboard goes with it. True when the key was that. */
  const moveKey = (e: KeyboardEvent, t: Task): void => {
    const by = e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey ? { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key] : undefined;
    if (!by) return;
    e.preventDefault(); e.stopPropagation();
    if (!p.canWrite) return;
    const due = dueOf(t), to = isDay(due) ? addDays(due, by) : at;
    if (!show(to, false)) return;
    setWhole(null);
    want.current = () => taskOf(t.id) ?? cellOf(to);
    moveTo(t, to);
  };

  // ---- dragging: with a mouse or a pen. A finger scrolls the page, and has the task's menu.
  const [held, setHeld] = useState<Held | null>(null);
  const holding = useRef<Held | null>(null), letGo = useRef<(() => void) | null>(null), ended = useRef(false), edge = useRef<EdgeScroll>(), turning = useRef<{ to: "prev" | "next"; timer: number } | null>(null);
  const hold = (h: Held | null) => { holding.current = h; setHeld(h); };
  const placeAt = (x: number, y: number): Place => {
    const el = root.current;
    for (const b of el?.querySelectorAll("[data-turn]") ?? []) if (inside(b, x, y)) return (b as HTMLElement).dataset.turn as "prev" | "next";
    if (inside(el?.querySelector("[data-none]"), x, y)) return "none";
    if (!inside(scroller.current, x, y)) return null;
    for (const c of rows.current?.querySelectorAll<HTMLElement>("[data-day]") ?? []) if (inside(c, x, y)) return c.dataset.day ?? null;
    return null;
  };
  const goNow = useRef(go), moveNow = useRef(moveTo);
  goNow.current = go; moveNow.current = moveTo;
  const stopTurning = () => { if (turning.current) window.clearTimeout(turning.current.timer); turning.current = null; };
  const turnWhileHeld = (over: Place) => {
    if (!isTurn(over)) { stopTurning(); return; }
    if (turning.current?.to === over) return;
    stopTurning();
    const again = (ms: number) => { turning.current = { to: over, timer: window.setTimeout(() => { if (goNow.current(over === "next" ? 1 : -1)) again(AGAIN_MS); else stopTurning(); }, ms) }; };
    again(TURN_MS);
  };
  const stop = () => { stopTurning(); edge.current?.stop(); letGo.current?.(); letGo.current = null; hold(null); };
  useEffect(() => () => { stopTurning(); edge.current?.stop(); letGo.current?.(); }, []);
  const grab = (e: PointerEvent, t: Task) => {
    ended.current = false;
    if (!p.canWrite || e.button !== 0 || e.pointerType === "touch" || holding.current) return;
    const mine = (x: PointerEvent) => holding.current?.pointer === x.pointerId;
    const move = (x: PointerEvent) => {
      const h = holding.current;
      if (!h || !mine(x)) return;
      const moved = h.moved || Math.hypot(x.clientX - h.x0, x.clientY - h.y0) > 4;
      if (!moved) return;
      if (!h.moved) setWhole(null);
      const over = placeAt(x.clientX, x.clientY);
      hold({ ...h, x: x.clientX, y: x.clientY, moved, over });
      turnWhileHeld(over);
      edge.current ??= edgeScroll(() => { const n = holding.current; if (n) hold({ ...n, over: placeAt(n.x, n.y) }); });
      edge.current.over(x.clientX, x.clientY, scroller.current && over && !isTurn(over) && over !== "none" ? [{ el: scroller.current, axis: "y" }] : []);
    };
    const up = (x: PointerEvent) => {
      const h = holding.current;
      if (!h || !mine(x)) return;
      const over = h.moved ? placeAt(x.clientX, x.clientY) : null;
      ended.current = h.moved; // the click that follows is the end of the drag
      window.setTimeout(() => { ended.current = false; }, 0);
      stop();
      if (!over || isTurn(over)) return;
      const cur = now.current.tasks.find((k) => k.id === h.task.id);
      if (!cur) return;
      if (cur.due !== h.due && !flight.current.has(cur.id)) { now.current.onSuperseded(); return; }
      quiet.current = true; // it was carried there
      moveNow.current(cur, over === "none" ? null : over);
    };
    const off = (x: PointerEvent) => { if (mine(x)) stop(); };
    const key = (x: KeyboardEvent) => { if (x.key !== "Escape" || !holding.current?.moved) return; x.preventDefault(); x.stopPropagation(); stop(); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", off); window.addEventListener("keydown", key, true);
    letGo.current = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", off); window.removeEventListener("keydown", key, true); };
    hold({ task: t, due: t.due, pointer: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, moved: false, over: null });
  };
  const dragged = held?.moved ? held : null, over = dragged?.over ?? null;

  // ---- keys: the days are one stop for Tab, and arrows go about in them
  const itemsIn = (cell: Element | null | undefined) => [...(cell?.querySelectorAll<HTMLElement>("[data-item]") ?? [])];
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
    const target = e.target as HTMLElement, cell = target.closest<HTMLElement>("[data-day]"), day = cell?.dataset.day;
    if (!cell || !day) return;
    const item = target.closest<HTMLElement>("[data-item]"), take = () => { e.preventDefault(); e.stopPropagation(); };
    if (item && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      const list = itemsIn(cell), to = list[list.indexOf(item) + (e.key === "ArrowDown" ? 1 : -1)];
      take(); (to ?? cell).focus();
      return;
    }
    if (item && e.key === "Escape") { take(); cell.focus(); return; }
    if (target === cell && (e.key === "Enter" || e.key === " ")) {
      take();
      const inIt = itemsIn(cell)[0];
      if (inIt) inIt.focus(); else if (narrow && (atDay.tasks.length || atDay.milestones.length)) root.current?.querySelector<HTMLElement>(".cal-list [data-item]")?.focus(); else if (p.canWrite && !e.repeat) add(day);
      return;
    }
    if (e.key === "t" && !e.repeat) { take(); toToday(true); return; }
    if (e.key === "c" && p.canWrite && !e.repeat) { take(); add(day); return; }
    const to = dayFor(e.key, day, mode, first);
    if (to) { take(); show(to, true); }
  };
  const keys = useRef<(e: KeyboardEvent) => (() => void) | undefined>(() => undefined);
  keys.current = (e) => {
    if (p.covered || whole || held) return;
    if (e.key === ",") return () => go(-1);
    if (e.key === ".") return () => go(1);
    if (e.key === "t" && !p.planKey) return () => toToday();
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || isTyping(e.target as HTMLElement | null)) return;
      const act = keys.current(e);
      if (act) { e.preventDefault(); act(); }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  // ---- a new task on a day
  const add = (day: string) => { if (!p.canWrite) return; setWhole(null); setChosen(day); p.onAdd(day); };
  const asked = addDayOf(p.adding), addDay = p.adding === null || !p.canWrite ? null : here(asked) ? asked as string : at;
  const wasAdding = useRef(false);
  useEffect(() => {
    if (asked && !here(asked)) { setPage(asked); setChosen(asked); }
    // The form is gone, and with it what had the keyboard: its day has it then.
    if (p.adding === null && wasAdding.current && (!document.activeElement || document.activeElement === document.body)) cellOf(at)?.focus({ preventScroll: true });
    wasAdding.current = p.adding !== null;
  }, [p.adding]);

  // ---- motion: a task goes to its new day, and the others make room for it
  const shown = (d: CalendarDay) => fitDay(d, mode === "week" ? WEEK_LINES : lines, last ?? p.selected);
  const drawn = narrow ? [] : all.flatMap((d) => shown(d).tasks.map((t) => ({ id: t.id, at: d.day })));
  useListMotion(rows, drawn.map((t) => t.id), { view: `${p.view}|${mode}|${cal.start}`, layout: drawn.map((t) => t.at).join("|"), still: quiet.current });
  useEffect(() => { quiet.current = false; }, [moving]);

  // ---- the parts
  const facts = (t: Task) => {
    const done = t.column === p.doneColumn, due = dueOf(t), c = column.get(t.column), who = assigneeKind(t) ? assigneeName(t) : "", blocked = blockedByServer(t), also = p.alsoOn?.(t.id) ?? "";
    const late = !done && isDay(due) && due < today;
    return { done, late, blocked, who, status: c?.name ?? "", dot: done ? "done" : String((c?.n ?? 0) % 5),
      label: [t.title, done ? "done" : c?.name, late ? dueInfo(due, today)?.label.toLowerCase() : "", blocked ? "blocked" : "", who, also].filter(Boolean).join(", ") };
  };
  const common = (t: Task, f: ReturnType<typeof facts>, tab: number): JSX.HTMLAttributes<HTMLButtonElement> & Record<string, unknown> => ({
    type: "button", "data-task": t.id, "data-item": "", "data-dot": f.dot, "data-done": f.done ? "" : undefined, "data-late": f.late ? "" : undefined, "data-held": dragged?.task.id === t.id ? "" : undefined, "data-sel": p.selected === t.id ? "" : undefined,
    "data-move": p.canWrite ? "" : undefined, tabIndex: tab, "aria-label": f.label, "aria-keyshortcuts": p.canWrite ? "Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown" : undefined,
    onPointerDown: (e: PointerEvent) => grab(e, t), onKeyDown: (e: KeyboardEvent) => moveKey(e, t), onClick: () => { if (ended.current) return; setWhole(null); p.onOpen(t); },
  });
  /** One line: for a day of a month. */
  const chip = (t: Task, tab: number) => {
    const f = facts(t);
    return (
      <button key={t.id} {...common(t, f, tab)} class="cal-chip" data-flip-key={t.id} title={f.label}>
        {f.done ? <Icon name="check" size={11} /> : f.late ? <Icon name="warn" size={11} /> : <i class="cal-dot" />}
        {f.blocked && <Icon name="lock" size={11} />}
        <span class="cal-chip-t">{t.title}</span>
        {f.who && <span class="cal-who"><AssigneeMark task={t} size={16} /></span>}
      </button>
    );
  };
  /** The title in full with what a person asks next: for a day of a week, a list of a day, and the tasks without a date. */
  const card = (t: Task, tab: number, o: { flip?: boolean; menu?: boolean } = {}) => {
    const f = facts(t), ms = t.milestoneId ? p.msTitles.get(t.milestoneId) : undefined;
    const button = (
      <button key={t.id} {...common(t, f, tab)} class="cal-card" {...(o.flip ? { "data-flip-key": t.id } : {})}>
        <span class="cal-card-t">{t.title}</span>
        <span class="cal-card-m">
          <span class="cal-st"><i class="cal-dot" /><span class="ell">{f.status || "No column"}</span></span>
          {f.late && <span class="cal-late"><Icon name="warn" size={11} />Overdue</span>}
          {f.blocked && <BlockedPill task={t} />}
          <WaitingMark taskId={t.id} />
          {ms && <span class="cal-in"><Icon name="flag" size={11} /><span class="ell">{ms}</span></span>}
          {f.who && <span class="cal-who"><AssigneeMark task={t} size={18} /></span>}
        </span>
      </button>
    );
    return o.menu && p.canWrite ? <div key={t.id} class="cal-line">{button}<IconButton icon="more" label={`Move ${t.title}, or change it`} haspopup="menu" size={14} onClick={(e) => { p.onMenu(t.id, e.currentTarget as Element); setWhole(null); }} /></div> : button;
  };
  const target = (m: Milestone, tab: number) => (
    <button key={`m-${m.id}`} type="button" class="cal-ms" data-item="" data-closed={m.status === "closed" ? "" : undefined} tabIndex={tab} title={`Milestone: ${m.title}`} aria-label={`Milestone ${m.title}${m.status === "closed" ? ", closed" : ""}`} onClick={() => { setWhole(null); p.onOpenMilestone(m); }}>
      <Icon name="flag" size={11} /><span class="cal-chip-t">{m.title}</span>
    </button>
  );
  const openWhole = (d: CalendarDay, by: HTMLElement) => {
    const r = (by.closest("[data-day]") ?? by).getBoundingClientRect();
    setChosen(d.day);
    setWhole({ day: d.day, x: Math.max(8, Math.min(r.left - 8, innerWidth - 316)), y: Math.max(8, r.top) });
  };
  const cell = (d: CalendarDay, col: number) => {
    const tab = d.day === at ? 0 : -1, fit = narrow ? { milestones: [], tasks: [], more: 0 } : shown(d), number = Number(d.day.slice(8)), items = d.tasks.length + d.milestones.length;
    return (
      <div key={d.day} role="gridcell" class="cal-day" data-day={d.day} data-out={d.inside ? undefined : ""} data-today={d.today ? "" : undefined} data-weekend={d.weekend ? "" : undefined} data-past={d.past ? "" : undefined}
        data-at={d.day === at ? "" : undefined} data-over={over === d.day ? "" : undefined} data-adding={addDay === d.day ? "" : undefined}
        tabIndex={tab} aria-label={dayWords(d)} aria-current={d.today ? "date" : undefined} aria-selected={d.day === at} aria-colindex={col + 1}
        onFocusIn={() => { if (chosen !== d.day) setChosen(d.day); }}
        onClick={(e: MouseEvent) => { if (ended.current || (e.target as Element).closest("button")) return; setChosen(d.day); if (!narrow && !items && p.canWrite) add(d.day); }}
        onDblClick={(e: MouseEvent) => { if (!narrow && items && !(e.target as Element).closest("button")) add(d.day); }}>
        <div class="cal-day-h">
          <span class="cal-num num">{number === 1 && !narrow && mode === "month" ? shortDay(d.day) : number}</span>
          {d.today && !narrow && <span class="cal-today">Today</span>}
          <span class="grow" />
          {!narrow && d.tasks.length > 1 && <span class="cal-sum num" aria-hidden="true">{countWord(d.tasks.length)}</span>}
          {!narrow && p.canWrite && <button type="button" class="cal-plus" tabIndex={-1} aria-label={`Add a task on ${dayShort(d.day)}`} title={`Add a task on ${dayShort(d.day)}`} onClick={() => add(d.day)}><Icon name="plus" size={12} /></button>}
        </div>
        {narrow ? items > 0 && (
          <div class="cal-dots" aria-hidden="true">{d.milestones.length > 0 && <Icon name="flag" size={10} />}{d.tasks.slice(0, 3).map((t) => <i key={t.id} class="cal-dot" data-dot={facts(t).dot} />)}{d.tasks.length > 3 && <span class="num">{d.tasks.length}</span>}</div>
        ) : (
          <div class="cal-items">
            {fit.milestones.map((m) => target(m, tab))}
            {fit.tasks.map((t) => (mode === "week" ? card(t, tab, { flip: true }) : chip(t, tab)))}
            {fit.more > 0 && <button type="button" class="cal-more" data-item="" tabIndex={tab} aria-haspopup="dialog" aria-expanded={whole?.day === d.day} aria-label={`${fit.more} more on ${dayShort(d.day)}`} onClick={(e) => openWhole(d, e.currentTarget)}>{fit.more} more</button>}
          </div>
        )}
      </div>
    );
  };

  const empty = (d: CalendarDay) => <p class="cal-none">Nothing on {d.today ? "today" : dayShort(d.day)}.</p>;
  const shut = p.folded && !narrow, left = cal.none.filter((t) => t.column !== p.doneColumn).length, undated = cal.none.slice(0, cap);
  const tray = (cal.none.length > 0 || !!dragged?.task.due) && (shut ? (
    <button type="button" class="cal-rail" data-none="" data-over={over === "none" ? "" : undefined} aria-expanded={false} title="Show the tasks without a date" onClick={() => { p.onFolded(false); want.current = () => root.current?.querySelector<HTMLElement>(".cal-tray .mini-ib"); }}>
      <Icon name="left" size={12} /><span>{dragged ? "Take the date off" : `No date · ${left}`}</span>
    </button>
  ) : (
    <section class="cal-tray" data-none="" data-over={over === "none" ? "" : undefined} aria-label={`Tasks without a date, ${left}`}>
      <div class="cal-tray-h"><h3>No date <span class="num muted">{left}</span></h3>{!narrow && <IconButton icon="right" size={13} label="Fold the tasks without a date" expanded onClick={() => { p.onFolded(true); want.current = () => root.current?.querySelector<HTMLElement>(".cal-rail"); }} />}</div>
      {dragged?.task.due ? <p class="cal-tray-p" data-drop="">Drop here to take the date off</p> : p.canWrite && !narrow && left > 0 && <p class="cal-tray-p muted">Drag one onto its day.</p>}
      <div class="cal-tray-l">
        {undated.map((t) => card(t, 0, { menu: narrow }))}
        {cal.none.length > undated.length && <Button size="sm" kind="ghost" onClick={() => setCap((n) => n + NONE_CAP)}>Show {Math.min(NONE_CAP, cal.none.length - undated.length)} more</Button>}
      </div>
    </section>
  ));

  const inPage = all.some((d) => d.inside && (d.tasks.length || d.milestones.length)), near = inPage ? null : nearestDay(p.tasks, p.milestones, all.find((d) => d.inside)?.day ?? cal.start, all.filter((d) => d.inside).at(-1)?.day ?? cal.end);
  const lateBefore = here(today) ? p.tasks.filter((t) => t.column !== p.doneColumn && isDay(dueOf(t)) && (dueOf(t) as string) < cal.start).map((t) => dueOf(t) as string).sort() : [];
  const wholeDay = whole && all.find((d) => d.day === whole.day);
  useEffect(() => { if (whole && !wholeDay) setWhole(null); }, [whole, wholeDay]);
  const shutWhole = () => { const day = whole?.day; setWhole(null); if (day) want.current = () => cellOf(day)?.querySelector<HTMLElement>(".cal-more") ?? cellOf(day); };

  const form = addDay && p.addForm(addDay), addAt = addDay ? all.findIndex((d) => d.day === addDay) : -1, addCol = addAt % 7, addRow = Math.floor(addAt / 7), low = addRow >= cal.weeks.length / 2 && cal.weeks.length > 1;
  // The form stands by its day: under its number, or over its foot in the lower half, on the side that has room.
  const formAt: JSX.CSSProperties = { ...(addCol < 4 ? { left: `calc(${addCol} / 7 * 100% + var(--sp-1))` } : { right: `calc(${6 - addCol} / 7 * 100% + var(--sp-1))` }), ...(low ? { bottom: `calc(${cal.weeks.length - 1 - addRow} / ${cal.weeks.length} * 100% + var(--sp-1))` } : { top: `calc(${addRow} / ${cal.weeks.length} * 100% + var(--hit-lg))` }) };

  return (
    <section ref={root} class="cal" aria-label="Calendar" data-mode={mode} data-narrow={narrow ? "" : undefined} data-dragging={dragged ? "" : undefined}>
      <div class="cal-bar" data-mini-region="calendar" data-mini-region-label="Calendar">
        <h2 tabIndex={-1}>{pageName(pageDay, mode, first)}</h2>
        <span class="cal-turn">
          <span data-turn="prev" data-over={over === "prev" ? "" : undefined}><IconButton icon="left" label={mode === "week" ? "Week before" : "Month before"} shortcut="," onClick={() => go(-1)} /></span>
          <span data-turn="next" data-over={over === "next" ? "" : undefined}><IconButton icon="right" label={mode === "week" ? "Week after" : "Month after"} shortcut="." onClick={() => go(1)} /></span>
        </span>
        <Button size="sm" onClick={() => toToday()} title={dayName(today)}>Today</Button>
        <span class="grow" />
        {lateBefore.length > 0 && <Button size="sm" kind="ghost" icon="warn" class="cal-before" title="Open tasks from before these days" onClick={() => show(lateBefore.at(-1) as string, false)}>{lateBefore.length} overdue earlier</Button>}
        {p.onMode && <Segmented<CalendarMode> kind="choice" label="Show" value={mode} onChange={(m) => { if (!p.leaveAdd()) return; turns.current++; setWhole(null); setPage(at === today ? null : at); setChosen(at); p.onMode?.(m); p.say(pageName(at, m, first)); }} items={[{ value: "month", label: "Month" }, { value: "week", label: "Week" }]} />}
      </div>
      {nothing && p.noMatches}
      {!inPage && near && <p class="cal-hint"><span>Nothing in {mode === "month" ? dayLabel(pageDay, { month: "long" }) : "these days"}.</span> <Button size="sm" kind="ghost" onClick={() => show(near, false)}>Go to {shortDay(near)}{near.slice(0, 4) === today.slice(0, 4) ? "" : `, ${near.slice(0, 4)}`}</Button></p>}
      <div class="cal-body">
        <div class="cal-main" ref={scroller}>
          <div class="cal-sheet">
          <div class="cal-grid" role="grid" aria-label={`${pageName(pageDay, mode, first)}. Arrow keys go from day to day`} aria-colcount={7} onKeyDown={onKey}>
            <div class="cal-wd" role="row">{(cal.weeks[0] ?? []).map((d) => <span key={d.day} role="columnheader" data-weekend={d.weekend ? "" : undefined} aria-label={dayLabel(d.day, { weekday: "long" })}>{dayLabel(d.day, { weekday: narrow ? "narrow" : "short" })}</span>)}</div>
            <div class="cal-weeks" role="rowgroup" ref={rows}>{cal.weeks.map((w) => <div key={w[0]?.day} class="cal-row" role="row">{w.map(cell)}</div>)}</div>
          </div>
          {form && !narrow && addDay && <div class="cal-over"><div class="cal-add" style={formAt} role="group" aria-label={`New task on ${dayName(addDay)}`}><p class="cal-add-h">{dayShort(addDay)}</p>{form}</div></div>}
          </div>
          {narrow && (
            <section class="cal-list" aria-label={dayWords(atDay)}>
              <div class="cal-list-h"><h3>{atDay.today ? `Today, ${dayShort(at)}` : dayShort(at)}</h3><span class="grow" />{p.canWrite && !form && <Button size="sm" kind="ghost" icon="plus" label={`Add a task on ${dayShort(at)}`} onClick={() => add(at)}>Add task</Button>}</div>
              {atDay.milestones.map((m) => target(m, 0))}
              {atDay.tasks.map((t) => card(t, 0, { menu: true }))}
              {!atDay.tasks.length && !atDay.milestones.length && !form && empty(atDay)}
              {form}
            </section>
          )}
          {narrow && tray}
        </div>
        {!narrow && tray}
      </div>
      <div class="cal-probe" ref={probe} aria-hidden="true" />
      {whole && wholeDay && (
        <Popover x={whole.x} y={whole.y} width={300} label={dayWords(wholeDay)} role="dialog" modal ownPlace onClose={shutWhole}>
          <div class="cal-whole">
            <div class="cal-list-h"><h3>{dayShort(wholeDay.day)}</h3><span class="muted num">{countWord(wholeDay.tasks.length)}</span><span class="grow" />{p.canWrite && <IconButton icon="plus" size={13} label={`Add a task on ${dayShort(wholeDay.day)}`} onClick={() => add(wholeDay.day)} />}</div>
            {wholeDay.milestones.map((m) => target(m, 0))}
            {wholeDay.tasks.map((t) => card(t, 0, { menu: true }))}
          </div>
        </Popover>
      )}
      {dragged && <div class="cal-ghost" aria-hidden="true" style={{ left: `${dragged.x}px`, top: `${dragged.y}px` }}><span class="ell">{dragged.task.title}</span>{over && !isTurn(over) && <span class="num">{over === "none" ? "No date" : dayShort(over)}</span>}</div>}
    </section>
  );
}
