// Together, on a person's page: the coming meeting on top, open tasks when there are any, then one quiet line that carries past
// meetings, notes and tasks in the order they happened. Each row says why it is here and opens in its own app. Read while the
// page is on screen (together-client.ts), and nothing of it is kept.
import { mini } from "@mini/sdk";
import { Disclosure, Icon, LinkButton, Skeleton } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { canBeFound, hiddenWords, missingWords, namedAt, nothingWords, partsOf, whenWords, type Gathered, type MetRow } from "../core/together";
import { forgetTogether, loadTogether } from "../together-client";
import type { Contact } from "../types";
import { moveRows, useRowStops } from "@mini/kit/src/rowStops";
import { useWhileShown } from "./useWhileShown";
import "./together.css";

const FIRST = 5, STEP = 10, OPEN_FIRST = 3;
const ICON = { meeting: "cal", note: "note", task: "kanban" } as const;
const KIND = { meeting: "Meeting", note: "Note", task: "Task" } as const;
const APP = { meeting: "Schedule", note: "Notes", task: "Board" } as const;

function openRow(r: MetRow): void {
  // Schedule goes to a day only for an ask made just now.
  const params = { ...r.open.params, ...(r.kind === "meeting" ? { at: Date.now() } : {}) };
  try { mini.ui.openView({ ...r.open, params }); } catch { try { mini.ui.toastError(`${APP[r.kind]} could not be opened.`); } catch { /* not in Mini */ } }
}

/** The line as written, in its own direction (`bdi`) but on the side the page reads from, with the name in it a little stronger. */
function Named({ line, contact }: { line: string; contact: Contact }) {
  const at = namedAt(line, contact);
  return <span class="tog-quote"><bdi>{at ? <>{line.slice(0, at.from)}<b>{line.slice(at.from, at.to)}</b>{line.slice(at.to)}</> : line}</bdi></span>;
}

function Row({ row, contact, now }: { row: MetRow; contact: Contact; now: number }) {
  const when = whenWords(row, now);
  // The line shows the name itself, a little stronger: only a row without one says in words why it is here.
  const shown = !!row.line && /^(?:Names|Has) /.test(row.why) && !!namedAt(row.line, contact);
  const why = shown ? (row.done ? "Done" : "") : row.done ? `${row.why}, done` : row.why;
  return <button type="button" class="tog-row" data-col="open" onClick={() => openRow(row)}>
    <span class="tog-icon"><Icon name={row.done ? "check" : ICON[row.kind]} size={14} /></span>
    <span class="tog-body">
      <span class="tog-top">
        <span class="sr-only">{row.done ? "Done task" : KIND[row.kind]}: </span>
        <span class="tog-title"><bdi>{row.title}</bdi></span>
        {when && <span class="tog-when num"><span class="sr-only">, </span>{when}</span>}
      </span>
      {row.line && <><span class="sr-only">. </span><Named line={row.line} contact={contact} /></>}
      {why && <span class="tog-why"><span class="sr-only">. </span>{why}</span>}
    </span>
  </button>;
}

/** Rows, the first few of them, and a button for more. What a press shows takes the focus, since the button may go. */
function Rows({ rows, first, more, line, label, contact, now }: { rows: MetRow[]; first: number; more: (left: number) => string; line?: boolean; label: string; contact: Contact; now: number }) {
  const [shown, setShown] = useState(first), list = useRef<HTMLUListElement>(null), focus = useRef<number>();
  useLayoutEffect(() => {
    if (focus.current === undefined) return;
    list.current?.querySelectorAll<HTMLButtonElement>(".tog-row")[focus.current]?.focus();
    focus.current = undefined;
  }, [shown]);
  const seen = rows.slice(0, shown), left = rows.length - seen.length;
  if (!rows.length) return null;
  return <>
    {seen.length > 0 && <ul ref={list} class={line ? "tog-list tog-line" : "tog-list"} aria-label={label} onKeyDown={moveRows}>
      {seen.map((r) => <li key={`${r.kind} ${r.id}`}><Row row={r} contact={contact} now={now} /></li>)}
    </ul>}
    {left > 0 && <LinkButton tone="muted" class="tog-more" onClick={() => { focus.current = seen.length; setShown(seen.length + STEP); }}>{more(left)}</LinkButton>}
  </>;
}

function Loading() {
  return <div class="tog-wait">
    <span class="sr-only" role="status">Looking in Schedule, Notes and Board</span>
    {[62, 48, 70].map((w) => <div class="tog-wait-row" key={w}><Skeleton width={16} height={16} /><div><Skeleton width={`${w}%`} /><Skeleton width={`${w / 2}%`} /></div></div>)}
  </div>;
}

/** What was found, for this person as they are written now: an edit of anything that is not asked about asks nothing. */
function useTogether(contact: Contact): { found: { data: Gathered; now: number } | undefined; again: () => void } {
  const { found, read } = useWhileShown(JSON.stringify([contact.name, contact.nickname, contact.emails.map((e) => e.value)]),
    async (o) => ({ data: await loadTogether(contact, o), now: Date.now() }));
  return { found, again: () => { forgetTogether(); read(true); } };
}

function Found({ contact, found: { data, now }, again }: { contact: Contact; found: { data: Gathered; now: number }; again: () => void }) {
  const [asked, setAsked] = useState(false);
  const { next, later, open, earlier } = partsOf(data.rows, now), empty = data.rows.length === 0;
  // An app that is not here is not something to do: only one that is here and gave no answer is said without being asked.
  const failed = missingWords(data.missing.filter((m) => m.why !== "absent")), absent = missingWords(data.missing.filter((m) => m.why === "absent")), hidden = hiddenWords(data.hidden);
  const gone = failed && <p class="tog-note">{failed} <LinkButton size="inline" tone="inherit" onClick={again}>Try again</LinkButton></p>;
  const nothing = nothingWords(contact.name, data.missing);
  return <>
    {empty && nothing && <p class="tog-none">{nothing}</p>}
    {empty && (gone || (hidden && <p class="tog-note">{hidden}</p>))}
    {next && <div class="tog-next">
      <h3 class="tog-head">Next</h3>
      <ul class="tog-list" aria-label="Next meeting"><li><Row row={next} contact={contact} now={now} /></li></ul>
      <Rows rows={later} first={0} more={(n) => `Show ${n} more coming up`} label="More coming up" contact={contact} now={now} />
    </div>}
    {open.length > 0 && <div>
      <h3 class="tog-head">Open between you</h3>
      <Rows rows={open} first={OPEN_FIRST} more={(n) => `Show ${n} more`} label="Open tasks" contact={contact} now={now} />
    </div>}
    {earlier.length > 0 && <div>
      {(next || open.length > 0) && <h3 class="tog-head">Before</h3>}
      <Rows rows={earlier} first={FIRST} more={() => "Show earlier"} line label="Past meetings, notes and tasks" contact={contact} now={now} />
    </div>}
    <Disclosure class="tog-from" title="Where this comes from" open={asked} onToggle={setAsked}>
      {asked && <>
        <p class="tog-note">Meetings from 90 days back to 60 days ahead, with the ones only you can see, and notes and tasks that name {contact.name}, read from Schedule, Notes and Board in this workspace while this page is open; nothing of it is stored.</p>
        {!empty && gone}
        {absent && <p class="tog-note">{absent}</p>}
        {(!empty || failed) && hidden && <p class="tog-note">{hidden}</p>}
        {data.more > 0 && <p class="tog-note">{data.more} more {data.more === 1 ? "is" : "are"} not shown here.</p>}
        {data.partial && <p class="tog-note">There was more than could be read at once, so something may be missing here.</p>}
      </>}
    </Disclosure>
  </>;
}

/** With none of the three apps here there is nothing this could ever show, so it is not on the page. */
const noneHere = (g: Gathered): boolean => g.rows.length === 0 && g.missing.length === 3 && g.missing.every((m) => m.why === "absent");

function Read({ contact }: { contact: Contact }) {
  const { found, again } = useTogether(contact);
  if (found && noneHere(found.data)) return null;
  return <Section>{found ? <Found contact={contact} found={found} again={again} /> : <Loading />}</Section>;
}

function Section({ children }: { children: ComponentChildren }) {
  const whole = useRef<HTMLElement>(null);
  useRowStops(whole);
  return <section ref={whole} class="tog" aria-labelledby="tog-heading">
    <h2 class="tog-heading" id="tog-heading">Together</h2>
    {children}
  </section>;
}

export function TogetherSection({ contact }: { contact: Contact }) {
  return canBeFound(contact) ? <Read key={contact.id} contact={contact} />
    : <Section><p class="tog-none">Add a last name or an email to see your meetings, notes and tasks with them here.</p></Section>;
}
