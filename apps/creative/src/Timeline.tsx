// A session's cards on a timeline (cardDays.ts): a row for each card and a bar from the day it starts to the day it ends, in the colour of
// whoever has it. Bars are dragged and stretched with a mouse or pen, moved with the keyboard, and changed in a small panel that opens from
// any of them, which is the way with a finger too. In a narrow window it is a list by date. What useTimeline.ts gives is drawn here; nothing
// is written from this file itself.
import type { JSX } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, DateInput, Dialog, Icon, IconButton, motionLevel, Popover, SearchField, Segmented, Select } from "@mini/kit";
import { Face, hueOf } from "./ActionStamps";
import { cardCount, oneLine, type Kind, type Person } from "./model";
import { ACTION_LANE } from "./nextJobs";
import {
  BY, DAY_PX, dayAt, dayNo, daysFor, daysText, groupsOf, inOrder, isLate, monthsIn, NOBODY_YET, reach, rowLabel, sameSpan, shifted, spanWords, TIMELINE, timelineTally, ZOOMS,
  type By, type Grip, type Row, type Span, type Zoom,
} from "./cardDays";
import type { TimelineHere } from "./useTimeline";
import { dayMonth, dueLong, isDay, quickDays } from "./whoWhen";
import "./timeline.css";

export const CHOOSE = "Choose cards";
const EDIT_WIDTH = 344;
/** Keys that move a bar are written once they rest. */
const REST_MS = 700;
/** So near an edge while dragging, the days run on under the pointer. */
const EDGE = 40;
/** The narrowest bar that has its days inside it, in letters' worth of pixels. */
const ROOMY = 112;

/** How it was last looked at, in this window. */
const looked: { by: By; zoom: Zoom } = { by: "when", zoom: "weeks" };

interface Held { card: string; grip: Grip; n: number }
interface Editing { card: string; x: number; y: number; from: HTMLElement | null }

export interface TimelineProps {
  here: TimelineHere; kind: Kind; narrow: boolean;
  /** Only these, while the board shows only what was looked for. */
  only: ReadonlySet<string> | null;
  /** The card it was opened for. */
  at?: string;
  /** Back to the lanes, at a card when one is asked for. */
  onClose(card: string | null): void;
}

export function Timeline({ here, kind, narrow, only, at, onClose }: TimelineProps) {
  const { today, me, readonly } = here;
  const [by, setBy] = useState<By>(looked.by), [zoom, setZoom] = useState<Zoom>(looked.zoom);
  looked.by = by; looked.zoom = zoom;
  const [editing, setEditing] = useState<Editing | null>(null), [choosing, setChoosing] = useState(false);
  const root = useRef<HTMLElement>(null);
  const rows = useMemo(() => (only ? here.rows.filter((r) => only.has(r.card)) : here.rows), [here.rows, only]);
  const undated = useMemo(() => rows.filter((r) => !reach(r)), [rows]);
  const groups = useMemo(() => groupsOf(rows, by, me.id), [rows, by, me.id]);
  const row = editing ? here.of(editing.card) : undefined;
  // A card that left while its panel was open closes it.
  useEffect(() => { if (editing && !row) setEditing(null); }, [editing, row]);

  const edit = useCallback((card: string, from: HTMLElement) => {
    const r = from.getBoundingClientRect();
    setEditing({ card, x: Math.max(8, Math.min(r.left, window.innerWidth - EDIT_WIDTH - 8)), y: r.bottom + 4, from });
  }, []);
  const close = () => { const from = editing?.from, card = editing?.card; setEditing(null); setTimeout(() => { (from?.isConnected ? from : card ? root.current?.querySelector<HTMLElement>(`[data-when="${CSS.escape(card)}"]`) : null)?.focus(); }, 0); };

  // It opens with the keyboard on the card it was opened for, or on the first one.
  useLayoutEffect(() => {
    const el = (at ? root.current?.querySelector<HTMLElement>(`[data-when="${CSS.escape(at)}"]`) : null) ?? root.current?.querySelector<HTMLElement>(".tl-switch [aria-checked=true]");
    el?.focus({ preventScroll: true });
    if (at) el?.scrollIntoView?.({ block: "center" });
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || document.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"]')) return;
      const t = e.target;
      if (t instanceof HTMLElement && t !== document.body && !root.current?.contains(t)) return;
      e.preventDefault();
      onClose(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const nothing = here.rows.length === 0, any = here.rest.length > 0;
  return (
    <section ref={root} class={`tl-view${narrow ? " narrow" : ""}`} aria-label={TIMELINE}>
      <div class="tl-bar">
        <span class="tl-switch"><Segmented<"lanes" | "timeline"> kind="choice" label="How the cards are shown" value="timeline" onChange={(v) => { if (v === "lanes") onClose(null); }}
          items={[{ value: "lanes", label: "Lanes" }, { value: "timeline", label: TIMELINE }]} /></span>
        {!nothing && <span class="muted tl-tally">{timelineTally(rows, today)}</span>}
        <span class="grow" />
        {!nothing && !narrow && <>
          <Select<By> ariaLabel="Group the cards" value={by} options={[...BY]} onChange={setBy} width="auto" />
          <Select<Zoom> ariaLabel="How far to see" value={zoom} options={[...ZOOMS]} onChange={setZoom} width="auto" />
        </>}
        {!nothing && !readonly && any && <Button size="sm" icon="plus" onClick={() => setChoosing(true)}>{CHOOSE}</Button>}
      </div>
      {nothing ? (
        <div class="tl-none">
          <span class="tl-none-art" aria-hidden="true"><i /><i /><i /></span>
          <h2>Nothing on the timeline yet</h2>
          <p class="muted">{readonly ? "Cards show here once someone who can write on this board puts them on it." : any ? "Choose the cards that need a time. Then say when each one starts and ends, and who has it." : "Write a few cards in the lanes first. Then you can say when each one happens."}</p>
          {!readonly && any && <Button kind="primary" icon="plus" onClick={() => setChoosing(true)}>{CHOOSE}</Button>}
        </div>
      ) : narrow ? <Agenda here={here} rows={rows} onEdit={edit} />
        : groups.length > 0 && <Grid here={here} groups={groups} zoom={zoom} onEdit={edit} onClose={onClose} />}
      {!nothing && rows.length === 0 && <p class="muted tl-nomatch">No card on the timeline matches what you are looking for.</p>}
      {undated.length > 0 && !narrow && <Tray here={here} rows={undated} alone={groups.length === 0} onEdit={edit} root={root} />}
      {editing && row && <Editor key={editing.card} here={here} row={row} x={editing.x} y={editing.y} onClose={close} onCard={() => { setEditing(null); onClose(row.card); }} />}
      {choosing && <Choose here={here} kind={kind} first={nothing} onClose={() => setChoosing(false)} />}
    </section>
  );
}

// ------------------------------------------------------------------ the days, side by side

const pick = (e: PointerEvent): boolean => e.button === 0 && e.pointerType !== "touch";
const scrollOf = (el: Element | null): HTMLElement | null => el?.closest<HTMLElement>(".tl-scroll") ?? null;

function Grid({ here, groups, zoom, onEdit, onClose }: { here: TimelineHere; groups: ReturnType<typeof groupsOf>; zoom: Zoom; onEdit: (card: string, from: HTMLElement) => void; onClose: (card: string | null) => void }) {
  const { today, me } = here, px = DAY_PX[zoom];
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const read = () => setRoom(el.clientWidth);
    read();
    const see = new ResizeObserver(read);
    see.observe(el);
    return () => see.disconnect();
  }, []);
  const all = useMemo(() => groups.flatMap((g) => g.rows), [groups]);
  const [held, setHeld] = useState<Held | null>(null);
  // While a bar is held the days stay as they were, so nothing slides away under the pointer.
  const kept = useRef(daysFor(all, today));
  if (!held) kept.current = daysFor(all, today, Math.ceil(Math.max(0, room - 240) / px));
  const days = kept.current;
  const months = useMemo(() => monthsIn(days), [days.first, days.count]);
  const todayAt = (dayNo(today) - days.first) * px;

  // Today is in sight when it opens, with the days before it that still matter; another zoom keeps today where it was.
  const toToday = useCallback((smooth: boolean) => {
    const el = box.current;
    if (!el) return;
    const names = el.querySelector<HTMLElement>(".tl-corner")?.offsetWidth ?? 0;
    el.scrollTo?.({ left: Math.max(0, todayAt - (el.clientWidth - names) / 4), behavior: smooth && motionLevel() === "full" ? "smooth" : "auto" });
  }, [todayAt]);
  useLayoutEffect(() => { toToday(false); }, [zoom, days.first]);
  const [away, setAway] = useState(false);
  const look = () => {
    const el = box.current;
    if (!el) return;
    const names = el.querySelector<HTMLElement>(".tl-corner")?.offsetWidth ?? 0, x = todayAt - el.scrollLeft;
    setAway(x < 0 || x > el.clientWidth - names - px);
  };
  useLayoutEffect(look, [todayAt, room]);

  const commit = useCallback((row: Row, to: Span) => { if (!sameSpan(row, to)) here.change(row, { start: to.start, end: to.end }); }, [here]);
  const ticks: { at: number; label: string }[] = [];
  if (zoom === "days") for (let i = 0; i < days.count; i++) ticks.push({ at: i, label: String(Number(dayAt(days.first + i).slice(8))) });
  else if (zoom === "weeks") for (let i = 0; i < days.count; i += 7) ticks.push({ at: i, label: String(Number(dayAt(days.first + i).slice(8))) });

  return (
    <div class="tl-frame">
      <div ref={box} class={`tl-scroll${held ? " held" : ""}`} data-zoom={zoom} onScroll={look} style={{ "--day": `${px}px`, "--days": days.count, "--today": `${todayAt + px / 2}px` } as JSX.CSSProperties} data-first={days.first}>
        <div class="tl-sheet">
          <div class="tl-head">
            <div class="tl-corner"><span class="muted">Cards</span></div>
            <div class="tl-days" aria-hidden="true">
              {months.map((m) => <span key={m.at} class="tl-month" style={{ insetInlineStart: `${m.at * px}px`, width: `${m.days * px}px` }}><b>{m.days * px > 44 ? m.label : ""}</b></span>)}
              {ticks.map((t) => <span key={t.at} class={`tl-tick${days.first + t.at === dayNo(today) ? " today" : ""}`} style={{ insetInlineStart: `${t.at * px}px` }}>{t.label}</span>)}
              <span class="tl-now">Today</span>
            </div>
          </div>
          {groups.map((g) => (
            // biome-ignore lint/a11y/useSemanticElements: a part of the rows under its heading, not fields of a form.
            <div key={g.key} class="tl-group" role="group" aria-label={g.title || "Cards by date"}>
              {g.title && <div class="tl-group-head"><div>{g.who !== undefined && <Face person={g.who} hues={here.hues} />}<h3>{g.title}</h3><span class="muted">{g.rows.length}</span></div></div>}
              {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back. */}
              <ul role="list" class="tl-rows">
                {g.rows.map((r) => (
                  <li key={r.card} class={`tl-row${r.done ? " done" : ""}${isLate(r, today) ? " late" : ""}`}>
                    <div class="tl-name">
                      <button type="button" class="tl-words" title={oneLine(r.text, 300)} aria-label={`Show in the lanes: ${oneLine(r.text, 120)}`} onClick={() => onClose(r.card)}><span dir="auto">{oneLine(r.text, 160)}</span></button>
                      <span class="muted tl-lane">{r.laneTitle}{r.column ? ` · ${r.column}` : ""}</span>
                    </div>
                    <div class="tl-track">
                      <Bar here={here} row={r} px={px} first={days.first} count={days.count} me={me} held={held?.card === r.card ? held : null} onHold={setHeld} onCommit={commit} onEdit={onEdit} />
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
      {away && <Button size="sm" class="tl-today" icon="cal" onClick={() => toToday(true)}>Today</Button>}
    </div>
  );
}

function Bar({ here, row, px, first, count, me, held, onHold, onCommit, onEdit }: {
  here: TimelineHere; row: Row; px: number; first: number; count: number; me: Person; held: Held | null;
  onHold: (h: Held | null) => void; onCommit: (row: Row, to: Span) => void; onEdit: (card: string, from: HTMLElement) => void;
}) {
  const el = useRef<HTMLButtonElement>(null), pressed = useRef(false);
  const all = here.canEnd(row), move = all, stretch = !here.readonly;
  // The keyboard moves it at once and writes when the keys rest, so ten presses are one step to undo.
  const [nudged, setNudged] = useState<Span | null>(null), wait = useRef<ReturnType<typeof setTimeout>>();
  const nudge = useRef<Span | null>(null), rowNow = useRef(row);
  rowNow.current = row;
  const rest = useCallback(() => {
    clearTimeout(wait.current);
    const to = nudge.current;
    nudge.current = null;
    if (to) onCommit(rowNow.current, to);
  }, [onCommit]);
  const restNow = useRef(rest);
  restNow.current = rest;
  useEffect(() => () => restNow.current(), []);
  // What was moved here shows until the row says it itself.
  useEffect(() => { if (!nudge.current) setNudged(null); }, [row.start, row.end]);
  const span: Span = held ? shifted(row, held.grip, held.n) : nudged ?? row;
  const r = reach(span);
  if (!r) return null;
  const from = Math.max(0, Math.min(r.from - first, count - 1)), to = Math.max(from, Math.min(r.to - first, count - 1));
  const width = (to - from + 1) * px, open = !span.end, mover = here.moved.get(row.card);

  const grab = (e: PointerEvent) => {
    pressed.current = false;
    if (!pick(e) || here.readonly) return;
    const target = e.currentTarget as HTMLButtonElement, end = (e.target as Element).closest<HTMLElement>("[data-grip]")?.dataset.grip as Grip | undefined;
    const grip: Grip = end ?? "move";
    if (grip === "start" ? !stretch : !move) return;
    const scroll = scrollOf(target), x0 = e.clientX, s0 = scroll?.scrollLeft ?? 0;
    let x = x0, n = 0, on = false, raf = 0, dir = 1;
    try { dir = getComputedStyle(target).direction === "rtl" ? -1 : 1; } catch { /* left to right */ }
    const tell = () => {
      const by = Math.round(((x - x0 + ((scroll?.scrollLeft ?? 0) - s0)) * dir) / px);
      if (!on && Math.abs(x - x0) < 4) return;
      if (on && by === n) return;
      on = true; n = by; pressed.current = true;
      onHold({ card: row.card, grip, n });
    };
    const run = () => {
      raf = 0;
      if (!scroll || !on) return;
      const b = scroll.getBoundingClientRect(), names = scroll.querySelector<HTMLElement>(".tl-corner")?.offsetWidth ?? 0;
      const go = x > b.right - EDGE ? 10 : x < b.left + names + EDGE && x < x0 ? -10 : 0;
      if (go) { scroll.scrollLeft += go; tell(); raf = requestAnimationFrame(run); }
    };
    const onMove = (m: PointerEvent) => { x = m.clientX; tell(); if (!raf) raf = requestAnimationFrame(run); };
    const end_ = (keep: boolean) => {
      cancelAnimationFrame(raf);
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", up);
      target.removeEventListener("pointercancel", cancel);
      document.removeEventListener("keydown", esc, true);
      if (on) {
        const next = shifted(rowNow.current, grip, n);
        if (keep) { setNudged(next); onCommit(rowNow.current, next); }
        onHold(null);
      }
      // The click that ends a drag opens nothing.
      setTimeout(() => { pressed.current = false; }, 0);
    };
    const up = () => end_(true), cancel = () => end_(false);
    const esc = (k: KeyboardEvent) => { if (k.key === "Escape") { k.preventDefault(); k.stopPropagation(); end_(false); } };
    target.setPointerCapture?.(e.pointerId);
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", up);
    target.addEventListener("pointercancel", cancel);
    document.addEventListener("keydown", esc, true);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.ctrlKey || e.metaKey) return;
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      const list = [...(el.current?.closest(".tl-sheet")?.querySelectorAll<HTMLElement>(".tl-b") ?? [])], i = list.indexOf(el.current as HTMLElement);
      const to = list[i + (e.key === "ArrowUp" ? -1 : 1)];
      if (to) { e.preventDefault(); rest(); to.focus(); to.scrollIntoView?.({ block: "nearest", inline: "nearest" }); }
      return;
    }
    if (here.readonly) return;
    if ((e.key === "Delete" || e.key === "Backspace") && !e.repeat) { e.preventDefault(); nudge.current = null; clearTimeout(wait.current); here.takeOff(row); return; }
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : e.key === "PageDown" ? 7 : e.key === "PageUp" ? -7 : 0;
    if (!step) return;
    const grip: Grip = e.shiftKey ? "end" : e.altKey ? "start" : "move";
    e.preventDefault();
    if (grip === "start" ? !stretch : !move) return;
    const next = shifted(nudge.current ?? nudged ?? row, grip, step);
    nudge.current = next;
    setNudged(next);
    clearTimeout(wait.current);
    wait.current = setTimeout(rest, REST_MS);
    requestAnimationFrame(() => el.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" }));
  };
  const shown = { ...row, ...span }, words = spanWords(span), roomy = width >= ROOMY;
  const late = isLate(shown, here.today), whose = row.who ? (row.who.id === me.id ? "You" : row.who.name) : NOBODY_YET;
  return (
    <>
      <button ref={el} type="button" class={`tl-b${held ? " held" : ""}${open ? " open" : ""}${row.who ? "" : " nobody"}${mover ? " moved" : ""}${roomy ? " roomy" : ""}`} data-when={row.card}
        data-peer-hue={row.who ? hueOf(row.who, here.hues) : undefined} style={{ insetInlineStart: `${from * px}px`, width: `${width}px` }}
        aria-label={rowLabel(shown, here.today, me.id)} aria-haspopup="dialog" aria-keyshortcuts={here.readonly ? undefined : "ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight Alt+ArrowLeft Alt+ArrowRight Delete"}
        title={here.readonly ? undefined : move ? "Drag to move it, or an end to make it longer. Press for more" : "Its last day is its Board task's. Press for more"}
        onPointerDown={grab} onKeyDown={onKey} onBlur={rest} onClick={(e) => { if (pressed.current) return; rest(); onEdit(row.card, e.currentTarget); }}>
        {stretch && <span class="tl-grip at-start" data-grip="start" aria-hidden="true" />}
        {row.done && <Icon name="check" size={12} />}
        {roomy && <span class="tl-in">{words}</span>}
        {move && <span class="tl-grip at-end" data-grip="end" aria-hidden="true" />}
        {held && <span class="tl-tip" aria-hidden="true">{words}{r.to > r.from ? ` · ${daysText(r.to - r.from + 1)}` : ""}</span>}
      </button>
      <span class="tl-side" aria-hidden="true" style={{ insetInlineStart: `${from * px + width}px` }}>
        <Face person={row.who} hues={here.hues} />
        {mover ? <b class="tl-mover">{`Moved by ${mover.name}`}</b> : <><span>{whose}</span>{!roomy && <span class="muted">{words}</span>}{late && <span class="tl-late">Late</span>}</>}
      </span>
      {nudged && !held && <span class="sr-only" role="status">{words}</span>}
    </>
  );
}
// ------------------------------------------------------------------ what has no date

/** Cards that wait for a date: each opens the panel, and with a mouse or pen goes onto its day. */
function Tray({ here, rows, alone, onEdit, root }: { here: TimelineHere; rows: readonly Row[]; alone: boolean; onEdit: (card: string, from: HTMLElement) => void; root: { current: HTMLElement | null } }) {
  const [drag, setDrag] = useState<{ card: string; x: number; y: number; day: string | null } | null>(null), pressed = useRef(false);
  const canDrag = !here.readonly && !alone;
  const grab = (row: Row) => (e: PointerEvent) => {
    pressed.current = false;
    if (!pick(e) || !canDrag || !here.canEnd(row)) return;
    const target = e.currentTarget as HTMLElement, x0 = e.clientX, y0 = e.clientY;
    let on = false, day: string | null = null;
    const dayUnder = (x: number, y: number): string | null => {
      const s = root.current?.querySelector<HTMLElement>(".tl-scroll"), head = s?.querySelector<HTMLElement>(".tl-days");
      if (!s || !head) return null;
      const b = s.getBoundingClientRect(), h = head.getBoundingClientRect(), names = s.querySelector<HTMLElement>(".tl-corner")?.offsetWidth ?? 0;
      if (y < b.top || y > b.bottom || x < b.left + names || x > b.right) return null;
      const px = Number.parseFloat(s.style.getPropertyValue("--day")) || 1;
      return dayAt(Number(s.dataset.first) + Math.floor((x - h.left) / px));
    };
    const move = (m: PointerEvent) => {
      if (!on && Math.hypot(m.clientX - x0, m.clientY - y0) < 5) return;
      on = true; pressed.current = true;
      day = dayUnder(m.clientX, m.clientY);
      setDrag({ card: row.card, x: m.clientX, y: m.clientY, day });
    };
    const end = (keep: boolean) => {
      target.removeEventListener("pointermove", move); target.removeEventListener("pointerup", up); target.removeEventListener("pointercancel", cancel);
      document.removeEventListener("keydown", esc, true);
      setDrag(null);
      if (on && keep && day) here.change(row, { end: day });
      setTimeout(() => { pressed.current = false; }, 0);
    };
    const up = () => end(true), cancel = () => end(false);
    const esc = (k: KeyboardEvent) => { if (k.key === "Escape") { k.preventDefault(); k.stopPropagation(); end(false); } };
    target.setPointerCapture?.(e.pointerId);
    target.addEventListener("pointermove", move); target.addEventListener("pointerup", up); target.addEventListener("pointercancel", cancel);
    document.addEventListener("keydown", esc, true);
  };
  const held = drag ? here.of(drag.card) : undefined;
  return (
    <section class={`tl-tray${alone ? " alone" : ""}`} aria-label="No date yet">
      <h3>No date yet <span class="muted">{rows.length}</span></h3>
      {!here.readonly && <p class="muted">{canDrag ? "Press a card to give it a day, or drag it onto one." : "Press a card to give it a day."}</p>}
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back. */}
      <ul role="list" class="tl-chips">
        {rows.map((r) => (
          <li key={r.card}>
            <button type="button" class={`tl-chip${drag?.card === r.card ? " held" : ""}`} data-when={r.card} aria-haspopup="dialog" aria-label={rowLabel(r, here.today, here.me.id)} onPointerDown={grab(r)} onClick={(e) => { if (!pressed.current) onEdit(r.card, e.currentTarget); }}>
              <Face person={r.who} hues={here.hues} /><span class="tl-chip-t" dir="auto">{oneLine(r.text, 120)}</span>
            </button>
            {r.hint && here.canEnd(r) && <button type="button" class="tl-hint" aria-label={`Set ${oneLine(r.text, 60)} to ${dueLong(r.hint)}, as its words say`} onClick={() => here.change(r, { end: r.hint as string })}>{`${dayMonth(r.hint)}?`}</button>}
          </li>
        ))}
      </ul>
      {drag && held && <span class={`tl-ghost${drag.day ? " on" : ""}`} aria-hidden="true" style={{ transform: `translate(${drag.x + 10}px, ${drag.y + 10}px)` }}><b>{drag.day ? dayMonth(drag.day) : "Onto a day"}</b><span>{oneLine(held.text, 40)}</span></span>}
    </section>
  );
}

// ------------------------------------------------------------------ in a narrow window

/** The cards by date, one under the other: late, on now, coming up, without a date, done. */
function Agenda({ here, rows, onEdit }: { here: TimelineHere; rows: readonly Row[]; onEdit: (card: string, from: HTMLElement) => void }) {
  const { today } = here, now = dayNo(today);
  const parts = useMemo(() => {
    const of = (r: Row) => { const x = reach(r); return r.done ? "done" : !x ? "none" : isLate(r, today) ? "late" : x.from <= now ? "now" : "next"; };
    const all = [["late", "Late"], ["now", "On now"], ["next", "Coming up"], ["none", "No date yet"], ["done", "Done"]] as const;
    return all.map(([key, title]) => ({ key, title, rows: rows.filter((r) => of(r) === key) })).filter((p) => p.rows.length > 0);
  }, [rows, today, now]);
  // The same days for every small bar, so they can be compared down the list.
  const spans = rows.flatMap((r) => { const x = reach(r); return x ? [x.from, x.to] : []; });
  const lo = Math.min(now, ...spans), hi = Math.max(now + 6, ...spans), all = hi - lo + 1, pct = (n: number) => `${((n / all) * 100).toFixed(2)}%`;
  return (
    <div class="tl-agenda">
      {parts.map((p) => (
        <section key={p.key} class={`tl-part ${p.key}`} aria-label={p.title}>
          <h3>{p.title} <span class="muted">{p.rows.length}</span></h3>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back. */}
          <ul role="list">
            {p.rows.map((r) => {
              const x = reach(r), mover = here.moved.get(r.card);
              return (
                <li key={r.card}>
                  <button type="button" class={`tl-item${mover ? " moved" : ""}`} data-when={r.card} data-peer-hue={r.who ? hueOf(r.who, here.hues) : undefined} aria-haspopup="dialog" aria-label={rowLabel(r, today, here.me.id)} onClick={(e) => onEdit(r.card, e.currentTarget)}>
                    <Face person={r.who} hues={here.hues} size="md" />
                    <span class="tl-item-b">
                      <span class="tl-item-t" dir="auto">{oneLine(r.text, 160)}</span>
                      <span class="tl-item-m">{x ? <b>{spanWords(r)}</b> : r.hint ? `${dayMonth(r.hint)}, say its words` : null}<span class="muted">{mover ? `Moved by ${mover.name}` : r.who ? (r.who.id === here.me.id ? "You" : r.who.name) : NOBODY_YET}</span></span>
                      {x && <span class="tl-strip" aria-hidden="true"><i style={{ insetInlineStart: pct(x.from - lo), width: pct(x.to - x.from + 1) }} /><em style={{ insetInlineStart: pct(now - lo + 0.5) }} /></span>}
                    </span>
                    <Icon name="right" size={14} />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ one card's dates

function Editor({ here, row, x, y, onClose, onCard }: { here: TimelineHere; row: Row; x: number; y: number; onClose: () => void; onCard: () => void }) {
  const ends = here.canEnd(row), people = here.people(row);
  const set = (key: "start" | "end") => (v: string) => {
    if (v !== "" && (!isDay(v) || v < "2000")) return;
    const to = inOrder({ start: row.start, end: row.end, [key]: v || null }, key);
    if (!sameSpan(row, to)) here.change(row, { start: to.start, end: to.end });
  };
  const r = reach(row), key = (p: Person) => p.id || p.name, long = r ? r.to - r.from + 1 : 0;
  const where = row.keeper === "task" ? (row.known ? "Its last day and who has it are its Board task's. Open the task to change them." : "Its last day is on the Board, which has not answered.") : row.keeper === "action" ? "Its last day and who has it are its action item's, so a change here shows there too." : null;
  return (
    <Popover role="dialog" modal x={x} y={y} width={EDIT_WIDTH} label="When it happens" onClose={onClose}>
      <div class="tl-edit">
        <p class="tl-edit-card" dir="auto">{oneLine(row.text, 140)}</p>
        {here.readonly ? (
          <p class="tl-edit-read"><Face person={row.who} hues={here.hues} /><span>{[spanWords(row), long > 1 ? daysText(long) : "", row.who?.name ?? NOBODY_YET, row.done ? "Done" : row.column ?? ""].filter(Boolean).join(" · ")}</span></p>
        ) : <>
          <div class="tl-edit-days">
            {/* biome-ignore lint/a11y/noLabelWithoutControl: the date box in it is an input */}
            <label><span>Starts</span><DateInput class="inp" value={row.start ?? ""} max={!ends ? row.end ?? undefined : undefined} onSettle={set("start")} /></label>
            {/* biome-ignore lint/a11y/noLabelWithoutControl: the date box in it is an input */}
            <label><span>Ends</span><DateInput class="inp" value={row.end ?? ""} disabled={!ends} onSettle={set("end")} /></label>
          </div>
          {ends && !row.end && (
            // biome-ignore lint/a11y/useSemanticElements: a few quick days beside the field they fill; a fieldset brings a legend and a border to undo.
            <div class="tl-edit-quick" role="group" aria-label="Ends">
              {[...(row.hint ? [{ day: row.hint, label: `${dayMonth(row.hint)}, as it says` }] : []), ...quickDays(here.today).filter((q) => q.day !== row.hint)].slice(0, 4).map((q) => <button key={q.day} type="button" class="tl-quick" onClick={() => set("end")(q.day)}>{q.label}</button>)}
            </div>
          )}
          {ends && (
            <Select label="Who has it" value={row.who ? key(row.who) : ""} options={[{ value: "", label: NOBODY_YET }, ...people.map((p) => ({ value: key(p), label: p.id === here.me.id && p.name !== "You" ? `${p.name} (you)` : p.name }))]}
              onChange={(v) => here.change(row, { who: people.find((p) => key(p) === v) ?? null })} />
          )}
          {where && <p class="muted tl-edit-where">{where}</p>}
        </>}
        <div class="tl-edit-foot">
          <Button size="sm" kind="ghost" icon="columns" onClick={onCard}>Show in the lanes</Button>
          {row.task && <Button size="sm" kind="ghost" icon="kanban" onClick={() => here.openTask(row.task as string)}>Open its task</Button>}
          <span class="grow" />
          {!here.readonly && <IconButton icon="trash" size={14} label="Take off the timeline" onClick={() => { onClose(); here.takeOff(row); }} />}
        </div>
      </div>
    </Popover>
  );
}

// ------------------------------------------------------------------ which cards

function Choose({ here, kind, first, onClose }: { here: TimelineHere; kind: Kind; first: boolean; onClose: () => void }) {
  // The first time, the cards that say what to do are ticked already.
  const [on, setOn] = useState<ReadonlySet<string>>(() => new Set(first ? here.rest.flatMap((l) => l.cards.filter((c) => c.card.label === "action" || l.id === ACTION_LANE[kind]).map((c) => c.id)) : []));
  const [q, setQ] = useState("");
  const want = q.trim().toLowerCase(), total = here.rest.reduce((n, l) => n + l.cards.length, 0);
  const lanes = here.rest.map((l) => ({ ...l, cards: want ? l.cards.filter((c) => c.card.text.toLowerCase().includes(want)) : l.cards })).filter((l) => l.cards.length > 0);
  const going = here.rest.flatMap((l) => l.cards.filter((c) => on.has(c.id)).map((c) => c.id));
  const flip = (ids: readonly string[], to: boolean) => setOn((was) => { const next = new Set(was); for (const id of ids) if (to) next.add(id); else next.delete(id); return next; });
  return (
    <Dialog title="Cards for the timeline" sub="The day and the person a card's words name are filled in. You can change both." width={520} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={going.length === 0} onClick={() => { here.add(going); onClose(); }}>{going.length === 0 ? "Put on the timeline" : `Put ${cardCount(going.length)} on the timeline`}</Button></>}>
      <div class="tl-choose">
        {total > 12 && <SearchField label="Search the cards" value={q} onInput={setQ} />}
        <span class="sr-only" role="status">{!want ? "" : lanes.length ? `${cardCount(lanes.reduce((n, l) => n + l.cards.length, 0))} found` : "No card has those words."}</span>
        {lanes.map((l) => {
          const ids = l.cards.map((c) => c.id), all = ids.every((id) => on.has(id));
          return (
            <section key={l.id} aria-label={l.title}>
              <div class="tl-choose-head"><h3>{l.title}</h3>{ids.length > 1 && <Button size="sm" kind="ghost" label={`${all ? "Untick all" : "Tick all"} in ${l.title}`} onClick={() => flip(ids, !all)}>{all ? "Untick all" : "Tick all"}</Button>}</div>
              {l.cards.map((c) => <Checkbox key={c.id} checked={on.has(c.id)} onChange={(v) => flip([c.id], v)} label={oneLine(c.card.text, 160)} />)}
            </section>
          );
        })}
        {lanes.length === 0 && <p class="muted">No card has those words.</p>}
      </div>
    </Dialog>
  );
}
