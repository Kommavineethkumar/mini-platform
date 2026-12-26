// What the daily notes look like: the row above the notes list, and the strip over a day's note with the days before and after
// it. Drawn the same for the notes on this device (useToday.tsx) and for a team's (useTeamToday.tsx).
import type { ComponentChildren } from "preact";
import type { Ref } from "../ui/types";
import { Icon, IconButton } from "@mini/kit";
import { dateOf, dayTitle, type DayNote } from "./model";
import "./today.css";

/** `said`: why pressing it opened nothing, in words. */
export function DayRow({ today, current, title, said, onPress }: { today: string; current: boolean; title: string; said?: string | null; onPress: () => void }) {
  return (
    <div class="day-way" data-mini-region="note-list/today" data-mini-region-label="Today">
      <button type="button" class="rail-row" aria-current={current ? "page" : undefined} title={title} onClick={onPress}>
        <Icon name="cal" size={14} /><span class="rail-label">Today</span>
        <span class="rail-count">{dateOf(today).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}</span>
      </button>
      {said && <p class="day-said">{said}</p>}
    </div>
  );
}

/** `children`: what can be done about this day, as buttons. */
/** The first words of a day, short enough for a tip. */
const tip = (say: string, to: DayNote | undefined, opening?: (d: DayNote) => string): string | undefined => {
  if (!to) return undefined;
  const words = opening?.(to) ?? "";
  return `${say}: ${dayTitle(to.day)}${words ? `. ${words.length > 90 ? `${words.slice(0, 88).trimEnd()}…` : words}` : ""}`;
};

/** `lead`: beside the arrows; `start`: the mood and a question, at the end of the line. */
export function DayStrip({ box, before, after, busy = false, open, words, opening, lead, start, children }: {
  box: Ref<HTMLElement | null>; before: DayNote | undefined; after: DayNote | undefined; busy?: boolean;
  /** The first words of a day's note, to look at before going there. */
  opening?: (d: DayNote) => string; lead?: ComponentChildren; start?: ComponentChildren;
  open: (id: string) => Promise<boolean>; words: string; children?: ComponentChildren;
}) {
  const walk = async (to: DayNote | undefined) => {
    if (!to || !await open(to.id)) return;
    // The first or the last day: the arrow just pressed is off now, so the keyboard goes to the other one.
    setTimeout(() => { if (!document.activeElement || document.activeElement === document.body) box.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus(); }, 0);
  };
  return (
    <section ref={box} class="day-strip" aria-label="Daily notes" data-mini-region="editor/day" data-mini-region-label="Daily notes">
      <span class="day-arrows">
        <IconButton icon="left" label="Previous day" title={tip("Previous day", before, opening)} disabled={!before || busy} onClick={() => void walk(before)} />
        <IconButton icon="right" label="Next day" title={tip("Next day", after, opening)} disabled={!after || busy} onClick={() => void walk(after)} />
        {lead}
      </span>
      <span class="day-words" role="status">{words}</span>
      {children && <span class="day-acts">{children}</span>}
      {start && <span class="day-start">{start}</span>}
    </section>
  );
}
