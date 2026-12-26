// The line under the header while a search has matches at other times (elsewhere.ts): each is one press from the day it is on.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Chip, useMakesRoom } from "@mini/kit";
import { whenFound } from "./elsewhere";
import { iconFor } from "./about";
import type { Occurrence } from "./model";

/** How many show at first, and once "more" is pressed: past that, a longer word finds it sooner than a longer list. */
const FEW = 3, MANY = 20;

export function ElsewhereLine({ found, query, none, now, onGo }: {
  found: readonly Occurrence[]; query: string;
  /** Nothing on screen matches either. */
  none: boolean;
  now: number; onGo: (o: Occurrence) => void;
}) {
  const [all, setAll] = useState(false);
  useEffect(() => setAll(false), [query]);
  // "More" goes as it is pressed: the keyboard moves on to the first event it brought.
  const line = useRef<HTMLElement>(null), opened = useRef(false);
  useLayoutEffect(() => {
    if (!all || !opened.current) return;
    opened.current = false;
    line.current?.querySelectorAll("button")[FEW]?.focus();
  }, [all]);
  // The chips it brought fade in, and the schedule under the line slides when they take another row.
  useMakesRoom(line, all ? "all" : "few", all ? `button:nth-of-type(n + ${FEW + 1})` : ":not(*)");
  // One chip more than the few is shown as itself: "1 more" would take its place.
  const shown = found.slice(0, all ? MANY : found.length === FEW + 1 ? FEW + 1 : FEW);
  const rest = found.length - shown.length;
  return (
    <section ref={line} class="elsewhere" aria-label="Matches at other times">
      <span class="elsewhere-said">{none ? "No match here. At other times:" : "Also at other times:"}</span>
      {shown.map((o) => (
        <Chip key={o.id} icon={iconFor(o.value)} title={`Go to ${o.value.title}`} onClick={() => onGo(o)}>
          <span class="t">{o.value.title}</span>{" "}<span class="elsewhere-when">{whenFound(o.value.start, now)}</span>
        </Chip>
      ))}
      {rest > 0 && (all ? <span class="elsewhere-said">and {rest} more. Type more letters to narrow it down.</span>
        : <Chip expanded={false} onClick={() => { opened.current = true; setAll(true); }}>{rest} more</Chip>)}
    </section>
  );
}
