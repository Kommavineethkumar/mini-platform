// How an event of another workspace is drawn (otherPlaces.ts): a block in Week and Day, a row in Month and in the Agenda, and the small card
// a press opens. They are events, only not of this schedule: solid, with a stripe and a dot in the place's colour and the place by name.
// The text is always in ink, so any colour reads. They cannot be dragged or edited, and the card's one button opens them where they live.
import { useEffect } from "preact/hooks";
import { Button, Icon, Popover } from "@mini/kit";
import { dayLabel } from "./freeTime";
import { MINUTE, clock, dayFromKey, dayKey, rangeLabel, type Span } from "./model";
import { thenSaid, type AwayItem } from "./otherPlaces";

export type OpenAway = (item: AwayItem, at: { x: number; y: number }) => void;
const colour = (i: AwayItem) => ({ "--place": i.place.color });
const past = (i: AwayItem, now: number) => (i.end <= now ? " past" : "");
/** Where the card opens: under the start of what was pressed. */
const under = (e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); return { x: r.left, y: r.bottom + 4 }; };
const Dot = () => <span class="place-dot" aria-hidden="true" />;
/** `words` only where they are not written beside it. */
export const ClashMark = ({ words }: { words?: string }) => <span class="clash-mark" aria-hidden="true" title={words}><Icon name="warn" size={11} /></span>;

/** All of it in words: what, where, when, and that it is not of this schedule. */
const said = (i: AwayItem, when: string, clash: string | undefined) => `${i.title}, in ${i.place.name}, ${when}, not on this schedule and only seen by you${clash ? `. ${clash}` : ""}`;

/** The inside of a block of the grid, which places it. `stop`: what makes it part of the grid's own arrow order. */
export function AwayBlock({ item: i, size, day, now, hour12, clash, stop, onOpen }: {
  item: AwayItem; size: "xs" | "sm" | "md"; day: string; now: number; hour12: boolean; clash: string | undefined; stop: Record<string, unknown>; onOpen: OpenAway | undefined;
}) {
  const time = rangeLabel(i.start, i.end, hour12);
  return (
    <button type="button" class={`ev-body away${past(i, now)}`} style={colour(i)} data-away={i.key} {...stop} aria-haspopup="dialog" aria-label={said(i, `${day}, ${time}`, clash)}
      title={clash ?? `${i.title} · ${i.place.name}`} onClick={(e) => onOpen?.(i, under(e))}>
      <span class="ev-title"><Dot /><span class="t">{i.title}</span>{clash && <span class="marks" aria-hidden="true"><ClashMark words={clash} /></span>}</span>
      {size !== "xs" && <span class="ev-time">{time}{size === "sm" && ` · ${i.place.name}`}</span>}
      {size === "md" && <span class="ev-meta">{i.place.name}{i.onlyMe ? " · Only me" : ""}</span>}
    </button>
  );
}

export function AwayMonthRow({ item: i, day, now, hour12, clash, tabIndex, onOpen }: { item: AwayItem; day: number; now: number; hour12: boolean; clash: string | undefined; tabIndex: number; onOpen: OpenAway | undefined }) {
  return (
    <button type="button" class={`month-ev away${past(i, now)}`} style={colour(i)} data-away={i.key} tabIndex={tabIndex} aria-haspopup="dialog" aria-label={said(i, rangeLabel(i.start, i.end, hour12), clash)}
      title={clash ?? `${rangeLabel(i.start, i.end, hour12)} · ${i.title} · ${i.place.name}`} onClick={(e) => onOpen?.(i, under(e))}>
      <Dot />{i.start >= day && <span class="when">{clock(i.start, hour12)}</span>}<span class="t">{i.title}</span>{clash && <ClashMark words={clash} />}
    </button>
  );
}

/** `time`: this day's part of it, in the Agenda's words. */
export function AwayRow({ item: i, time, now, clash, flipKey, onOpen }: { item: AwayItem; time: string; now: number; clash: string | undefined; flipKey: string; onOpen: OpenAway }) {
  return (
    <li data-flip-key={flipKey} class={`row away${past(i, now)}`} style={colour(i)}>
      <button type="button" class="row-open" data-away={i.key} aria-haspopup="dialog" aria-label={said(i, time, clash)} title={clash} onClick={(e) => onOpen(i, under(e))}>
        <span class="row-time">{time}</span>
        <span class="row-title"><Dot /><span class="t">{i.title}</span>{clash && <span class="marks-text"><span class="mark clash-said"><ClashMark />{clash}</span></span>}</span>
        <span class="row-who">{i.place.name}</span>
      </button>
    </li>
  );
}

const CARD_WIDTH = 280;
export function AwayCard({ item: i, at, hour12, clash, onOpen, onClose }: { item: AwayItem; at: { x: number; y: number }; hour12: boolean; clash: string | undefined; onOpen(): void; onClose(): void }) {
  const day = dayFromKey(i.day) ?? i.start, last = dayKey(i.end - MINUTE) === i.day ? "" : `, until ${dayLabel(i.end - MINUTE)}`;
  return (
    <Popover x={at.x} y={at.y} width={CARD_WIDTH} role="dialog" modal label={i.title} onClose={onClose}>
      <div class="away-card" style={colour(i)}>
        <p class="away-title"><Dot /><span>{i.title}</span></p>
        <p class="away-when">{dayLabel(day)}, {rangeLabel(i.start, i.end, hour12)}{last}</p>
        <p class="away-where">In {i.place.name}. Only you see this here.</p>
        {clash && <p class="away-clash"><ClashMark /><span>{clash}.</span></p>}
        <Button size="sm" class="away-go" onClick={onOpen}><span class="away-go-t">Open in {i.place.name}</span></Button>
      </div>
    </Popover>
  );
}

/**
 * One line under the time in the event dialog, kept true while the time is being chosen. It is only drawn: nothing of it is in the event.
 * `onLook` says which days it needs, `days` of them from the chosen one on, and null when the dialog goes.
 */
export function AlsoThen({ span, items, hour12, days, onLook }: { span: Span & { title: string }; items: readonly AwayItem[]; hour12: boolean; days: number; onLook(day: string | null, days: number): void }) {
  const day = dayKey(span.start);
  useEffect(() => { onLook(day, days); }, [day, days]);
  useEffect(() => () => onLook(null, 0), []);
  const words = thenSaid(span, items, hour12);
  // Always there to be heard from; out of the way while it has nothing to say.
  return <p class={words ? "when-said also-then" : "sr-only"} role="status">{words && <><ClashMark /><span>{words}</span></>}</p>;
}
