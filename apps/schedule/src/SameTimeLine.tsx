// The line under the times of an event being made or moved, when the person already has something then (sameTime.ts).
import { Icon } from "@mini/kit";
import { type Occurrence, rangeLabel, type Span } from "./model";
import { sameTimeSaid, type SameTime } from "./sameTime";

export function SameTimeLine({ found, itself, span, hour12, onPick }: { found: SameTime; span?: Span; /** The event being made, when it is there already. */ itself?: Occurrence; hour12: boolean; onPick: (span: Span) => void }) {
  const { events, next } = found;
  // The status stays in the page, so what appears in it is read out.
  return (
    <div class="same-time">
      <p role="status">{(itself || events.length > 0) && <><Icon name="info" size={12} /><span>{sameTimeSaid(events, hour12, itself, span)}</span></>}</p>
      {/* Another time is no help when it is there already. */}
      {events.length > 0 && !itself && next && <button type="button" onClick={(e) => {
        // It goes once the time is free: the keyboard goes on to the times it set.
        const form = e.currentTarget.closest("form");
        onPick(next);
        form?.querySelector<HTMLElement>('input[type="time"]')?.focus({ preventScroll: true });
      }}>Use {rangeLabel(next.start, next.end, hour12)} instead</button>}
    </div>
  );
}
