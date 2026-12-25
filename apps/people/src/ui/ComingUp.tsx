// The page when no one is open: the days that come next, in the order they come. It is what an address book never tells.
import type { ComponentChildren } from "preact";
import { useRef } from "preact/hooks";
import { dayWords } from "../core/days";
import type { Coming } from "../types";
import { howSoon } from "./days";
import { Face } from "./Photo";
import { moveRows, useRowStops } from "@mini/kit/src/rowStops";

export const COMING_DAYS = 30;
/** A day this long ago can still be wished well for. */
export const PASSED_DAYS = 7;
const MOST = 12;
const capital = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);
export const dayShown = (c: Coming): string => { const [, month, day] = c.day.split("-").map(Number) as [number, number, number]; return dayWords({ month, day }); };

/** "Asha Rao, birthday tomorrow": the first of what comes, for the row in the list. */
export function SoonSaid({ list }: { list: Coming[] }) {
  const c = list[0];
  if (!c) return null;
  const more = list.length - 1;
  // The sentence keeps its own direction, so a name from another script stands in it and does not turn it round.
  return <span dir="ltr"><bdi>{c.name}</bdi>: <bdi>{`${c.label.charAt(0).toLocaleLowerCase()}${c.label.slice(1)}`}</bdi>{`${c.inDays < 0 ? "," : ""} ${howSoon(c.inDays)}${more ? `, and ${more} more` : ""}`}</span>;
}

type Shown = { photoOf: (id: string) => string | undefined; onOpen: (id: string) => void };
function Days({ list, label, photoOf, onOpen }: Shown & { list: Coming[]; label?: string }) {
  return (
    <ol class="pp-soon-list" aria-labelledby={label} onKeyDown={moveRows}>
      {list.slice(0, MOST).map((c) => (
        <li key={`${c.id}-${c.kind}-${c.label}`}>
          <button type="button" class="pp-soon-row" data-col="open" onClick={() => onOpen(c.id)}>
            <Face name={c.name} size={36} photo={photoOf(c.id)} />
            <span class="pp-soon-text"><span class="pp-row-name"><bdi>{c.name}</bdi></span><span class="pp-row-under"><bdi>{c.label}</bdi></span></span>
            <span class="pp-soon-when"><span data-near={c.inDays >= 0 && c.inDays <= 1 ? "" : undefined}>{capital(howSoon(c.inDays))}</span><span class="pp-quiet">{dayShown(c)}</span></span>
          </button>
        </li>
      ))}
    </ol>
  );
}

/** `past`: the days of the last week, for somebody who was away. */
export function ComingUp({ list, past, back, ...on }: Shown & { list: Coming[]; past: Coming[]; back?: ComponentChildren }) {
  const page = useRef<HTMLDivElement>(null);
  useRowStops(page);
  return (
    <div class="pp-page pp-coming" ref={page}>
      <header class="pp-page-head">{back}<h1>Coming up</h1></header>
      {list.length === 0 ? <p class="pp-quiet">No birthdays or days to remember in the next {COMING_DAYS} days. Pick someone from the list to see their card.</p> : <Days list={list} {...on} />}
      {past.length > 0 && <><h2 class="pp-h2" id="pp-past">Just passed</h2><Days list={past} label="pp-past" {...on} /></>}
    </div>
  );
}
