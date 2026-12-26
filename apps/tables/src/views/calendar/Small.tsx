/** biome-ignore-all lint/a11y/useSemanticElements: days that hold cards and take the keyboard; the ARIA grid pattern says what a <table> would */
/** biome-ignore-all lint/a11y/useFocusableInteractive: one day at a time is a stop, its row and its heading never are */
// For a narrow view: every day in little, with a mark for each of its rows or their count, and the rows of the chosen one under it.
import { Icon } from "@mini/kit";
import { WEEKDAYS } from "@mini/tables/ask";
import { count } from "../../words";
import { Cards } from "./Card";
import { dateOf, dayName, rowsOn, titleOf, weeksOf } from "./months";
import { dayLabel, marks, type Parts } from "./Weeks";

export function Small(p: Parts) {
  const { days, deck, day, mode } = p, rows = rowsOn(days, day);
  return (
    <div class="cal-small" data-scrolls="">
      <div class="cal-mini" role="grid" aria-label={titleOf(day, mode)}>
        <div role="row" class="cal-names">{WEEKDAYS.map((w, i) => <span key={w} role="columnheader" aria-label={w} data-off={i > 4 || undefined}>{w.slice(0, 2)}</span>)}</div>
        {weeksOf(day, mode).map((ds) => (
          <div key={ds[0]} role="row" class="cal-mini-week">
            {ds.map((d) => {
              const on = rowsOn(days, d);
              return (
                <button key={d} type="button" role="gridcell" class="cal-mini-day" data-day={d} data-drop={d} tabIndex={d === day ? 0 : -1} aria-label={dayLabel(d, on.length, p.today)} {...marks(d, p)} onClick={() => p.onDay(d)}>
                  <span class="cal-num">{dateOf(d).d}</span>
                  <span class="cal-dots-row" aria-hidden="true">{on.length > 3 ? <span class="cal-n">{on.length > 999 ? "999+" : on.length}</span> : on.map((r) => { const t = deck.colour < 0 ? "" : deck.sheet.text(r, deck.colour).trim(), hue = t ? deck.hue(t) : null; return <i key={r} style={hue === null ? undefined : { "--h": `var(--peer-${hue})` }} />; })}</span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <section class="cal-list" aria-label={dayName(day)} data-of={day}>
        <div class="cal-list-h"><b>{dayName(day)}</b><span class="cal-n">{rows.length ? count(rows.length, "row") : ""}</span></div>
        {rows.length > 0 ? <Cards key={day} rows={rows} first={p.held} deck={deck} acts={p.acts} tab movable={p.movable(rows[0])} /> : <p class="cal-nothing">Nothing on this day.</p>}
        {p.onAdd && <button type="button" class="cal-more cal-list-add" data-stop="" onClick={() => p.onAdd?.(day)}><Icon name="plus" size={14} />Add a row</button>}
      </section>
      {days.none.length > 0 && <section class="cal-list" aria-label="Rows without a date" data-of="none" data-drop="none">
        <div class="cal-list-h"><b>Without a date</b><span class="cal-n">{count(days.none.length, "row")}</span></div>
        <Cards rows={days.none} deck={deck} acts={p.acts} tab movable={!!p.onAdd} />
      </section>}
    </div>
  );
}
