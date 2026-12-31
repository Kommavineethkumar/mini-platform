/** biome-ignore-all lint/a11y/noStaticElementInteractions: the keys are heard for the grid of days and the lists beside it, which take the focus themselves */
// The calendar: the rows of a table on their days, a month or a week at a time. It draws, and hands every change of a cell to the desk.
// Which row is on which day is months.ts, how a day is written into a cell is ../../dateText.ts, the keyboard is keys.ts and carrying a
// card is carry.ts. Weeks.tsx draws whole days; Small.tsx is for a narrow view.
import { canHold } from "../../parts";
import { Button, Icon, IconButton, Segmented } from "@mini/kit";
import { todayOf } from "@mini/tables/ask";
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import { plainDate, writeDate } from "../../dateText";
import type { OpenFile } from "../../desk";
import { huesOf } from "../../hues";
import { count } from "../../words";
import { colOf, colsOf, type Ref, refOf } from "../look";
import type { ViewProps } from "../registry";
import { type CardActs, Cards, type Deck } from "./Card";
import { useCarry } from "./carry";
import { Choices, MOST_SHOWN } from "./Choices";
import { onKeys, paged } from "./keys";
import { bestDate, countIn, dayName, daysOf, guess, type Mode, msOf, nearest, opensOn, type Picked, rowsOn, spanOf, titleOf } from "./months";
import { CardMenu, DayRows, GoTo, MoveDialog, NoDates, titleOfRow } from "./Panels";
import { Small } from "./Small";
import { useRoom, Wide } from "./Weeks";
import "./calendar.css";

type Props = ViewProps;
/** Where the person was on a sheet, while its file is open: the day they were at and the column of dates that was found for them. */
interface Been { day?: number; date?: Ref; guess?: { for: string; is: Picked } }
const been = new WeakMap<OpenFile, Map<number, Been>>();
function beenOn(file: OpenFile): Been {
  let of = been.get(file);
  if (!of) { of = new Map(); been.set(file, of); }
  let b = of.get(file.sheet);
  if (!b) { b = {}; of.set(file.sheet, b); }
  return b;
}
const NONE = "none";
/** Below this a month is small, over the list of a day. The seven full days of a week need more. */
const SMALL = { month: 560, week: 720 };
const TRAY_FROM = 860;

export function CalendarView(p: Props) {
  const { file, view: { shown }, set } = p, b = beenOn(file);
  // A column that was chosen stays the one, also while it holds no date yet. One that was found stays while the person works in it.
  const date = useMemo(() => { const chosen = colOf(shown, set.date), found = chosen < 0 ? colOf(shown, b.date) : chosen; return found >= 0 ? found : bestDate(shown); }, [shown, set.date]);
  if (date < 0) return <NoDates {...p} />;
  b.date = refOf(shown, date);
  return <Dated key={`${date}\n${shown.columns[date].name}`} {...p} date={date} been={b} />;
}

function Dated({ date, been: b, ...p }: Props & { date: number; been: Been }) {
  const { desk, view, set, onSet, canType } = p, { shown, rows } = view, column = shown.columns[date];
  const root = useRef<HTMLDivElement>(null), room = useRoom(root), today = todayOf(Date.now()) / 86_400_000;
  const mode: Mode = set.mode === "week" ? "week" : "month", small = room.w > 0 && room.w < SMALL[mode];
  const days = useMemo(() => daysOf(shown, rows, date, !view.sort), [shown, rows, date, view.sort]);
  const [day, setTheDay] = useState(() => b.day ?? opensOn(days, today, mode));
  const setDay = (d: number) => { b.day = d; setTheDay(d); };

  // ---- what a card is made of ----------------------------------------------------------------------------------
  const deck = useMemo((): Deck => {
    // What was found for a table stays, or a card would change its name while the person moves it.
    const names = JSON.stringify([shown.columns.map((c) => c.name), date]);
    if (b.guess?.for !== names) b.guess = { for: names, is: guess(shown, date) };
    const found = b.guess.is, own = colOf(shown, set.title), title = own >= 0 ? own : found.title, wanted = set.colour === null ? -1 : colOf(shown, set.colour) >= 0 ? colOf(shown, set.colour) : found.colour, colour = wanted === title ? -1 : wanted;
    const show = (colsOf(shown, set.show) ?? found.show).filter((c) => c !== title && c !== colour && c !== date).slice(0, MOST_SHOWN);
    return { sheet: shown, date, title, colour, show, hue: colour < 0 ? () => null : huesOf(shown, colour) };
  }, [shown, date, set.title, set.colour, set.show]);

  // ---- changes -------------------------------------------------------------------------------------------------
  const works = !!column.work, movable = (row: number): boolean => canType && !works && canHold(shown, row, date), adds = canType && !works;
  const [held, setHeld] = useState<number>(), [told, setTold] = useState(""), [still, setStill] = useState<"" | "say" | "said">("");
  const [menu, setMenu] = useState<{ row: number; at: { x: number; y: number }; from: HTMLElement }>(), [moving, setMoving] = useState<number>(), [full, setFull] = useState<{ day: number; at: { x: number; y: number } }>(), [choosing, setChoosing] = useState<{ x: number; y: number }>();
  const [going, setGoing] = useState<{ x: number; y: number }>();
  /** Where the keyboard goes once this is drawn, also when nothing else changed. */
  const [, draw] = useReducer((n: number) => n + 1, 0), want = useRef<{ row?: number; day: number } | null>(null);
  /** The column that was found is the chosen one from the first change on: emptying its last cell must not take it away. */
  const pin = () => { if (colOf(shown, set.date) < 0) desk.saved.pinned(p.file, () => onSet({ date: refOf(shown, date) })); };
  const cannot = () => { if (canType) setStill((s) => s || "say"); };
  const onDay = (row: number): number | null => { const k = shown.key(row, date); return k === null ? null : Math.floor(k / 86_400_000); };
  /** Puts a row on a day. With the keyboard the calendar goes along; under the pointer it stays where it is. */
  const put = (row: number, to: number, follow: boolean) => {
    if (!movable(row)) { cannot(); return; }
    if (onDay(row) !== to) { pin(); desk.type(row, date, writeDate(shown, date, msOf(to), row)); setTold(`${titleOfRow(deck, row).slice(0, 80)} is on ${dayName(to)} now.`); }
    setHeld(row);
    if (follow) { want.current = { row, day: to }; setDay(to); draw(0); } else if (!small && spanOf(day, mode).every((x, i) => (i ? to <= x : to >= x))) setDay(to);
  };
  const takeOff = (row: number) => {
    if (!movable(row)) { cannot(); return; }
    // Let go where it came from: words such as “TBC” stay.
    if (onDay(row) === null) return;
    pin();
    if (desk.typeSaid([{ row, col: date, text: "" }], `Took the date off ${titleOfRow(deck, row).slice(0, 40)}`)) setHeld(row);
  };
  // The panel takes room: the calendar may turn small beside it, and then has the day of the open row in front.
  const open = (row: number) => { const on = onDay(row); setFull(undefined); if (on !== null && spanOf(day, mode).every((x, i) => (i ? on <= x : on >= x))) setDay(on); p.onOpen(row); };
  const mine = useRef(false);
  const add = (to: number) => {
    const row = shown.rows;
    pin();
    // A cell past the last row makes the row: one step, taken back whole.
    desk.type(row, date, writeDate(shown, date, msOf(to)));
    if ((desk.view()?.shown.rows ?? 0) <= row) return;
    setDay(to); setHeld(row); mine.current = true;
    want.current = { row, day: to };
    open(row);
  };
  const carried = useCarry(root, { may: movable, no: cannot, drop: (row, where) => { if (where === NONE) takeOff(row); else put(row, Number(where), false); } });

  // ---- going about ---------------------------------------------------------------------------------------------
  const go = (to: number) => { want.current = { day: to }; setDay(to); draw(0); };
  const turn = (by: number) => setDay(paged(day, mode, by));
  /** The card the keyboard was on last. Small and wide are drawn anew, so it is looked for in the other one. */
  const on = useRef<number | null>(null);
  useLayoutEffect(() => { const row = on.current, at = row === null ? null : onDay(row); if (row !== null && at !== null && document.activeElement === document.body) want.current = { row, day: at }; }, [small]);
  useLayoutEffect(() => {
    const w = want.current, el = root.current;
    if (!w || !el) return;
    want.current = null;
    const to = (w.row === undefined ? null : el.querySelector<HTMLElement>(`[data-row="${w.row}"]`)) ?? el.querySelector<HTMLElement>(`[data-day="${w.day}"]`);
    to?.focus();
  });
  const into = (): boolean => { const first = root.current?.querySelector<HTMLElement>(`[data-of="${day}"] [data-stop]`); first?.focus(); return !!first; };
  const keys = (e: KeyboardEvent) => onKeys(e, { mode, day, go, into, move: (row, by) => put(row, onDay(row) === null ? day : (onDay(row) as number) + by, true), menu: (row, el) => { const r = el.getBoundingClientRect(); setMenu({ row, at: { x: r.left + 8, y: r.bottom }, from: el }); } });
  const acts: CardActs = { open, menu: (row, at, from) => setMenu({ row, at, from }) };
  // Other rows, or the same ones in another order, have other numbers: the card that was held is let go, but for a row that was just added.
  useEffect(() => { if (mine.current) mine.current = false; else setHeld(undefined); }, [rows]);

  // ---- drawing -------------------------------------------------------------------------------------------------
  const tray = days.none.length > 0 && !small && (typeof set.tray === "boolean" ? set.tray : room.w >= TRAY_FROM), here = countIn(days, day, mode), [from, to] = spanOf(day, mode), near = here ? null : nearest(days, day), choicesAt = (el: HTMLElement) => { const r = el.getBoundingClientRect(); return { x: Math.max(8, r.right - 280), y: r.bottom + 4 }; };
  const parts = { days, deck, acts, day, today, mode, held, movable };
  return (
    <div ref={root} class="cal" data-small={small || undefined} data-mode={mode} onKeyDown={keys} onFocusIn={(e) => { const row = (e.target as Element).closest<HTMLElement>("[data-row]")?.dataset.row; on.current = row === undefined ? null : Number(row); }}>
      <div class="cal-bar">
        {(!small || today < from || today > to) && <Button size="sm" onClick={() => setDay(today)}>Today</Button>}
        <span class="cal-turn"><span data-flip=""><IconButton icon="left" label={mode === "week" ? "Previous week" : "Previous month"} onClick={() => turn(-1)} /></span><span data-flip=""><IconButton icon="right" label={mode === "week" ? "Next week" : "Next month"} onClick={() => turn(1)} /></span></span>
        <h2 class="cal-title"><button type="button" aria-haspopup="dialog" aria-expanded={!!going} title="Go to a day" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setGoing(going ? undefined : { x: r.left, y: r.bottom + 4 }); }}><span aria-live="polite">{titleOf(day, mode)}</span><Icon name="down" size={12} /></button></h2>
        <span class="cal-n">{here ? count(here, "row") : ""}</span>
        <span class="grow" />
        {days.none.length > 0 && !small && <Button size="sm" kind="ghost" pressed={tray} onClick={() => onSet({ tray: !tray })}>{days.none.length.toLocaleString("en-US")} without a date</Button>}
        <span class="cal-how">
          <Segmented kind="choice" label="Show" items={[{ value: "month", label: "Month" }, { value: "week", label: "Week" }]} value={mode} onChange={(m) => onSet({ mode: m === "week" ? "week" : undefined })} />
          <button type="button" class="cal-by" aria-haspopup="dialog" aria-expanded={!!choosing} aria-label={`By ${column.name}. Choose what the calendar shows`} title="Choose what the calendar shows" onClick={(e) => setChoosing(choosing ? undefined : choicesAt(e.currentTarget))}><Icon name="sliders" size={14} /><span>By {column.name}</span></button>
        </span>
      </div>
      {still === "say" ? <div class="cal-say" role="status"><Icon name="lock" size={13} /><span>{works ? `${column.name} is worked out from other columns, so its dates can't be moved here.` : rows.some((r) => shown.joined?.(r, date)) ? "This date is joined with other cells in Excel, so it can't be moved here." : "A formula works this date out, so it can't be moved here."}</span><button type="button" class="cal-link" onClick={() => setStill("said")}>OK</button></div>
        : !days.days.length && days.none.length > 0 ? <div class="cal-say"><span>{adds ? "No row has a date yet. Move one onto its day, or press the plus on a day to add one." : "No row has a date yet."}</span></div> : null}
      <div class="cal-body">
        {small ? <Small {...parts} onAdd={adds ? add : undefined} onDay={setDay} /> : <Wide {...parts} onAdd={adds ? add : undefined} onDay={setDay} onFull={(d, el) => { const r = el.getBoundingClientRect(); setFull({ day: d, at: { x: r.left, y: r.top } }); }} />}
        {tray && <aside class="cal-tray" aria-label="Rows without a date" data-drop={NONE} data-of={NONE}>
          <div class="cal-tray-h"><b>Without a date</b><span class="cal-n">{days.none.length.toLocaleString("en-US")}</span><span class="grow" /><IconButton icon="x" size={14} label="Close the list of rows without a date" onClick={() => onSet({ tray: false })} /></div>
          <div class="cal-tray-list" data-scrolls=""><Cards rows={days.none} first={held} deck={deck} acts={acts} tab movable={adds} /></div>
        </aside>}
        {near !== null && carried === null && <div class="cal-near" data-tray={tray || undefined}><span>No rows in this {mode}. The nearest {rowsOn(days, near).length === 1 ? "is" : "are"} on {dayName(near)}.</span><button type="button" class="cal-link" onClick={() => setDay(near)}>Go there</button></div>}
        {!tray && carried !== null && onDay(carried) !== null && <div class="cal-off" data-drop={NONE}><Icon name="cal" size={16} /><span>Drop here to take the date off</span></div>}
      </div>
      <span id="cal-keys" class="sr-only">Alt with an arrow key moves it a day or a week. Shift+F10 has more.</span>
      <span class="sr-only" role="status">{told}</span>
      {going && <GoTo start={plainDate(msOf(day))} at={going} onGo={(d) => { setGoing(undefined); go(d); }} onClose={() => setGoing(undefined)} />}
      {choosing && <Choices deck={deck} at={choosing} onSet={onSet} onDate={(c) => { b.day = undefined; onSet({ date: refOf(shown, c) }); }} onClose={() => setChoosing(undefined)} />}
      {full && <DayRows day={full.day} rows={rowsOn(days, full.day)} deck={deck} acts={acts} movable={movable} at={full.at} onAdd={adds ? () => { setFull(undefined); add(full.day); } : undefined} onClose={() => setFull(undefined)} />}
      {menu && <CardMenu at={menu.at} from={menu.from} dated={onDay(menu.row) !== null} movable={movable(menu.row)} onOpen={p.onOpen === p.onRow ? undefined : () => open(menu.row)} onTable={() => { setFull(undefined); p.onRow(menu.row, date); }} onMove={() => { setFull(undefined); setMoving(menu.row); }}
        onDays={(by) => { setFull(undefined); put(menu.row, (onDay(menu.row) ?? day) + by, true); }} onNone={() => { setFull(undefined); takeOff(menu.row); }} onClose={() => setMenu(undefined)} />}
      {moving !== undefined && <MoveDialog title={titleOfRow(deck, moving)} start={plainDate(msOf(onDay(moving) ?? day))} says={(d) => writeDate(shown, date, msOf(d), moving)} onClose={() => setMoving(undefined)} onMove={(d) => { setMoving(undefined); put(moving, d, true); }} />}
    </div>
  );
}

export const calendarSketch = () => (
  <svg viewBox="0 0 56 36" aria-hidden="true">
    <g fill="currentColor" opacity=".28">{[0, 1, 2, 3, 4].flatMap((x) => [0, 1, 2].map((y) => <rect key={`${x}${y}`} x={4 + x * 10} y={5 + y * 9.5} width="8" height="7.5" rx="1.5" />))}</g>
    <rect x="14" y="14.5" width="8" height="7.5" rx="1.5" fill="var(--accent)" opacity=".8" /><rect x="34" y="5" width="8" height="7.5" rx="1.5" fill="var(--accent)" opacity=".45" /><rect x="24" y="24" width="8" height="7.5" rx="1.5" fill="var(--accent)" opacity=".45" />
  </svg>
);
