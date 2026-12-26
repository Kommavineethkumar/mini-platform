// "Plan time": the small panel with the next open times on the person's Schedule for a length, one press to take one, and a way to
// Schedule's own form. Board's tasks and Canvas's shapes open it; the app gives it `ask` (the kit never talks to the host) and does
// the rest itself. What is asked and how answers are read is in planTimeModel.ts.
import { useEffect, useState } from "preact/hooks";
import { Icon, MenuSep, Popover, Segmented, Skeleton } from "./components";
import { LENGTHS, LENGTH_LABEL, OFFERED, OPEN_TIME, offerOf, readTimes, slotWords, type Length, type Slot } from "./planTimeModel";
import type { IconName } from "./icons";
import "./planTime.css";

export const PLAN_WIDTH = 288;
const LENGTH_ITEMS = LENGTHS.map((l) => ({ value: l, label: LENGTH_LABEL[l] }));

export function TimesPanel({ at, label, length, onLength, due = "", today, ask, onPick, onForm, also, onClose }: {
  at: { x: number; y: number }; /** What the panel is called: "Plan time for this task". */ label: string; length: Length; onLength: (l: Length) => void;
  /** `YYYY-MM-DD` when the thing is due: what is open before it goes first. */ due?: string; today: string;
  /** Another app's action, or null when it gave no answer that counts. */ ask: (action: string, input: unknown) => Promise<unknown>;
  onPick: (s: Slot) => void; onForm: (first: Slot | undefined) => void;
  /** One more way, below what is said of this one's audience: an event for others. */ also?: { label: string; icon: IconName; run: (first: Slot | undefined) => void } | undefined; onClose: () => void;
}) {
  // undefined while they are looked for, null when Schedule gave no answer. An answer for another length is dropped.
  const [found, setFound] = useState<{ length: Length; times: Slot[] | null }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    void ask(OPEN_TIME, { minutes: Number(length), limit: OFFERED }).then((out) => { if (live) setFound({ length, times: readTimes(out, Date.now()) }); });
    return () => { live = false; };
  }, [length, attempt]);
  const times = found?.length === length ? found.times : undefined;
  const offer = times ? offerOf(times, due, today) : null;
  const first = offer?.first[0] ?? offer?.later[0];
  // Up and Down step between the times, as in a menu; Tab still goes through everything.
  const step = (e: KeyboardEvent) => {
    if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || !(e.currentTarget instanceof Element)) return;
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>("button")];
    const here = rows.indexOf(document.activeElement as HTMLElement);
    const next = rows[here + (e.key === "ArrowDown" ? 1 : -1)];
    if (here < 0 || !next) return;
    e.preventDefault();
    next.focus();
  };
  // Not where the line above the times says it already.
  const count = offer?.first.length ? offer.first.length + offer.later.length : 0;
  const row = (s: Slot) => <button key={s.stamp} type="button" class="mi" onClick={() => onPick(s)}><span>{slotWords(s, today)}</span></button>;
  return (
    <Popover x={at.x} y={at.y} width={PLAN_WIDTH} role="dialog" modal label={label} onClose={onClose}>
      <div class="plan-pop">
        <Segmented kind="choice" label="How long" items={LENGTH_ITEMS} value={length} onChange={onLength} />
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys are a second way between the buttons inside it. */}
        <div class="plan-times" aria-busy={times === undefined} onKeyDown={step}>
          {/* Always here: the times came without a word, and a line that comes with its words is often missed. */}
          <div role="status">
            {times === undefined && <span class="sr-only">Looking for open times on your Schedule…</span>}
            {times === null && <p>Schedule did not answer.</p>}
            {offer && !first && <p>No time this long is open in the next four weeks.</p>}
            {offer?.said && !offer.first.length && <p>{offer.said}</p>}
            {count > 0 && <span class="sr-only">{count === 1 ? "1 open time." : `${count} open times.`}</span>}
          </div>
          {times === undefined && Array.from({ length: OFFERED }, (_, i) => <div key={i} class="plan-wait" aria-hidden="true"><Skeleton width={i % 2 ? "58%" : "68%"} height={10} /></div>)}
          {times === null && <button type="button" class="mi" onClick={() => { setFound(undefined); setAttempt((n) => n + 1); }}><Icon name="refresh" size={14} /><span>Try again</span></button>}
          {offer?.first.map(row)}
          {offer?.said && offer.first.length > 0 && <p>{offer.said}</p>}
          {offer?.later.map(row)}
        </div>
        <MenuSep />
        <div class="plan-times">
          <button type="button" class="mi" onClick={() => onForm(first)}><Icon name="cal" size={14} /><span>Pick a time in Schedule</span></button>
        </div>
        <p>It goes on your Schedule. Only you see it.</p>
        {also && <>
          <MenuSep />
          <div class="plan-times">
            <button type="button" class="mi" onClick={() => also.run(first)}><Icon name={also.icon} size={14} /><span>{also.label}</span></button>
          </div>
        </>}
      </div>
    </Popover>
  );
}
