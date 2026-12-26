// A year as its weeks, a quarter to a line. Each week is one column as tall as its hours, in the colours of what they went to, with
// their number under it. The arrow keys go from week to week, up and down a quarter.
import { categoryName } from "../core";
import { colourOf, hoursWord } from "../usual/model";
import { average, countsOf, heldWords, periodName, spanWords, valueWord, type YearWeek } from "./monthsModel";

const monthWord = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { month: "short" });
/** The month a week begins, when it holds the first of one: named under its column. */
const begins = (w: YearWeek): string => (w.from.slice(8) === "01" ? w.from : w.from.slice(0, 7) !== w.to.slice(0, 7) ? w.to : "");

export function YearGrid({ quarters, today, open, stop, setStop, onOpen, onTurn }: {
  quarters: { from: string; to: string; closed: number; weeks: YearWeek[] }[]; today: string; open: string; stop: string; setStop: (week: string, focus: boolean) => void; onOpen: (week: string) => void; onTurn: (n: number) => void;
}) {
  const all = quarters.flatMap((q) => q.weeks), most = Math.max(1, ...all.map((w) => w.closed.length));
  const onKey = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key === "PageUp" || e.key === "PageDown") { e.preventDefault(); onTurn(e.key === "PageUp" ? -1 : 1); return; }
    const q = quarters.findIndex((x) => x.weeks.some((w) => w.start === stop)), row = quarters[q]?.weeks ?? [], i = row.findIndex((w) => w.start === stop), at = all.findIndex((w) => w.start === stop);
    const near = (n: number) => { const r = quarters[q + n]?.weeks; return r?.[Math.min(i, r.length - 1)]; };
    const next = { ArrowLeft: all[at - 1], ArrowRight: all[at + 1], ArrowUp: near(-1), ArrowDown: near(1), Home: row[0], End: row[row.length - 1] }[e.key];
    if (!(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key))) return;
    e.preventDefault();
    if (next && next.from <= today) setStop(next.start, true);
  };
  // biome-ignore lint/a11y/noStaticElementInteractions: the keys belong to the week buttons in it
  return <div class="mo-year" onKeyDown={onKey}>{quarters.map((q) => {
    const name = `${periodName(q.from, true)} to ${periodName(q.to, true)}`;
    // biome-ignore lint/a11y/useSemanticElements: a quarter of the chart with its name, not a set of fields
    return <div key={q.from} class="mo-quarter" role="group" aria-label={name}>
      <h3>{name}<span>{`${q.from}-01` > today ? "Still to come" : hoursWord(q.closed)}</span></h3>
      <ol>{q.weeks.map((w) => {
        const n = w.closed.length, avg = average(w.closed), label = begins(w), ahead = w.from > today, said = `${spanWords(w.from, w.to, today)}: ${ahead ? "still to come" : heldWords(w.rows, w.to >= today)}`;
        return <li key={w.start}><button type="button" class={`mo-week${n ? "" : " is-empty"}${w.from <= today && today <= w.to ? " is-today" : ""}`} data-week={w.start} tabIndex={stop === w.start ? 0 : -1} disabled={ahead} aria-pressed={open === w.start} aria-label={said} title={said} onClick={() => { setStop(w.start, false); onOpen(w.start); }}>
          <span class="mo-col">{countsOf(w.closed).sort((a, b) => colourOf(a.category) - colourOf(b.category)).map((c) => <i key={c.category} data-cat={colourOf(c.category)} title={categoryName(c.category)} style={{ height: `${(c.hours / most) * 100}%` }}/>)}</span>
          <span class="mo-n">{ahead ? "" : n || "–"}</span><span class="mo-v">{avg === null ? "" : valueWord(Math.round(avg * 10) / 10)}</span><span class="mo-m">{label ? monthWord(label) : ""}</span>
        </button></li>;
      })}</ol>
    </div>;
  })}</div>;
}
