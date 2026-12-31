// One day that has been, with every habit there was: what was done, and a tick to put any of it right. Left and Right go to the day beside it.
import { mini } from "@mini/sdk";
import { Button, Dialog, ErrorNote, Icon, IconButton, KindTile, Skeleton } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { dateText, longDate, parseDate } from "./days";
import { YEARS_BACK } from "./edits";
import { habitPicture } from "./habitPicture";
import { explain } from "./useHabits";
import type { Actions, DayRow } from "./worker";

const actions = mini.typed<Actions>();
type Day = Actions["habits.day.v1"]["output"];

export function DayDialog({ date, version, today, onMark, onGo, onDayOff, onClose }: { date: string; version: number; today: number; onMark: (id: string, date: string, to: "done" | "notdone" | "skipped") => Promise<void>; onGo: (date: string) => void; onDayOff: (date: string) => void; onClose: () => void }) {
  const [day, setDay] = useState<Day | null>(null), [error, setError] = useState(""), [went, setWent] = useState(false), at = parseDate(date) ?? today;
  useEffect(() => {
    let gone = false;
    actions.call("habits.day.v1", { date }).then((d) => { if (!gone) { setDay(d); setError(""); } }, (e) => { if (!gone) setError(explain(e)); });
    return () => { gone = true; };
  }, [date, version]);
  const here = day?.date === date ? day : null, off = here?.daysOff[0];
  const how = !here ? "" : off ? `Day off${off.name ? `: ${off.name}` : ""}` : here.text.slice(here.text.indexOf(": ") + 2, -1).replace(/^./, (c) => c.toUpperCase());
  /** To the day beside it. The keyboard stays on the button, so the day that came is said. */
  const go = (by: number) => { setWent(true); onGo(dateText(at + by)); };
  async function mark(h: DayRow, to: "done" | "notdone" | "skipped") { setError(""); try { await onMark(h.id, date, to); } catch (e) { setError(explain(e)); } }
  return (
    <Dialog title={longDate(at, today)} width={440} onClose={onClose} sub={here ? <span class="num">{how}</span> : undefined}
      footer={<>
        <span class="day-go"><IconButton icon="left" label="The day before" disabled={at <= today - 366 * YEARS_BACK} onClick={() => go(-1)} /><IconButton icon="right" label="The day after" disabled={at >= today} onClick={() => go(1)} /></span>
        {here && !off && here.habits.length > 0 && <Button onClick={() => onDayOff(date)}>Make it a day off</Button>}
        <Button kind="primary" onClick={onClose}>Done</Button>
      </>}>
      <p class="sr-only" role="status">{went && here ? `${longDate(at, today)}: ${how}` : ""}</p>
      {!here && !error && <Skeleton height={120} radius={10} />}
      {here?.habits.length === 0 && <p class="muted day-none">You had no habits yet on this day.</p>}
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      {here && <ul class="day-rows" role="list">
        {here.habits.map((h) => {
          const done = h.state === "done", skipped = h.state === "skipped";
          return (
            <li key={h.id} class="day-row">
              <KindTile {...habitPicture(h.name)} />
              <span class="each-name"><span>{h.name}</span><span class="muted num">{h.text.replace(/^./, (c) => c.toUpperCase())}</span></span>
              {!done && h.state !== "dayoff" && h.state !== "paused" && <Button size="sm" kind="ghost" pressed={skipped} label={skipped ? `Do not skip ${h.name}` : `Skip ${h.name}`} onClick={() => void mark(h, skipped ? "notdone" : "skipped")}>{skipped ? "Skipped" : "Skip"}</Button>}
              <button type="button" class="tick day-tick" data-state={h.state} style={{ "--part": `${Math.min(100, (h.amount / h.of) * 100)}%` }} aria-pressed={done} aria-label={`${h.name}, done`} disabled={h.state === "unread"} onClick={() => void mark(h, done ? "notdone" : "done")}><span class="tick-mark"><Icon name="check" size={16} stroke={2} /></span></button>
            </li>
          );
        })}
      </ul>}
      <ErrorNote error={error} />
    </Dialog>
  );
}
