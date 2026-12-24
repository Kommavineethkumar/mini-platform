// The line under the header that says which of the person's other workspaces have something in the days shown (otherPlaces.ts): a chip for
// each, which hides or shows it, and one button that goes from one clash to the next. Not there when no place has anything.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Chip } from "@mini/kit";
import type { Place } from "./otherPlaces";

const FEW = 5;
export interface PlaceCount { place: Place; count: number }

export interface PlacesLineProps {
  places: readonly PlaceCount[];
  hidden: ReadonlySet<string>;
  /** Other days were just asked about: the line stays as it was until the answer is here, so nothing below it jumps. */
  waiting: boolean;
  /** "2 clashes this week", or null when there are none. */
  clashes: string | null;
  onToggle(place: Place): void;
  onNextClash(): void;
}

export function PlacesLine(now: PlacesLineProps) {
  const last = useRef(now);
  if (!now.waiting) last.current = now;
  const { places, clashes } = last.current, { hidden, onToggle, onNextClash } = now;
  const [all, setAll] = useState(false);
  // "More" goes as it is pressed: the keyboard moves on to the first place it brought.
  const line = useRef<HTMLElement>(null), opened = useRef(false);
  useLayoutEffect(() => {
    if (!all || !opened.current) return;
    opened.current = false;
    line.current?.querySelectorAll("button")[FEW]?.focus();
  }, [all]);
  const listed = places.filter((p) => p.count > 0 || hidden.has(p.place.key));
  if (!listed.length) return null;
  // One place more than the few is shown as itself: "1 more" would take its room.
  const shown = all || listed.length === FEW + 1 ? listed : listed.slice(0, FEW), rest = listed.length - shown.length;
  const unopened = places.filter((p) => p.place.state === "unopened").map((p) => p.place.name);
  return (
    <section ref={line} class="places-line" aria-label="Your other workspaces">
      {shown.map(({ place, count }) => {
        const off = hidden.has(place.key), events = `${count} ${count === 1 ? "event" : "events"}`;
        return (
          <Chip key={place.key} class="place-chip" pressed={!off} lead={<span class="place-dot" style={{ "--place": place.color }} aria-hidden="true" />} count={count}
            label={`${place.name}, ${events}`} title={`${off ? "Show" : "Hide"} your events in ${place.name}`} onClick={() => onToggle(place)}>{place.name}</Chip>
        );
      })}
      {rest > 0 && <Chip expanded={false} onClick={() => { opened.current = true; setAll(true); }}>{rest} more</Chip>}
      {unopened.length > 0 && <span class="places-note">Open Schedule in {unopened.length > 1 ? `${unopened[0]} and ${unopened.length - 1} more` : unopened[0]} once to see all your events there.</span>}
      {clashes && <Button size="sm" kind="ghost" class="places-clash" icon="warn" title="Go to the next clash" onClick={onNextClash}>{clashes}</Button>}
    </section>
  );
}
