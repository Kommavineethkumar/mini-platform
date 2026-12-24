// "Move the rest of the day" (Labs) as it is drawn: one line above the grid while Focus goes on into the next block, and the panel
// beside Week and Day (a sheet in a narrow pane) that shows where everything would go. What it all means is in useRestOfDay.ts.
import { Button, Checkbox, Disclosure, Icon, IconButton, Segmented, Sheet } from "@mini/kit";
import { useEffect, useId, useRef } from "preact/hooks";
import { shortLength } from "./lengths";
import { MINUTE, clock, daysBetween, rangeLabel, type Span } from "./model";
import { LATER, moves, type Overrun } from "./restOfDay";
import { listWords } from "./river";
import { whenSaid } from "./taskBlocks";
import type { RestOfDay, Row } from "./useRestOfDay";

const SHEET_WIDTH = 420;
const CHOICES = [...LATER.map((m) => ({ value: String(m), label: shortLength(m * MINUTE) })), { value: "now", label: "From now" }];
const quoted = (s: string) => `“${s}”`;
const blocksWord = (n: number) => `${n} ${n === 1 ? "block" : "blocks"}`;

interface Common { rest: RestOfDay; now: number; hour12: boolean }

/** "Tomorrow 9 – 10 AM", or with the day further on. */
const nextWhen = (s: Span, now: number, hour12: boolean): string => (daysBetween(now, s.start) === 1 ? `Tomorrow ${rangeLabel(s.start, s.end, hour12)}` : whenSaid(s, now, hour12));

/** When a row is after all of this, and what is behind it, in words. */
function When({ row, now, hour12 }: { row: Row; now: number; hour12: boolean }) {
  const { block: b, end, placed } = row, range = rangeLabel(b.start, b.end, hour12);
  if (!row.taken) return <span>{row.group === "earlier" ? `Was ${range}` : `Stays at ${range}`}</span>;
  if (placed?.goesOn && (placed.until !== undefined || moves(b, end))) {
    return <>
      <span><span class="rest-to">Goes on until {clock(end.end, hour12)}</span>{moves(b, end) && <> <span class="rest-was">was {clock(b.end, hour12)}</span></>}</span>
      {placed.until !== undefined && <span>{quoted(placed.until)} starts then</span>}
    </>;
  }
  return <>
    {moves(b, end) ? <span><span class="rest-to">{row.short ? nextWhen(end, now, hour12) : rangeLabel(end.start, end.end, hour12)}</span> <span class="rest-was">was {clock(b.start, hour12)}</span></span> : <span>Stays at {range}</span>}
    {row.short && <span>No room left today</span>}
  </>;
}

function Rows({ rows, rest, now, hour12 }: Common & { rows: Row[] }) {
  return (
    <ul class="fit-list">{rows.map((row) => (
      <li key={row.block.id} class="fit-task" data-rest={row.block.id}>
        <Checkbox checked={row.taken} disabled={rest.writing} onChange={(v) => rest.tick(row.block.id, v)}
          label={<span class="fit-title" title={row.block.title}>{row.block.title}</span>} sub={<span class="fit-sub"><When row={row} now={now} hour12={hour12} /></span>} />
      </li>
    ))}</ul>
  );
}

/** What the chosen step does, in one sentence. */
function stepSaid({ on, rows, later }: RestOfDay): string {
  const first = on ?? rows.find((r) => r.taken)?.block;
  if (!first) return "";
  const does = later === "now" ? "starts now, at its full length" : `${on ? "goes on" : "starts"} ${shortLength(later * MINUTE)} ${on ? "longer" : "later"}`;
  return `${quoted(first.title)} ${does}. The rest moves only as far as it has to.`;
}

function Body({ rest, ...at }: Common) {
  const planned = rest.rows.filter((r) => r.group === "rest"), others = rest.rows.filter((r) => r.group !== "rest");
  const heading = useId(), step = stepSaid(rest);
  return (
    <>
      {rest.rows.length > 0 && <div class="rest-step">
        <Segmented kind="choice" label="How much later" value={String(rest.later)} items={CHOICES} onChange={(v) => rest.setLater(LATER.find((m) => String(m) === v) ?? "now")} />
        {step && <p class="fit-by">{step}</p>}
      </div>}
      {planned.length === 0 ? <p class="fit-by" role="status">None of the time you set aside for tasks or focus is left today.</p>
        : <section aria-labelledby={heading}><h3 id={heading}>Time you set aside</h3><Rows rows={planned} rest={rest} {...at} /></section>}
      {others.length > 0 && <Disclosure title={`Other blocks today (${others.length})`} sub="These stay unless you tick them" defaultOpen={planned.length === 0}><Rows rows={others} rest={rest} {...at} /></Disclosure>}
    </>
  );
}

/** What has no room today, with one choice for all of it, stands by the button: it is part of what the button does. */
function Foot({ rest, onClose }: { rest: RestOfDay; onClose: () => void }) {
  const { moving, writing } = rest, short = rest.rows.filter((r) => r.short).map((r) => quoted(r.block.title));
  return (
    <div class="fit-foot">
      {short.length > 0 && <div class="rest-short">
        <p>{listWords(short.length > 3 ? [...short.slice(0, 2), `${short.length - 2} more`] : short)} {short.length === 1 ? "does" : "do"} not fit today.</p>
        {rest.hasNext && <Segmented kind="choice" label="What does not fit today" value={rest.rest} onChange={rest.setRest} items={[{ value: "next", label: "Next open time" }, { value: "stay", label: "Leave as it is" }]} />}
      </div>}
      {/* Another step redraws the list above: what came of it is said once, and on the button for everyone else. */}
      <p class="sr-only" role="status">{moving > 0 && !writing ? `${blocksWord(moving)} would move.` : ""}</p>
      <p class="fit-said" role="status">{rest.note ?? (moving === 0 && rest.rows.some((r) => r.taken) ? "Nothing has to move." : "")}</p>
      <div class="fit-do">
        {moving > 0 && <Button kind="primary" disabled={writing} onClick={rest.move}>{writing ? "Moving…" : `Move ${blocksWord(moving)}`}</Button>}
        <Button kind="ghost" disabled={writing} onClick={onClose}>{moving > 0 ? "Cancel" : "Close"}</Button>
      </div>
    </div>
  );
}

export interface RestPanelProps extends Common {
  narrow: boolean;
  othersSeeBusy: boolean;
  onClose: () => void;
}

/** Beside the grid in a wide pane, where the new times are drawn; a sheet over it in a narrow one. */
export function RestPanel({ narrow, othersSeeBusy, onClose, ...common }: RestPanelProps) {
  const panel = useRef<HTMLElement>(null), heading = useId(), title = "Move the rest of today";
  const sub = `Nothing moves until you press Move, and meetings stay. ${othersSeeBusy ? "Others here see only that you are busy then." : "Nobody is told."}`;
  // The sheet takes focus by itself.
  useEffect(() => { if (!narrow) (panel.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]') ?? panel.current)?.focus({ preventScroll: true }); }, [narrow]);
  if (narrow) return <Sheet title={title} sub={sub} width={SHEET_WIDTH} scrim onClose={onClose} footer={<Foot rest={common.rest} onClose={onClose} />}><div class="fit-body"><Body {...common} /></div></Sheet>;
  return (
    <aside ref={panel} class="fit-panel rest-panel" tabIndex={-1} aria-labelledby={heading} onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); onClose(); } }}>
      <header class="fit-head"><div><h2 id={heading}>{title}</h2><p>{sub}</p></div><IconButton icon="x" label="Close" onClick={onClose} /></header>
      <div class="fit-body fit-scroll"><Body {...common} /></div>
      <Foot rest={common.rest} onClose={onClose} />
    </aside>
  );
}

/** A pressed dashed block leads to its own row. */
export const toRow = (id: string): void => document.querySelector<HTMLElement>(`[data-rest="${CSS.escape(id)}"] input`)?.focus();

/** "“Write the spec” goes on until 11:10 AM, and “Budget sheet” is planned for 11 AM." About the day, not about the person. */
export function RestLine({ rest, line, hour12 }: { rest: RestOfDay; line: Overrun; hour12: boolean }) {
  return (
    <section class="hold-line rest-line" aria-label="Today’s plan">
      <Icon name="clock" size={13} />
      <span class="hold-said" role="status">{line.block ? quoted(line.block.title) : "Focus"} goes on until {clock(line.until, hour12)}, and {quoted(line.next.title)} is planned for {clock(line.next.start, hour12)}.</span>
      <span class="landed-acts">
        <Button size="sm" haspopup="dialog" onClick={rest.start}>Move the rest…</Button>
        <Button size="sm" kind="ghost" onClick={rest.hide}>Leave it</Button>
      </span>
    </section>
  );
}
