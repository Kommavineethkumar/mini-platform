// "Move the rest of the day" (Labs) as it is drawn: one line above the grid while today's plan no longer holds, and the panel beside
// Week and Day (a sheet in a narrow pane) that shows where everything would go. What it all means is in useRestOfDay.ts.
import { Button, Checkbox, Icon, IconButton, Segmented, Sheet } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useId, useRef } from "preact/hooks";
import { shortLength, workDay } from "./lengths";
import { MINUTE, addDays, clock, daysBetween, rangeLabel, startOfDay, type Span } from "./model";
import { moves, type Later } from "./restOfDay";
import { listWords } from "./river";
import { whenSaid } from "./taskBlocks";
import type { RestLine, RestOfDay, Row } from "./useRestOfDay";

const SHEET_WIDTH = 420;
const CHOICES: { value: string; label: string }[] = [{ value: "15", label: "15 min" }, { value: "30", label: "30 min" }, { value: "45", label: "45 min" }, { value: "60", label: "1 hr" }, { value: "now", label: "From now" }];
const laterOf = (v: string): Later => (v === "15" ? 15 : v === "45" ? 45 : v === "60" ? 60 : v === "now" ? "now" : 30);
const quoted = (s: string) => `“${s}”`;
const blocksWord = (n: number) => `${n} ${n === 1 ? "block" : "blocks"}`;

interface Common { rest: RestOfDay; now: number; hour12: boolean }

/** "Tomorrow 9 – 10 AM", or with the day further on. */
const nextWhen = (s: Span, now: number, hour12: boolean): string => (daysBetween(now, s.start) === 1 ? `Tomorrow ${rangeLabel(s.start, s.end, hour12)}` : whenSaid(s, now, hour12));

/** When a row is after all of this, and what is behind it, in words. */
function When({ row, now, hour12 }: { row: Row; now: number; hour12: boolean }) {
  const { block: b, end, placed } = row, range = rangeLabel(b.start, b.end, hour12);
  if (!row.taken) return <span>{row.group === "earlier" ? `Was ${range}` : row.freed ? <><s>{range}</s> open again</> : `Stays at ${range}`}</span>;
  if (row.short && !moves(b, end)) return <><span>No room left today. Stays at {range}</span>{row.over && <span class="rest-warn"><Icon name="warn" size={12} />Overlaps {quoted(row.over)}</span>}</>;
  if (!moves(b, end) && !placed?.stops) return <span>Stays at {range}</span>;
  const stops = placed?.stops;
  if (placed?.goesOn) {
    return <>
      <span><span class="rest-to">Goes on until {clock(end.end, hour12)}</span>{moves(b, end) && <> <span class="rest-was">was {clock(b.end, hour12)}</span></>}</span>
      {stops && <span>{quoted(stops.for)} starts then. {shortLength(stops.open * MINUTE)} after it stay open, to finish.</span>}
    </>;
  }
  return <>
    <span><span class="rest-to">{row.short ? nextWhen(end, now, hour12) : rangeLabel(end.start, end.end, hour12)}</span> <span class="rest-was">was {clock(b.start, hour12)}</span></span>
    {row.short && <span>No room left today</span>}
    {placed?.before && <span>Before {quoted(placed.before)}, so that more fits today</span>}
  </>;
}

function RestRow({ rest, row, now, hour12 }: Common & { row: Row }) {
  const { block: b } = row, title = <span class="fit-title" title={b.title}>{b.title}</span>;
  const sub = <span class="fit-sub">{row.group === "done" && !row.freed && <span>The task is done. Tick to free this time</span>}<When row={row} now={now} hour12={hour12} /></span>;
  return (
    <li class={`fit-task${row.taken && moves(b, row.end) ? " goes" : ""}`} data-rest={b.id}>
      {rest.finding ? <div class="rest-one">{title}{sub}</div>
        : <Checkbox checked={row.group === "done" ? row.freed : row.taken} disabled={rest.writing} label={title} sub={sub} onChange={(v) => (row.group === "done" ? rest.free(b.id, v) : rest.tick(b.id, v))} />}
    </li>
  );
}

function Rows({ rows, title, about, ...common }: Common & { rows: Row[]; /** Left out, the panel's own heading says it. */ title?: string; about?: string }) {
  const heading = useId();
  if (rows.length === 0) return null;
  return (
    <section {...(title ? { "aria-labelledby": heading } : {})}>
      {title && <h3 id={heading}>{title}</h3>}
      {about && <p class="fit-by rest-about">{about}</p>}
      <ul class="fit-list">{rows.map((r) => <RestRow key={r.block.id} row={r} {...common} />)}</ul>
    </section>
  );
}

/**
 * What the grid shows, for a pane where the panel lies over it: the rest of the day as two lanes, as it was planned and as it would
 * be, with what stays going through both. The list below says the same, so it is only for the eye.
 */
function Lanes({ rows, stays, now, hour12 }: { rows: Row[]; stays: Span[]; now: number; hour12: boolean }) {
  const day = startOfDay(now), shown = rows.filter((r) => r.taken && r.group !== "earlier");
  const all = [...shown.flatMap((r) => [r.block as Span, r.end]), ...stays].filter((s) => s.end > now && s.start < addDays(day, 1));
  const from = new Date(Math.min(now, ...shown.map((r) => r.block.start))).setMinutes(0, 0, 0), to = Math.min(addDays(day, 1), Math.max(workDay(day).to, ...all.map((s) => s.end)));
  if (shown.length === 0 || to <= from) return null;
  const at = (s: Span) => ({ left: `${(Math.max(0, s.start - from) / (to - from)) * 100}%`, width: `${(Math.max(0, Math.min(to, s.end) - Math.max(from, s.start)) / (to - from)) * 100}%` });
  const here = (s: Span) => s.end > from && s.start < to;
  return (
    <div class="rest-lanes" aria-hidden="true">
      <div class="rest-track">
        {stays.filter(here).map((s) => <span key={`s${s.start}-${s.end}`} class="stay" style={at(s)} />)}
        {shown.filter((r) => here(r.block)).map((r) => <span key={`a${r.block.id}`} class="before" style={at(r.block)} />)}
        {shown.filter((r) => here(r.end)).map((r) => <span key={`b${r.block.id}`} class={`after${moves(r.block, r.end) ? " goes" : ""}`} style={at(r.end)} />)}
        <span class="at" style={{ left: `${((now - from) / (to - from)) * 100}%` }} />
      </div>
      <div class="rest-ends"><span>{clock(from, hour12)}</span><span>{clock(to, hour12)}</span></div>
    </div>
  );
}

/** What the chosen step does, in one sentence. */
function stepSaid(rest: RestOfDay): string {
  const first = rest.on ?? rest.rows.find((r) => r.taken)?.block;
  if (!first) return "";
  if (rest.later === "now") return `${quoted(first.title)} starts now, at its full length. The rest moves only as far as it has to.`;
  const by = shortLength(rest.later * MINUTE);
  return `${quoted(first.title)} ${rest.on ? `goes on ${by} longer` : `starts ${by} later`}. The rest moves only as far as it has to.`;
}

/** The days the ones without room would go to, as one choice. */
function nextLabel(spans: Span[], now: number): string {
  const days = new Set(spans.map((s) => startOfDay(s.start))), [one] = days;
  if (days.size !== 1 || one === undefined) return "Next open times";
  return daysBetween(now, one) === 1 ? "Tomorrow" : new Date(one).toLocaleDateString(undefined, { weekday: "long", ...(daysBetween(now, one) > 6 ? { month: "short", day: "numeric" } : {}) });
}

function Body({ rest, now, hour12, lanes }: Common & { lanes: ComponentChildren }) {
  const of = (g: Row["group"]) => rest.rows.filter((r) => r.group === g);
  const common = { rest, now, hour12 };
  const planned = of("rest"), step = rest.finding ? "" : stepSaid(rest);
  return (
    <>
      {!rest.finding && rest.rows.length > 0 && <div class="rest-step">
        <Segmented kind="choice" label="How much later" value={String(rest.later)} items={CHOICES} onChange={(v) => rest.setLater(laterOf(v))} />
        {step && <p class="fit-by">{step}</p>}
      </div>}
      {lanes}
      {rest.finding ? <Rows rows={rest.rows} {...common} />
        : <>
            {planned.length > 0 ? <Rows rows={planned} title="Time you set aside" {...common} />
              : <p class="fit-by" role="status">None of the time you set aside for tasks or focus is left today.{rest.rows.length > 0 ? " You can still tick something below." : ""}</p>}
            <Rows rows={of("done")} title="Done already" {...common} />
            <Rows rows={of("earlier")} title="Earlier today, still open" {...common} />
            <Rows rows={of("own")} title="Your other events" about="These stay, unless you tick them. Something like an appointment cannot always move." {...common} />
          </>}
    </>
  );
}

/** Beside the button, since it is part of what the button does: what has no room today, and one choice for all of it. */
function Foot({ rest, now, onClose }: { rest: RestOfDay; now: number; onClose: () => void }) {
  const short = rest.rows.filter((r) => r.short), spans = short.flatMap((r) => rest.next.get(r.block.id) ?? []);
  const { moving, freeing } = rest, all = moving + freeing;
  const said = rest.note ?? (all === 0 && rest.rows.some((r) => r.taken) ? (rest.finding ? "No other open time was found." : "Nothing has to move.") : "");
  return (
    <div class="fit-foot">
      {short.length > 0 && spans.length > 0 && <div class="rest-short">
        <p>{listWords(short.slice(0, 2).map((r) => quoted(r.block.title)))}{short.length > 2 ? ` and ${short.length - 2} more` : ""} {short.length === 1 ? "does" : "do"} not fit today.</p>
        <Segmented kind="choice" label="What does not fit today" value={rest.rest} onChange={rest.setRest} items={[{ value: "next", label: nextLabel(spans, now) }, { value: "stay", label: "Leave as it is" }]} />
      </div>}
      {/* Another step redraws the list above: what came of it is said once, and on the button for everyone else. */}
      <p class="sr-only" role="status">{all > 0 && !rest.writing ? `${blocksWord(moving)} would move${short.length > 0 ? `, ${short.length} with no room today` : ""}.` : ""}</p>
      <p class="fit-said" role="status">{said}</p>
      <div class="fit-do">
        {all > 0 && <Button kind="primary" disabled={rest.writing} onClick={rest.move}>{rest.writing ? "Moving…" : moving === 0 ? `Free ${blocksWord(freeing)}` : `Move ${blocksWord(moving)}${freeing > 0 ? ` and free ${freeing}` : ""}`}</Button>}
        <Button kind="ghost" disabled={rest.writing} onClick={onClose}>{all > 0 ? "Cancel" : "Close"}</Button>
      </div>
    </div>
  );
}

const sub = (othersSeeBusy: boolean) => `Nothing moves until you press Move, and meetings stay. ${othersSeeBusy ? "Others here see only that you are busy then." : "Nobody is told."}`;

export interface RestPanelProps extends Common {
  narrow: boolean;
  othersSeeBusy: boolean;
  onClose: () => void;
}

/** Beside the grid in a wide pane, where the new times are drawn; a sheet over it in a narrow one. */
export function RestPanel({ rest, now, hour12, narrow, othersSeeBusy, onClose }: RestPanelProps) {
  const panel = useRef<HTMLElement>(null), heading = useId(), title = rest.finding ? "Find another time" : "Move the rest of today";
  // A pressed dashed block leads to its own row; the sheet takes focus by itself.
  useEffect(() => {
    const box = rest.revealed && document.querySelector<HTMLElement>(`[data-rest="${CSS.escape(rest.revealed.id)}"] input`);
    if (box) box.focus(); else if (!narrow) (panel.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]') ?? panel.current)?.focus({ preventScroll: true });
  }, [narrow, rest.revealed]);
  if (narrow) {
    const lanes = <Lanes rows={rest.rows} stays={rest.stays} now={now} hour12={hour12} />;
    return <Sheet title={title} sub={sub(othersSeeBusy)} width={SHEET_WIDTH} scrim onClose={onClose} footer={<Foot rest={rest} now={now} onClose={onClose} />}><div class="fit-body rest-body"><Body rest={rest} now={now} hour12={hour12} lanes={lanes} /></div></Sheet>;
  }
  return (
    <aside ref={panel} class="fit-panel rest-panel" tabIndex={-1} aria-labelledby={heading} onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); onClose(); } }}>
      <header class="fit-head"><div><h2 id={heading}>{title}</h2><p>{sub(othersSeeBusy)}</p></div><IconButton icon="x" label="Close" onClick={onClose} /></header>
      <div class="fit-body fit-scroll rest-body"><Body rest={rest} now={now} hour12={hour12} lanes={null} /></div>
      <Foot rest={rest} now={now} onClose={onClose} />
    </aside>
  );
}

/** What changed, in a sentence that is about the day and not about the person, and what a press would show. */
export function restLineSays(line: RestLine, hour12: boolean): { said: string; press: string } {
  if (line.kind === "late") {
    const { block, next, until, later } = line.over;
    return { said: `${block ? quoted(block.title) : "Focus"} goes on until ${clock(until, hour12)}, and ${quoted(next.title)} is planned for ${clock(next.start, hour12)}.`, press: `Move the rest by ${shortLength(later * MINUTE)}` };
  }
  const [one] = line.all;
  return line.all.length === 1 && one ? { said: `${quoted(one.block.title)} now overlaps ${quoted(one.with.title)}.`, press: "Find it another time" }
    : { said: `${blocksWord(line.all.length)} now overlap ${one && line.all.every((o) => o.with.id === one.with.id) ? quoted(one.with.title) : "other events today"}.`, press: "Find other times" };
}

export function RestLineView({ rest, line, hour12 }: { rest: RestOfDay; line: RestLine; hour12: boolean }) {
  const { said, press } = restLineSays(line, hour12);
  return (
    <section class="hold-line rest-line" aria-label="Today’s plan">
      <Icon name="clock" size={13} />
      <span class="hold-said" role="status">{said}</span>
      <Button size="sm" haspopup="dialog" onClick={rest.follow}>{press}</Button>
      <IconButton icon="x" size={14} label="Hide this for today" onClick={rest.dismiss} />
    </section>
  );
}
