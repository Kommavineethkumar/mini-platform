// The calendar's two grids: people by day for a team, and a month for a person's own check-ins. Each is a real table with one stop
// for Tab; the arrows go from square to square. See calendar.ts for what a square says.
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Avatar, Button, Icon } from "@mini/kit";
import { cellSays, cellWord, dayNumber, fullDay, mondayOf, shortWeekday, type Cell, type Kind, type Row } from "./calendar";
import { parseCheckin } from "./checkinBody";
import type { Health } from "./core";

const MARK: Record<Health, string> = { on_track: "check", at_risk: "warn", off_track: "x" };
const SIGN: Partial<Record<Kind, string>> = { early: "clock", away: "moon" };
/** The people drawn at first in a long team. */
const ROWS_FIRST = 40;

/** One square: a shape, its word, and a flag with how many things are in the way. `peek`: there is room for a few of its words. */
function Square({ cell, peek }: { cell: Cell; peek: boolean }) {
  const word = cellWord(cell), sign = cell.left ? undefined : cell.kind === "posted" ? MARK[cell.health ?? "on_track"] : SIGN[cell.kind];
  const parts = peek && cell.posts[0] ? parseCheckin(cell.posts[0].body) : null, said = parts && (parts.blockers[0] ?? parts.done[0] ?? parts.next[0]);
  return <span class="cal-in" aria-hidden="true">
    <span class="cal-top"><span class="cal-sign">{sign ? <Icon name={sign} size={12} /> : <span class="cal-blank" />}</span>{cell.blockers > 0 && <span class="cal-flag"><Icon name="flag" size={10} />{cell.blockers}</span>}</span>
    {word && <span class="cal-word">{word}</span>}
    {said && <span class="cal-peek" dir="auto">{said.text}</span>}
  </span>;
}
const look = (c: Cell): string => c.left ? "left" : c.kind === "posted" ? c.health ?? "on_track" : c.kind;

/** Where the keyboard is: a row and a column, the names being column -1. */
interface At { r: number; c: number }
interface Keys { at: At; props(r: number, c: number): Record<string, unknown> }
/** `onPage`: Page Up and Page Down go a page back or on, and the keyboard stays on the same square. */
function useGridKeys(rows: number, cols: number, first: 0 | -1, start: At, page: string, onPage: (by: 1 | -1) => boolean, onMove?: (at: At) => void, more?: () => void): Keys & { box: { current: HTMLTableElement | null } } {
  const box = useRef<HTMLTableElement>(null), [stop, setStop] = useState<At | null>(null), wants = useRef<At | null>(null);
  const clamp = ({ r, c }: At): At => ({ r: Math.max(0, Math.min(rows - 1, r)), c: Math.max(first, Math.min(cols - 1, c)) });
  const at = clamp(stop ?? start);
  const to = (next: At) => box.current?.querySelector<HTMLElement>(`[data-at="${next.r}:${next.c}"]`)?.focus();
  // The next page has other squares: the keyboard goes on where it was.
  useLayoutEffect(() => { const w = wants.current; wants.current = null; if (w) to(clamp(w)); }, [page, rows]);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.altKey || e.shiftKey || e.isComposing) return;
    const all = e.ctrlKey || e.metaKey, on = box.current && getComputedStyle(box.current).direction === "rtl" ? -1 : 1, { r, c } = at;
    const next: At | null = e.key === "Home" ? (all ? { r: 0, c: first } : { r, c: first }) : e.key === "End" ? (all ? { r: rows - 1, c: cols - 1 } : { r, c: cols - 1 })
      : all ? null : e.key === "ArrowRight" ? { r, c: c + on } : e.key === "ArrowLeft" ? { r, c: c - on } : e.key === "ArrowUp" ? { r: r - 1, c } : e.key === "ArrowDown" ? { r: r + 1, c } : null;
    if (next) {
      e.preventDefault();
      if (next.r >= rows && more) { wants.current = next; more(); return; }
      const go = clamp(next);
      if (go.r !== r || go.c !== c) { to(go); onMove?.(go); }
    } else if (!all && (e.key === "PageUp" || e.key === "PageDown")) {
      e.preventDefault();
      wants.current = at;
      if (!onPage(e.key === "PageUp" ? -1 : 1)) wants.current = null;
    }
  };
  return { at, box, props: (r, c) => ({ "data-at": `${r}:${c}`, tabIndex: r === at.r && c === at.c ? 0 : -1, onFocus: () => setStop({ r, c }), onKeyDown }) };
}

export interface Picked { who: string; day: string | null }
interface Common { title: string; page: string; today: string; picked: Picked | null; onPage(by: 1 | -1): boolean; /** `keys`: it was pressed from the keyboard, which goes along. */ onPick(p: Picked, keys: boolean): void; /** The arrows went on to another square. */ onMove(p: Picked): void }
const pressed = (e: MouseEvent): boolean => e.detail === 0;

export function TeamGrid({ rows, days, title, page, today, picked, agreed, peek, onPage, onPick, onMove }: Common & { rows: readonly (Row & { cells: Cell[] })[]; days: readonly string[]; /** The agreed days, when the project has any. */ agreed: ReadonlySet<string> | null; peek: boolean }) {
  const [all, setAll] = useState(false), shown = all ? rows : rows.slice(0, ROWS_FIRST), rest = rows.length - shown.length;
  /** A new week begins: a line stands before it. */
  const starts = (c: number): boolean => c > 0 && mondayOf(days[c] ?? "") !== mondayOf(days[c - 1] ?? "");
  const now = days.indexOf(today), back = (at: At): Picked | null => { const row = shown[at.r]; return row ? { who: row.id, day: days[at.c] ?? null } : null; };
  const keys = useGridKeys(shown.length, days.length, -1, { r: 0, c: Math.max(now , 0) }, page, onPage, at => { const p = back(at); if (p) onMove(p); }, rest ? () => setAll(true) : undefined);
  const scroll = useRef<HTMLDivElement>(null);
  // In a narrow pane the grid is wider than its box: today, the last of what there is to read, is in sight first.
  useLayoutEffect(() => {
    const box = scroll.current, day = box?.querySelector<HTMLElement>("[aria-current=date]");
    if (!box || box.scrollWidth <= box.clientWidth) return;
    const by = day ? day.getBoundingClientRect().right - box.getBoundingClientRect().right : 0;
    if (by > 0) box.scrollLeft += by + 8; else if (by < 0 && getComputedStyle(box).direction === "rtl") box.scrollLeft += (day?.getBoundingClientRect().left ?? 0) - box.getBoundingClientRect().left - 8;
  }, [page]);
  return <>
    <div class="cal-scroll" ref={scroll}>
      {/* biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: the ARIA grid pattern on a real table, so it keeps its headers */}
      <table ref={keys.box} role="grid" class="cal-grid cal-team" aria-label={title} aria-rowcount={rows.length + 1} data-peek={peek ? "" : undefined} style={{ "--days": days.length }}>
        <thead><tr><th scope="col" class="cal-corner"><span class="sr-only">Person</span></th>
          {days.map((d, c) => <th key={d} scope="col" aria-current={d === today ? "date" : undefined} data-off={agreed && !agreed.has(d) ? "" : undefined} data-week={starts(c) ? "" : undefined} aria-label={fullDay(d, today)}><span class="cal-dow">{shortWeekday(d)}</span><span class="cal-num">{dayNumber(d)}</span></th>)}</tr></thead>
        <tbody>{shown.map((row, r) => <tr key={row.id}>
          <th scope="row"><button type="button" class="cal-who" aria-pressed={picked?.who === row.id && picked.day === null} title={`${row.name}: what they finished and what was in the way`} aria-label={`${row.name}${row.me ? ", you" : ""}. Show the history`} {...keys.props(r, -1)} onClick={e => onPick({ who: row.id, day: null }, pressed(e))}>
            <Avatar name={row.name} size={24} /><span class="cal-name"><span dir="auto">{row.name}</span>{row.me && row.name !== "You" && <span class="muted">You</span>}</span></button></th>
          {row.cells.map((cell, c) => <td key={cell.day} data-week={starts(c) ? "" : undefined}><button type="button" class="cal-cell" data-look={look(cell)} data-off={agreed && !cell.agreed ? "" : undefined} aria-pressed={picked?.who === row.id && picked.day === cell.day}
            aria-label={`${row.name}, ${fullDay(cell.day, today)}: ${cellSays(cell, today)}`} title={cellSays(cell, today)} {...keys.props(r, c)} onClick={e => onPick({ who: row.id, day: cell.day }, pressed(e))}><Square cell={cell} peek={peek} /></button></td>)}
        </tr>)}</tbody>
      </table>
    </div>
    {rest > 0 && <Button size="sm" kind="ghost" class="lab-fold" onClick={() => setAll(true)}>{`Show ${rest} more ${rest === 1 ? "person" : "people"}`}</Button>}
  </>;
}

export function MonthGrid({ cells, month, title, page, today, picked, peek, onPage, onPick, onMove }: Common & { cells: readonly Cell[]; /** "YYYY-MM": the days of other months only fill the weeks. */ month: string; peek: boolean }): ComponentChildren {
  const weeks = Array.from({ length: Math.ceil(cells.length / 7) }, (_, i) => cells.slice(i * 7, i * 7 + 7)), who = "only-me";
  const index = Math.max(0, cells.findIndex(c => c.day === today && c.day.startsWith(month)) < 0 ? cells.findIndex(c => c.day.startsWith(month)) : cells.findIndex(c => c.day === today));
  const keys = useGridKeys(weeks.length, 7, 0, { r: Math.floor(index / 7), c: index % 7 }, page, onPage, at => { const c = weeks[at.r]?.[at.c]; if (c) onMove({ who, day: c.day }); });
  // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: the ARIA grid pattern on a real table, so it keeps its headers
  return <table ref={keys.box} role="grid" class="cal-grid cal-month" aria-label={title} data-peek={peek ? "" : undefined}>
    <thead><tr>{(weeks[0] ?? []).map(c => <th key={c.day} scope="col"><span class="cal-dow">{shortWeekday(c.day)}</span></th>)}</tr></thead>
    <tbody>{weeks.map((week, r) => <tr key={week[0]?.day}>{week.map((cell, c) => <td key={cell.day} aria-current={cell.day === today ? "date" : undefined}>
      <button type="button" class="cal-cell" data-look={look(cell)} data-other={cell.day.startsWith(month) ? undefined : ""} aria-pressed={picked?.day === cell.day} aria-label={`${fullDay(cell.day, today)}: ${cellSays(cell, today)}`} title={cellSays(cell, today)}
        {...keys.props(r, c)} onClick={e => onPick({ who, day: cell.day }, pressed(e))}><span class="cal-num" aria-hidden="true">{dayNumber(cell.day)}</span><Square cell={cell} peek={peek} /></button></td>)}</tr>)}</tbody>
  </table>;
}
