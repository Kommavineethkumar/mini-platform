/** biome-ignore-all lint/a11y/useSemanticElements: days that hold cards and take the keyboard; the ARIA grid pattern says what a <table> would */
/** biome-ignore-all lint/a11y/useFocusableInteractive: one day at a time is a stop, its row and its heading never are */
/** biome-ignore-all lint/a11y/useKeyWithClickEvents: the keys of the days are in keys.ts */
// A month of whole days, or a week of tall ones: each day with its count, its cards and a "+". A month shows as many cards as fit and
// says how many more there are.
import { Icon } from "@mini/kit";
import { WEEKDAYS, weekdayOf } from "@mini/tables/ask";
import type { RefObject } from "preact";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { count } from "../../words";
import { Card, type CardActs, Cards, type Deck } from "./Card";
import { dateOf, type Days, dayMonth, dayName, type Mode, msOf, rowsOn, spanOf, titleOf, weeksOf } from "./months";

/** How much room a box has, followed. */
export function useRoom(ref: RefObject<HTMLElement>): { w: number; h: number } {
  const [room, setRoom] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current, look = () => { if (el) setRoom((r) => (r.w === el.clientWidth && r.h === el.clientHeight ? r : { w: el.clientWidth, h: el.clientHeight })); };
    look();
    if (!el || typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(look);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return room;
}

export interface Parts { days: Days; deck: Deck; acts: CardActs; day: number; today: number; mode: Mode; held?: number; movable: (row: number) => boolean; onAdd?: (day: number) => void; onDay: (day: number) => void }

export const dayLabel = (d: number, n: number, today: number): string => `${dayName(d)}, ${n ? count(n, "row") : "no rows"}${d === today ? ", today" : ""}`;
export const marks = (d: number, p: Parts) => ({ "data-out": (p.mode === "month" && dateOf(d).m !== dateOf(p.day).m) || undefined, "data-off": weekdayOf(msOf(d)) > 4 || undefined, "data-today": d === p.today || undefined, "aria-current": d === p.today ? ("date" as const) : undefined, "aria-selected": d === p.day });

/** Lines of a card and of a day, in px at the usual text size, as calendar.css draws them. */
const LINE = { head: 30, line: 25, two: 41, more: 22, least: 108, names: 27 };
/** A finger needs taller cards. */
const taller = (): number => (typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches ? 8 : 0);
/** How much of a day fits: whether its cards may have two lines, and how many of them there are room for. */
function fits(room: { h: number }, weeks: number, meta: boolean): { two: boolean; most: (n: number) => number } {
  const more = taller(), scale = (typeof document !== "undefined" && Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--text-scale"))) || 1, height = Math.max(LINE.least * scale, ((room.h || 700) - LINE.names * scale) / weeks);
  const inside = height - LINE.head * scale, two = meta && inside >= ((LINE.two + more) * 2 + LINE.more + more) * scale, one = ((two ? LINE.two : LINE.line) + more) * scale, all = Math.floor(inside / one), some = Math.max(1, Math.floor((inside - (LINE.more + more) * scale) / one));
  return { two, most: (n) => (n <= all ? n : some) };
}

/** A month of whole days, or a week of tall ones. */
export function Wide(p: Parts & { onFull: (day: number, el: HTMLElement) => void }) {
  const { days, deck, day, mode } = p, weeks = weeksOf(day, mode), box = useRef<HTMLDivElement>(null), inner = useRoom(box), week = mode === "week", { two, most } = fits(inner, weeks.length, deck.colour >= 0 || deck.show.length > 0);
  /** The colours by name, where the cards have no line to say it in. */
  const key = useMemo(() => {
    if (week || two || deck.colour < 0) return [];
    const seen = new Map<string, number | null>();
    for (const d of weeksOf(day, mode).flat()) for (const r of rowsOn(days, d)) { const t = deck.sheet.text(r, deck.colour).trim(); if (t && !seen.has(t)) { seen.set(t, deck.hue(t)); if (seen.size >= 8) return [...seen]; } }
    return [...seen];
  }, [days, deck, day, mode, two]);
  return (
    <div class="cal-main">
      <div ref={box} class="cal-scroll" data-scrolls="">
        <div class="cal-grid" role="grid" aria-label={titleOf(day, mode)} style={{ "--weeks": weeks.length }}>
          <div role="row" class="cal-names">{WEEKDAYS.map((w, i) => <span key={w} role="columnheader" aria-label={w} data-off={i > 4 || undefined}>{w.slice(0, 3)}</span>)}</div>
          {weeks.map((ds) => (
            <div key={ds[0]} role="row" class="cal-week">
              {ds.map((d) => {
                const rows = rowsOn(days, d), n = week ? rows.length : most(rows.length), first = rows.slice(0, n);
                // The card that was just moved, or has the keyboard, is there even when the day is full.
                if (p.held !== undefined && !first.includes(p.held) && !week && rows.includes(p.held)) first[Math.max(0, n - 1)] = p.held;
                return (
                  <div key={d} role="gridcell" class="cal-day" data-day={d} data-of={d} data-drop={d} tabIndex={d === day ? 0 : -1} aria-label={dayLabel(d, rows.length, p.today)} {...marks(d, p)}
                    onClick={(e) => { if (!(e.target as Element).closest("button") && spanOf(day, mode).every((x, i) => (i ? d <= x : d >= x))) p.onDay(d); }}>
                    <div class="cal-dh"><span class="cal-num">{!week && dateOf(d).d === 1 ? dayMonth(d) : dateOf(d).d}</span>{rows.length > 0 && <span class="cal-n">{rows.length.toLocaleString("en-US")}</span>}</div>
                    <div class="cal-cards" data-scrolls={week ? "" : undefined}>
                      {week ? <Cards rows={rows} first={p.held} deck={deck} acts={p.acts} movable={rows.length > 0 && p.movable(rows[0])} /> : first.map((r) => <Card key={r} deck={deck} row={r} acts={p.acts} size={two ? "two" : "line"} held={r === p.held} movable={p.movable(r)} />)}
                      {!week && rows.length > first.length && <button type="button" class="cal-more" data-stop="" tabIndex={-1} aria-haspopup="dialog" onClick={(e) => p.onFull(d, e.currentTarget)}>+{(rows.length - first.length).toLocaleString("en-US")} more</button>}
                    </div>
                    {p.onAdd && <button type="button" class="cal-add" data-stop="" tabIndex={-1} aria-label={`Add a row on ${dayName(d)}`} title="Add a row" onClick={() => p.onAdd?.(d)}><Icon name="plus" size={14} /></button>}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      {key.length > 0 && <div class="cal-key" role="note" aria-label={`Colours: ${deck.sheet.columns[deck.colour].name}`}>{key.map(([t, hue]) => <span key={t} style={hue === null ? undefined : { "--h": `var(--peer-${hue})` }}><i aria-hidden="true" />{t}</span>)}</div>}
    </div>
  );
}
