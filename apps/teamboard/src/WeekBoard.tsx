// The week on the board (Labs): the same cards as the board, by the day they are due. A card is dragged to a day, moved with
// Alt and an arrow, or by its own "Move to" menu, and each move is the board's own change of a date, with its rules and its
// undo. What slipped can be spread over the days ahead: that is shown on the days first and saved with one press. week.ts
// says where each task stands; this file draws it and keeps nothing but whether the weekend shows, on this device.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChildren, RefObject } from "preact";
import { mini } from "@mini/sdk";
import { Button, Chip, Field, Icon, IconButton, MenuItem, MenuSep, Popover, useSettle, SETTLE_SM } from "@mini/kit";
import { useBoardMotion } from "./boardMotion";
import { assigneeKind, isBotTask } from "./core";
import type { Column, Task } from "./core";
import { isTyping } from "./keys";
import type { KvStore } from "./personal";
import { addDays, isDay, weekStart } from "./plan";
import { moveEach, putBack } from "./planDates";
import type { DateBoard } from "./planDates";
import type { Several } from "./SelectBar";
import type { Changed } from "./severalTasks";
import { busyOn, isMine } from "./todayPicks";
import type { Span } from "./todayPicks";
import { WEEK_KEY, addDayOf, dayBeside, dayWords, eventWords, fullWords, headWords, layWeek, loadOf, longDay, moveDays, openMinutes, planWords, rangeWords, readWeekend, spreadOver, spreadTasks, spreadWords, takenMinutes, tasksWord, weekName } from "./week";
import type { WeekDay } from "./week";
import "./week.css";

const EVENTS = "schedule.events.list.v1";
/** Tasks shown under No date and under Later, and under Slipped, before "Show n more". */
const CAP = 20, SLIPPED_CAP = 40;
const NARROW = "(max-width: 700px)";

/** What a card shows here on top of what it shows on the board. */
export interface WeekCard { status: string; /** Which column it is in, for its dot, or "done". */ dot: number | "done"; due: boolean; proposed: boolean; canMove: boolean; menuOpen: boolean; onMenu: (e: MouseEvent) => void; onKey: (e: KeyboardEvent, t: Task) => void }

export interface WeekBoardProps {
  /** The tasks that pass the board's search and filters, and every task on it. */
  tasks: Task[]; all: Task[];
  columns: Column[]; doneColumn: string | undefined; today: string; meId: string; personal: boolean; canWrite: boolean;
  /** Names the filters: when it changes the cards are other cards. */
  view: string;
  store: KvStore;
  lengths: ReadonlyMap<string, number>;
  /** Draws one card, as the board does. */
  card: (t: Task, w: WeekCard) => ComponentChildren;
  /** Plain arrows on a card go to the one beside it. */
  onKeyGo: (e: KeyboardEvent) => void;
  drag: { id: string } | null; grip: RefObject<{ x: number; y: number }>; onDragEnd: () => void;
  /** Saves one new date with the board's own undo. Nothing comes back when it was not saved (the board said why). */
  onMove: (t: Task, due: string | null) => Promise<Task | undefined>;
  dates: DateBoard;
  onDatesEnd: (changed: number, failed: boolean) => void;
  several: Several;
  /** Where the board is adding a task, the form for it, and how to leave it (false: something is still written there). */
  adding: string | null; onAdd: (day: string) => void; addForm: (day: string) => ComponentChildren; leaveAdd: () => boolean;
  /** A spread is being looked at: its own button is the one to press. */
  onProposing: (on: boolean) => void;
  /** The board has an undo of its own up. */
  hasUndo: boolean; clearUndo: () => void;
  /** Something above the week has the keyboard. */
  covered: boolean;
  say: (words: string) => void;
}

function useNarrow(): boolean {
  const query = () => (typeof matchMedia === "function" ? matchMedia(NARROW) : null);
  const [narrow, setNarrow] = useState(() => !!query()?.matches);
  useEffect(() => {
    const m = query(), on = () => setNarrow(!!m?.matches);
    on();
    m?.addEventListener?.("change", on);
    return () => m?.removeEventListener?.("change", on);
  }, []);
  return narrow;
}

/** When the person is busy on each day from `from` to `to`, as Schedule says. Null: no Schedule here, or it could not say. Nothing is asked when `from` is after `to`. */
function useBusy(from: string, to: string): ReadonlyMap<string, Span[]> | null {
  const [read, setRead] = useState<{ from: string; to: string; days: Map<string, Span[]> | null } | null>(null);
  useEffect(() => {
    if (from > to) return;
    let live = true, turn = 0;
    const go = async () => {
      const mine = ++turn;
      // Which actions are here is asked first, so an app that is not installed is never asked.
      const list = await mini.cap<{ actions?: { id?: unknown }[] }>("actions.invoke", "list", {}).catch(() => null);
      const has = Array.isArray(list?.actions) && list.actions.some((a) => a?.id === EVENTS);
      const answer = has && live ? await mini.call<{ truncated?: unknown }>(EVENTS, { from, to, limit: 100 }).catch(() => null) : null;
      if (!live || mine !== turn) return;
      let days: Map<string, Span[]> | null = new Map();
      for (let d = from; d <= to; d = addDays(d, 1)) {
        const spans = answer?.truncated === true ? null : busyOn(answer, d);
        if (!spans) { days = null; break; }
        days.set(d, spans);
      }
      setRead({ from, to, days });
    };
    void go();
    const again = () => void go(), off = mini.on("visibility", (visible) => { if (visible) again(); });
    window.addEventListener("focus", again);
    return () => { live = false; off(); window.removeEventListener("focus", again); };
  }, [from, to]);
  return read && read.from === from && read.to === to ? read.days : null;
}

interface Menu { x: number; y: number; id: string; form: boolean }
type Place = "slipped" | "rest" | string;

export function WeekBoard(p: WeekBoardProps) {
  const { today } = p;
  const root = useRef<HTMLElement>(null), cols = useRef<HTMLDivElement>(null);
  const narrow = useNarrow();
  /** The week looked at, or null for this week, whatever day it gets. */
  const [at, setAt] = useState<string | null>(null);
  const monday = at ?? weekStart(today);
  const [weekend, setWeekend] = useState(false);
  const [overOpen, setOverOpen] = useState(false);
  const [restOpen, setRestOpen] = useState(false);
  const [caps, setCaps] = useState<ReadonlyMap<string, number>>(() => new Map());
  const [pick, setPick] = useState<Place | null>(null);
  const [over, setOver] = useState<Place | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  /** Dates on their way to the board: the card is on its new day from the first moment. */
  const [moving, setMoving] = useState<ReadonlyMap<string, string | null>>(() => new Map());
  /** The days a spread proposes, while it is looked at. Nothing of it is saved yet. */
  const [plan, setPlan] = useState<ReadonlyMap<string, string> | null>(null);
  const [saving, setSaving] = useState<"spread" | "undo" | null>(null);
  const [said, setSaid] = useState<{ text: string; notes: string[]; undo: Changed[] } | null>(null);
  const now = useRef(p);
  now.current = p;
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; now.current.onProposing(false); }; }, []);
  useEffect(() => p.onProposing(!!plan), [!!plan]);
  useEffect(() => { let on = true; p.store.get(WEEK_KEY).then((raw) => { if (on) setWeekend(readWeekend(raw)); }, () => {}); return () => { on = false; }; }, [p.store]);

  const byId = useMemo(() => new Map(p.tasks.map((t) => [t.id, t])), [p.tasks]);
  // A proposal stands only for a task that is still open and still past its date.
  const proposed = useMemo(() => new Map([...plan ?? []].filter(([id]) => { const t = byId.get(id); return !!t && t.column !== p.doneColumn && isDay(t.due) && t.due < today; })), [plan, byId, p.doneColumn, today]);
  const dueOf = (t: Task) => proposed.get(t.id) ?? (moving.has(t.id) ? moving.get(t.id) ?? null : t.due);
  const lay = (from: string) => layWeek({ tasks: p.tasks, columns: p.columns, doneColumn: p.doneColumn, today, monday: from, weekend, dueOf });
  const week = useMemo(() => lay(monday), [p.tasks, p.columns, p.doneColumn, today, monday, weekend, proposed, moving]);
  const days = useMemo(() => (overOpen ? [...week.over, ...week.days] : week.days), [week, overOpen]);

  const lastDay = addDays(monday, 6), busy = useBusy(week.now === "ahead" ? monday : today, lastDay);
  const clock = new Date(), minute = clock.getHours() * 60 + clock.getMinutes();
  const left = (day: string, from = busy) => openMinutes(day, today, minute, from?.get(day) ?? []);
  const full = fullWords(week.days, p.lengths, (day) => (busy ? left(day) : null));

  const rest = week.none.length + week.before.length + week.later.length;
  const places: Place[] = [...(week.slipped.length ? ["slipped"] : []), ...week.over.map((d) => d.day), ...week.days.map((d) => d.day), "rest"];
  const first = week.days.find((d) => d.today || !d.past)?.day ?? week.days[0]?.day ?? "rest";
  const shownPlace = pick !== null && places.includes(pick) ? pick : first;

  // ---- where the keyboard goes when what was pressed is gone
  const want = useRef<(() => HTMLElement | null | undefined) | null>(null);
  useLayoutEffect(() => {
    const find = want.current;
    want.current = null;
    find?.()?.focus({ preventScroll: true });
  });
  const find = (sel: string) => root.current?.querySelector<HTMLElement>(sel);

  // ---- motion: the board's own, and another week settles in
  const rowsOf = (place: Place): Task[] => {
    if (place === "slipped") return capped("slipped", week.slipped);
    if (place === "rest") return restOpen || narrow ? [...capped("none", week.none), ...capped("before", week.before), ...capped("later", week.later)] : [];
    const d = [...week.over, ...week.days].find((x) => x.day === place);
    return d ? [...d.open, ...d.done] : [];
  };
  const capped = (id: string, tasks: Task[]) => { const cap = caps.get(id) ?? (id === "slipped" ? SLIPPED_CAP : CAP); return tasks.length > cap + 1 ? tasks.slice(0, cap) : tasks; };
  const drawn: Place[] = narrow ? [shownPlace] : places.filter((x) => overOpen || !week.over.some((d) => d.day === x));
  const land = useBoardMotion(cols, drawn.map((id) => ({ id, cards: rowsOf(id).map((t) => t.id) })), JSON.stringify([p.view, monday, narrow && shownPlace]));
  const turns = useRef(0);
  useSettle(cols, turns.current, SETTLE_SM);
  // Where days, or the cards of one, are hidden past an edge, that edge fades, as the board's columns do.
  const cue = () => {
    const el = cols.current;
    el?.toggleAttribute("data-more-start", el.scrollLeft > 1);
    el?.toggleAttribute("data-more-end", el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
    for (const b of el?.querySelectorAll<HTMLElement>(".col-body") ?? []) {
      b.toggleAttribute("data-more-up", b.scrollTop > 1);
      b.toggleAttribute("data-more-down", b.scrollTop + b.clientHeight < b.scrollHeight - 1);
    }
  };
  useEffect(() => {
    cue();
    if (!cols.current || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(cue);
    ro.observe(cols.current);
    return () => ro.disconnect();
  }, [narrow]);
  useEffect(cue);

  useEffect(() => { if (narrow) find('.wk-tab[aria-pressed="true"]')?.scrollIntoView?.({ block: "nearest", inline: "nearest" }); }, [narrow, shownPlace]);

  // ---- another week
  const go = (to: string | null) => {
    if (!p.leaveAdd()) return;
    const next = to === weekStart(today) ? null : to;
    turns.current++;
    // A card that had the keyboard may not be on that week: its name has it then, so the next key is still for the week.
    if (cols.current?.contains(document.activeElement)) want.current = () => (!document.activeElement || document.activeElement === document.body ? find(".wk-bar > h2") : null);
    setAt(next); setPick(null); setOverOpen(false); setMenu(null);
    const from = next ?? weekStart(today);
    p.say(`${weekName(from, today)}, ${rangeWords(from, addDays(from, 4))}`);
  };
  const showWeekend = () => {
    const next = !weekend;
    setWeekend(next);
    void p.store.set(WEEK_KEY, { v: 1, weekend: next }).catch(() => { /* it holds until the board closes */ });
  };

  // ---- one card to another day
  const wanted = useRef(new Map<string, string | null>()), flight = useRef(new Set<string>());
  const send = async (t: Task) => {
    const id = t.id;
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
    // While a spread is looked at, what slipped only changes in what is proposed.
    if (plan && (proposed.has(t.id) || (isDay(t.due) && t.due < today && !moving.has(t.id)))) {
      setPlan((x) => { const n = new Map(x); if (to === null || to < today) n.delete(t.id); else n.set(t.id, to); return n; });
      p.say(to === null ? `${t.title} stays as it is` : `${t.title}: ${dayWords(to, today)}`);
      return;
    }
    wanted.current.set(t.id, to);
    setMoving((m) => new Map(m).set(t.id, to));
    void send(t);
  };
  const onKey = (e: KeyboardEvent, t: Task) => {
    if (!e.altKey) { p.onKeyGo(e); return; }
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    if (!p.canWrite || t.column === p.doneColumn) return;
    const to = dayBeside(isDay(dueOf(t)) ? dueOf(t) : null, e.key === "ArrowRight" ? 1 : -1, week, today);
    if (to === null) { p.say(e.key === "ArrowLeft" ? "There is no earlier day to move it to" : "There is no later day beside it. Use Move to for another date."); return; }
    // The keyboard stays with the card, so the week and the day follow it.
    if (!week.days.some((d) => d.day === to)) { if (!p.leaveAdd()) return; turns.current++; setAt(weekStart(to) === weekStart(today) ? null : weekStart(to)); }
    setPick(to);
    want.current = () => [...(cols.current?.querySelectorAll<HTMLElement>("[data-task]") ?? [])].find((el) => el.dataset.task === t.id);
    moveTo(t, to);
  };
  const dropAt = (e: DragEvent, place: Place) => {
    const id = p.drag?.id, t = id ? byId.get(id) : undefined;
    e.preventDefault();
    setOver(null);
    p.onDragEnd();
    if (!t) return;
    const to = place === "rest" || place === "slipped" ? null : place;
    if (!plan && p.several.has(t.id) && p.several.selected.length > 1) { void p.several.change({ kind: "due", to }, ""); return; }
    const grip = p.grip.current;
    if (grip) land(t.id, { x: e.clientX - grip.x, y: e.clientY - grip.y });
    moveTo(t, to);
  };
  /** What makes a place take the card that is dragged. Days that are over take none. */
  const drop = (place: Place) => {
    const id = p.drag?.id;
    if (!id || (place === "slipped" ? !proposed.has(id) : place !== "rest" && place < today)) return {};
    return {
      onDragOver: (e: DragEvent) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "move"; if (over !== place) setOver(place); },
      onDragLeave: (e: DragEvent) => { if (!(e.currentTarget as Element).contains(e.relatedTarget as Node | null)) setOver((cur) => (cur === place ? null : cur)); },
      onDrop: (e: DragEvent) => dropAt(e, place),
    };
  };
  const lit = (place: Place) => !!p.drag && over === place;

  // ---- spreading what slipped
  const spread = spreadOver(monday, today, minute);
  const mine = (t: Task) => isMine(t, p.meId, p.personal) || (!p.personal && !isBotTask(t) && assigneeKind(t) === null);
  const slippedMine = week.slipped.filter(mine), others = week.slipped.length - slippedMine.length;
  // The days it goes to may be in the week after the one that is read already.
  const offered = p.canWrite && slippedMine.length > 0, ahead = useBusy(offered ? spread.days[0] ?? today : "1", offered ? spread.days.at(-1) ?? today : "0");
  const propose = () => {
    if (!p.leaveAdd()) return;
    const rooms = spread.days.map((day) => ({ day, open: left(day, ahead), taken: loadOf(p.all.filter((t) => t.column !== p.doneColumn && dueOf(t) === day && isMine(t, p.meId, p.personal)), p.lengths) }));
    const days = spreadTasks(slippedMine, rooms, p.lengths);
    if (!days.size) return;
    setSaid(null); setPlan(days); setPick([...days.values()].sort()[0] ?? null); p.clearUndo(); // one thing to take back at a time
    if (spread.monday !== monday) { setAt(spread.monday === weekStart(today) ? null : spread.monday); }
    p.say(`${planWords([...days.values()], today)} Nothing has changed yet.`);
    want.current = () => find(".wk-note .btn.primary");
  };
  const cancel = () => { setPlan(null); p.say("Nothing was changed"); want.current = () => find(".wk-spread") ?? find("[data-task]"); };
  const apply = async () => {
    const seen = [...proposed.keys()].flatMap((id) => byId.get(id) ?? []);
    if (!seen.length || saving) return;
    setSaving("spread");
    const to = new Map(proposed), r = await moveEach(seen, (t) => to.get(t.id) ?? null, now.current.dates);
    now.current.onDatesEnd(r.changed.length, r.notes.size > 0);
    if (!live.current) return;
    const text = spreadWords(r.changed.length, r.notes.size);
    setSaving(null); setPlan(null); setSaid({ text, notes: [...r.notes.values()], undo: r.changed });
    p.say(text);
    want.current = () => find(".wk-note button");
  };
  const undo = async () => {
    const back = said?.undo;
    if (!back?.length || saving) return;
    setSaving("undo");
    const r = await putBack([...back].reverse(), null, now.current.dates);
    now.current.onDatesEnd(r.changed.length, r.notes.size > 0);
    if (!live.current) return;
    const text = `${tasksWord(r.changed.length)} put back.`;
    setSaving(null); setSaid(r.notes.size ? { text, notes: [...r.notes.values()], undo: [] } : null);
    p.say(text);
    want.current = () => find(".wk-spread") ?? find("[data-task]");
  };

  // ---- keys of the week: another one, back to this one, and what the spread did
  const keys = useRef<(e: KeyboardEvent) => (() => void) | undefined>(() => undefined);
  keys.current = (e) => {
    if (p.covered || menu || p.drag) return;
    if (e.key === ",") return () => go(addDays(monday, -7));
    if (e.key === ".") return () => go(addDays(monday, 7));
    if (e.key === "w" && at !== null) return () => go(null);
    if (e.key === "z" && !p.hasUndo && said?.undo.length) return () => void undo();
    if (e.key === "Escape" && plan && !saving) return cancel;
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || isTyping(e.target as HTMLElement | null)) return;
      const act = keys.current(e);
      if (!act) return;
      e.preventDefault(); act();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  // ---- a new task on a day
  const canAdd = (d: WeekDay) => p.canWrite && !d.past;
  const asked = addDayOf(p.adding);
  const addDay = p.adding === null || saving ? null : week.days.find((d) => d.day === asked && !d.past)?.day ?? week.days.find((d) => !d.past)?.day ?? null;
  useEffect(() => {
    if (p.adding === null) return;
    if (addDay) setPick(addDay); else setAt(null); // an earlier week takes no new task: this one does
  }, [p.adding, addDay]);

  // ---- the parts
  const column = new Map(p.columns.map((c, n) => [c.id, { name: c.name, n }]));
  const cards = (tasks: Task[], label: string, due: boolean) => (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back.
    <ul class="col-cards" role="list" aria-label={label}>
      {tasks.map((t) => {
        const c = column.get(t.column), done = t.column === p.doneColumn, minutes = p.lengths.get(t.id);
        return p.card(t, {
          status: `${c?.name ?? ""}${minutes && !done ? ` · ${minutes < 60 ? `${minutes} min` : `${minutes / 60} hr`}` : ""}`, dot: done ? "done" : c?.n ?? 0, due: due || proposed.has(t.id), proposed: proposed.has(t.id),
          canMove: p.canWrite && !done && !saving, menuOpen: menu?.id === t.id, onKey,
          onMenu: (e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu?.id === t.id ? null : { x: Math.max(8, r.right - 240), y: r.bottom + 4, id: t.id, form: false }); },
        });
      })}
    </ul>
  );
  const dayColumn = (d: WeekDay) => {
    const words = headWords(d, p.lengths), taken = busy && !d.past ? eventWords(takenMinutes(busy.get(d.day) ?? [])) : "", why = full.get(d.day), name = longDay(d.day);
    const adding = addDay === d.day, nothing = d.open.length + d.done.length === 0;
    return (
      <section key={d.day} class={`col wk-day${lit(d.day) ? " over" : ""}`} data-day={d.day} data-today={d.today ? "" : undefined} data-past={d.past ? "" : undefined} aria-current={d.today ? "date" : undefined}
        aria-label={[`${name}, ${rangeDay(d.day)}`, d.today ? "today" : "", words || "no tasks", why ?? ""].filter(Boolean).join(", ")} {...drop(d.day)}>
        <div class="col-head wk-head">
          <h3 class="wk-name"><span>{name}</span> <span class="num">{Number(d.day.slice(8))}</span></h3>
          {d.today && <span class="wk-today">Today</span>}
          {(words || taken) && <p class="wk-sub num">{words}{words && taken && <br />}{taken && <span class="wk-events">{taken}</span>}</p>}
          {why && <p class="wk-full"><Icon name="warn" size={12} /> {why}</p>}
        </div>
        <div class="col-body">
          {d.open.length > 0 && cards(d.open, `Tasks for ${name}`, false)}
          {d.done.length > 0 && cards(d.done, `Done, due ${name}`, false)}
          {adding && p.addForm(d.day)}
          {nothing && !adding && !canAdd(d) && <p class="wk-none">Nothing due</p>}
        </div>
        {canAdd(d) && !adding && <button type="button" class="col-add" aria-label={`Add a task for ${name}`} onClick={() => p.onAdd(d.day)}>
          <Icon name="plus" size={12} /> {nothing ? `Add a task for ${name}` : "Add task"}
        </button>}
      </section>
    );
  };
  const more = (id: string, tasks: Task[]) => {
    const cut = capped(id, tasks).length;
    return cut < tasks.length && <Button size="sm" kind="ghost" onClick={() => setCaps((c) => new Map(c).set(id, cut + 30))}>Show {Math.min(30, tasks.length - cut)} more</Button>;
  };
  const slipped = () => (
    <section key="slipped" class={`col wk-slipped${lit("slipped") ? " over" : ""}`} aria-label={`Slipped, ${tasksWord(week.slipped.length)} past their date`} {...drop("slipped")}>
      <div class="col-head wk-head">
        <h3 class="wk-name">Slipped <span class="num">{week.slipped.length}</span></h3>
        <p class="wk-sub">Past their date</p>
        {offered && !plan && <Button size="sm" class="wk-spread" disabled={!!saving} onClick={propose}>{spread.label}</Button>}
      </div>
      <div class="col-body">{cards(capped("slipped", week.slipped), "Tasks past their date", true)}{more("slipped", week.slipped)}</div>
    </section>
  );
  const group = (id: string, title: string, tasks: Task[], due: boolean) => {
    const cut = capped(id, tasks);
    return <div class="wk-group" key={id}>
      <h4>{title} <span class="num wk-n">{tasks.length}</span></h4>
      {tasks.length > 0 && cards(cut, title, due)}
      {more(id, tasks)}
    </div>;
  };
  const restWords = [week.none.length ? `No date ${week.none.length}` : "No date", week.before.length ? `Before ${week.before.length}` : "", week.later.length ? `Later ${week.later.length}` : ""].filter(Boolean).join(" · ");
  const toggleRest = (open: boolean) => { setRestOpen(open); want.current = () => { if (open) find(".wk-rest")?.scrollIntoView?.({ block: "nearest", inline: "nearest" }); return find(open ? ".wk-rest .mini-ib" : ".wk-rail-rest"); }; };
  const drawer = () => (!restOpen && !narrow ? (
    <div key="rest" class="wk-rail-wrap">
      <button type="button" class={`wk-rail wk-rail-rest${lit("rest") ? " over" : ""}`} aria-expanded={false} aria-label={`Not on these days: ${restWords}`} title={p.drag ? "Drop here to take the date off" : "Show tasks with no date and later ones"} onClick={() => toggleRest(true)} {...drop("rest")}>
        <Icon name="left" size={12} /><span class="num">{p.drag ? "Take the date off" : restWords}</span>
      </button>
    </div>
  ) : (
    <section key="rest" class={`col wk-rest${lit("rest") ? " over" : ""}`} aria-label={`Not on these days, ${tasksWord(rest)}`} {...drop("rest")}>
      {!narrow && <div class="col-head wk-head"><h3 class="wk-name">Not on these days</h3><IconButton icon="right" label="Fold the tasks that are not on these days" expanded size={13} onClick={() => toggleRest(false)} /></div>}
      <div class="col-body">
        {group("none", "No date", week.none, false)}
        {week.before.length > 0 && group("before", "Before these days", week.before, true)}
        {week.later.length > 0 && group("later", "Later", week.later, true)}
      </div>
    </section>
  ));
  const overDone = week.over.reduce((sum, d) => sum + d.done.length, 0), from = week.over[0], to = week.over.at(-1);
  const short = (day: string) => longDay(day).slice(0, 3);
  const overWords = from && to ? `${from === to ? longDay(from.day) : `${short(from.day)} to ${short(to.day)}`}${overDone ? ` · ${overDone} done` : ""}` : "";
  const weekDone = [...week.over, ...week.days].reduce((sum, d) => sum + d.done.length, 0), weekAll = weekDone + week.days.reduce((sum, d) => sum + d.open.length, 0);

  const menuTask = menu ? byId.get(menu.id) : undefined, menuDue = menuTask ? dueOf(menuTask) : null;
  useEffect(() => { if (menu && !menuTask) setMenu(null); }, [menu, menuTask]);
  const choose = (to: string | null) => { setMenu(null); if (menuTask) moveTo(menuTask, to); };

  return (
    <section ref={root} class="wk" aria-label="The week">
      <div class="wk-bar" data-mini-region="week" data-mini-region-label="Week">
        <h2 tabIndex={-1}>{weekName(monday, today)}</h2>
        <span class="wk-range num">{rangeWords(monday, addDays(monday, week.days.some((d) => d.weekend) ? 6 : 4))}{weekAll > 0 && !plan && ` · ${weekDone} of ${weekAll} done`}</span>
        <span class="grow" />
        <Chip pressed={weekend} title="Always show Saturday and Sunday" onClick={showWeekend}>Weekend</Chip>
        {at !== null && <Button size="sm" onClick={() => go(null)} title="Back to this week (W)">This week</Button>}
        <IconButton icon="left" label="Week before" shortcut="," onClick={() => go(addDays(monday, -7))} />
        <IconButton icon="right" label="Week after" shortcut="." onClick={() => go(addDays(monday, 7))} />
      </div>
      {plan ? (
        <section class="wk-note" aria-label="Spread what slipped">
          <div class="wk-note-line">
            <p><b class="num">{planWords([...proposed.values()], today)}</b> <span>Nothing has changed yet. Move a card to change its day.{others > 0 && ` ${others} that ${others === 1 ? "is" : "are"} with someone else ${others === 1 ? "stays" : "stay"} in Slipped.`}</span></p>
            <span class="wk-note-acts"><Button size="sm" disabled={!!saving} onClick={cancel}>Cancel</Button>
            <Button size="sm" kind="primary" busy={!!saving} disabled={!proposed.size || !!saving} onClick={() => void apply()}>{saving ? "Moving…" : `Move ${tasksWord(proposed.size)}`}</Button></span>
          </div>
        </section>
      ) : said && (
        <section class="wk-note" aria-label="What was moved">
          <div class="wk-note-line">
            <p><b>{said.text}</b></p>
            {said.undo.length > 0 && <Button size="sm" busy={!!saving} disabled={!!saving} onClick={() => void undo()}>{saving ? "Putting back…" : "Undo"}</Button>}
            <IconButton icon="x" label="Dismiss" size={12} onClick={() => { setSaid(null); want.current = () => find(".wk-spread") ?? find("[data-task]"); }} />
          </div>
          {said.notes.length > 0 && <ul class="wk-notes" aria-label="Not moved">{said.notes.map((w, i) => <li key={`${i} ${w}`}>{w}</li>)}</ul>}
        </section>
      )}
      {narrow && (
        <ol class="wk-strip" aria-label="Days">
          {places.map((id) => {
            const d = [...week.over, ...week.days].find((x) => x.day === id);
            const n = d ? d.open.length : id === "rest" ? rest : week.slipped.length;
            const top = d ? short(d.day) : id === "rest" ? "Other" : "Slipped", name = d ? `${d.today ? "Today, " : ""}${longDay(d.day)}` : id === "rest" ? "No date and other weeks" : "Slipped";
            return <li key={id}><button type="button" class={`wk-tab${lit(id) ? " over" : ""}`} aria-pressed={id === shownPlace} aria-label={`${name}, ${tasksWord(n)}`} data-today={d?.today ? "" : undefined} data-past={d?.past ? "" : undefined} data-slipped={id === "slipped" ? "" : undefined}
              onClick={() => { if (p.leaveAdd()) { turns.current++; setPick(id); } }} {...drop(id)}>
              <span class="wk-tab-top">{top}{d && <> <span class="num">{Number(d.day.slice(8))}</span></>}</span><b class="num">{n || <span class="wk-tab-none">·</span>}</b>
            </button></li>;
          })}
        </ol>
      )}
      <div ref={cols} class="tb-cols wk-cols" data-mini-region="columns" data-mini-region-label="Days of the week" data-narrow={narrow ? "" : undefined} onScrollCapture={cue}>
        {narrow ? (shownPlace === "slipped" ? slipped() : shownPlace === "rest" ? drawer() : [...week.over, ...week.days].filter((d) => d.day === shownPlace).map(dayColumn)) : <>
          {week.slipped.length > 0 && slipped()}
          {week.over.length > 0 && <div key="over" class="wk-rail-wrap">
            <button type="button" class="wk-rail" aria-expanded={overOpen} aria-label={`Days that are over: ${overWords}`} title={overOpen ? "Fold the days that are over" : "Show the days that are over"} onClick={() => setOverOpen(!overOpen)}>
              <Icon name={overOpen ? "left" : "right"} size={12} /><span class="num">{overWords}</span>
            </button>
          </div>}
          {days.map(dayColumn)}
          {drawer()}
        </>}
      </div>
      {menu && menuTask && !menu.form && <Popover x={menu.x} y={menu.y} width={240} label={`Move ${menuTask.title} to`} onClose={() => setMenu(null)}>
        {moveDays(week, today).map((d) => <MenuItem key={d.day} check={menuDue === d.day} sub={d.sub} onClick={() => choose(d.day)}>{d.label}</MenuItem>)}
        <MenuItem onClick={() => setMenu({ ...menu, form: true })}>Pick a date…</MenuItem>
        <MenuSep />
        <MenuItem check={menuDue === null} onClick={() => choose(null)}>{proposed.has(menuTask.id) ? "Leave it as it is" : "No date"}</MenuItem>
      </Popover>}
      {menu?.form && menuTask && <Popover role="dialog" modal x={menu.x} y={menu.y} width={240} label="Pick a date" onClose={() => setMenu(null)}>
        <DateForm start={menuDue ?? ""} onSet={choose} />
      </Popover>}
    </section>
  );
}

const rangeDay = (day: string): string => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });

function DateForm({ start, onSet }: { start: string; onSet: (day: string) => void }) {
  const [day, setDay] = useState(start);
  return (
    <form class="col-room-form" noValidate onSubmit={(e) => { e.preventDefault(); if (isDay(day)) onSet(day); }}>
      <Field label="New date" type="date" value={day} onInput={setDay} />
      <div class="col-room-acts"><Button size="sm" kind="primary" type="submit" disabled={!isDay(day)}>Move</Button></div>
    </form>
  );
}
