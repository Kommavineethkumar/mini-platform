// "Keep a PDF's dates" (Labs, `labsKeepDates`): a day as a leaf of a tear-off calendar, its month over its number. It is the
// control too: a faint pencil circle waits round the number, and a press draws the pen's ring there, as on a wall calendar.
import { penOf } from "../passon/pen";
import { dayText } from "./model";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The leaf in the pen's own units, and where its number stands in them. */
const W = 40, H = 44, MIDDLE = { x: 20, y: 28 };
const numberBox = (n: number) => { const w = n > 9 ? 18 : 10; return { x: MIDDLE.x - w / 2, y: MIDDLE.y - 7, w, h: 14 }; };

/** The ring round a day's number, and its tick once it is done. */
export function DayRing({ id, n, done, fresh, small }: { id: string; n: number; done?: boolean; fresh?: boolean; small?: boolean }) {
  const { strokes, tick } = penOf(id, [numberBox(n)], { done });
  return (
    <svg class="date-ring" aria-hidden="true" viewBox={small ? `4 14 32 28` : `0 0 ${W} ${H}`} data-fresh={fresh ? "" : undefined}>
      {strokes.map((d) => <path key={d} d={d} pathLength={1} />)}
      {tick && <path class="date-tick" d={tick} pathLength={1} />}
    </svg>
  );
}

export function DayLeaf({ day, name, ring, past, onPress }: {
  /** Days since 1970. */
  day: number;
  /** The date as the PDF writes it. */
  name: string;
  /** Kept: whose ring it is. */
  ring: { id: string; done: boolean; fresh: boolean } | null;
  past: boolean;
  onPress(): void;
}) {
  const [, month = "1", date = "1"] = dayText(day).split("-"), n = Number(date);
  return (
    <button type="button" class="date-leaf" aria-pressed={!!ring} aria-label={`Keep ${name}`} title={ring ? "Let this date go" : "Keep this date"} data-past={past ? "" : undefined} onClick={onPress}>
      <span class="date-month" aria-hidden="true">{MONTHS[Number(month) - 1]}</span>
      <span class="date-n" aria-hidden="true">{n}</span>
      {ring ? <DayRing id={ring.id} n={n} done={ring.done} fresh={ring.fresh} /> : <svg class="date-ring" aria-hidden="true" viewBox={`0 0 ${W} ${H}`}><ellipse class="date-pencil" cx={MIDDLE.x} cy={MIDDLE.y} rx={14} ry={11.5} /></svg>}
    </button>
  );
}
