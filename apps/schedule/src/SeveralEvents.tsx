// Several events from what another app sent (sentMany.ts): the lines that name a day, each ticked, with its name, day and time to
// change. Nothing is made until Add, and one Undo takes all of it back.
import { Button, Checkbox, DateInput, Dialog, Icon, Segmented } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Draft, Visibility } from "./form";
import type { Person } from "./model";
import { OriginLine } from "./OriginLine";
import type { AppHere, Origin } from "./origin";
import type { CopyAnswer, CopyAsk } from "./RepeatWeekDialog";
import { pageSaid, rowRepeats } from "./fromPage";
import { manySaid, rowEvent, rowProblem, type Many, type ManyRow } from "./sentMany";
import { LIMITS, dayFromKey, daysBetween } from "./model";
import { partSaid } from "./repeatWeek";

export interface SeveralEventsProps {
  many: Many;
  /** The person pasted it, so nothing was sent. */
  pasted?: boolean | undefined;
  /** The dates of a web page, of which the person ticks the ones they want. */
  page?: boolean | undefined;
  /** What it came with: its name and the way back to it. */
  title: string; from: Draft["from"];
  me: Person; apps: AppHere[] | null;
  visibility: Visibility; chooseVisibility: boolean; /** The person may only look at the shared schedule: these are theirs alone. */ onlyOwn?: boolean | undefined; audienceOf: (v: Visibility) => string;
  onOpenOrigin: (o: Origin) => void;
  onAdd: (asks: CopyAsk[]) => Promise<CopyAnswer>;
  /** The New event form instead, with all of it in its notes. Left out where the list is not one thing. */
  onOne?: (() => void) | undefined;
  onClose: () => void;
  /** The list as it stands when it is closed by a press beside it, Escape or the ✕, which are easy to do by mistake. */
  onKeep?: ((rows: ManyRow[]) => void) | undefined;
}
const VISIBILITY = [{ value: "everyone" as const, label: "Everyone here" }, { value: "me" as const, label: "Only me" }];
const daysOn = (r: ManyRow): number => daysBetween(dayFromKey(r.date) ?? 0, dayFromKey(r.last) ?? 0) + 1;
/** When a row is, in words: "Fri, Jan 15, 2027, 11:59 PM". For a row that is read; one that is ticked has the fields. */
const whenIs = (r: ManyRow, now: number): string => {
  const day = (key: string) => { const d = new Date(dayFromKey(key) ?? 0); return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric", ...(d.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) }); };
  if (r.last) return `${day(r.date)} to ${day(r.last)}, ${daysOn(r)} days`;
  return `${day(r.date)}, ${r.start ? new Date(2000, 0, 1, Number(r.start.slice(0, 2)), Number(r.start.slice(3))).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "whole day"}`;
};
const eventsWord = (n: number): string => `${n} ${n === 1 ? "event" : "events"}`;

export function SeveralEvents(p: SeveralEventsProps) {
  const [rows, setRows] = useState<ManyRow[]>(p.many.rows);
  const [visibility, setVisibility] = useState(p.visibility);
  const [adding, setAdding] = useState(false), [tried, setTried] = useState(false), [said, setSaid] = useState("");
  // A press on Add with something missing goes to the first field to put right, which says what is wrong with it.
  const list = useRef<HTMLUListElement>(null), [wrong, setWrong] = useState(0);
  useLayoutEffect(() => { if (wrong) list.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(); }, [wrong]);
  // The dates of a page come back as they were left (`onKeep`). What was put right in any other list would be gone.
  const [first] = useState(rows);
  const changed = !p.page && !adding && rows.some((r) => { const was = first.find((f) => f.key === r.key); return !r.there && !!was && (r.title !== was.title || r.date !== was.date || r.last !== was.last || r.start !== was.start || r.include !== was.include); });
  const busy = useRef(false), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // The same id at every try, so one that was added though its answer was lost is not added again.
  const ids = useRef(new Map<number, string>());
  // What is on the schedule already is left out of "All".
  const offered = rows.filter((r) => !r.there), chosen = rows.filter((r) => r.include), problems = chosen.filter((r) => rowProblem(r));
  const audience = p.audienceOf(visibility), now = Date.now();
  const edit = (key: number, change: Partial<ManyRow>) => { if (!busy.current) { setSaid(""); setRows((list) => list.map((r) => (r.key === key ? { ...r, ...change } : r))); } };
  const add = async () => {
    if (busy.current || chosen.length === 0) return;
    setTried(true);
    if (problems.length > 0) { setWrong((n) => n + 1); return; }
    busy.current = true; setAdding(true); setSaid("");
    const asks = chosen.flatMap((r) => {
      const value = rowEvent(r, { host: p.me, from: p.from }), id = `${ids.current.get(r.key) ?? crypto.randomUUID()}`;
      ids.current.set(r.key, id);
      return value ? [{ key: r.key, ask: { id, own: visibility === "me", value } }] : [];
    });
    const answer = await p.onAdd(asks.map((a) => a.ask)).catch((e): CopyAnswer => ({ added: [], queued: [], why: e instanceof Error ? e.message : String(e) }));
    busy.current = false;
    if (!alive.current) return;
    setAdding(false);
    const landed = new Set([...answer.added, ...answer.queued]);
    if (landed.size === asks.length && answer.queued.length === 0) { p.onClose(); return; }
    // What is there now is no longer ticked, so another press adds only the rest.
    setRows((list) => list.map((r) => (landed.has(ids.current.get(r.key) ?? "") ? { ...r, include: false, there: true } : r)));
    setSaid(partSaid({ added: answer.added.length, queued: answer.queued.length, of: asks.length, why: answer.why }));
  };
  return (
    <Dialog title={p.page ? (p.title ? `Dates on “${p.title}”` : "Dates on this page") : p.title ? `Events from “${p.title}”` : p.pasted ? `${rows.length === 1 ? "Event" : "Events"} from what you pasted` : "Events from this text"} class="several" typed={changed} width={600} first=".df .btn.primary"
      sub={<span class="audience"><Icon name={audience.startsWith("Only") ? "lock" : "users"} size={12} /> {audience}</span>}
      onClose={() => { if (!busy.current) { p.onKeep?.(rows); p.onClose(); } }}
      footer={<>
        {p.onOne && rows.length > 1 && <Button kind="ghost" onClick={p.onOne} disabled={adding}>Make one event</Button>}
        <span class="grow" />
        <Button onClick={p.onClose} disabled={adding}>Cancel</Button>
        <Button kind="primary" onClick={() => void add()} disabled={adding || chosen.length === 0}>{adding ? "Adding…" : chosen.length ? `Add ${eventsWord(chosen.length)}` : "Add"}</Button>
      </>}>
      <div class="event-form">
        {/* A page's dates are read with the page still open behind them, and its name is the title. */}
        {p.from && !p.page && <OriginLine origin={p.from} apps={p.apps} beside={p.title} onOpen={p.onOpenOrigin} />}
        <p class="when-said">{p.page ? pageSaid(p.many) : manySaid(p.many, p.pasted ? "what you pasted" : undefined)}</p>
        {p.chooseVisibility && <div class="kind-row"><span class="lbl">Who can see them</span>{p.onlyOwn && visibility === "me" ? <span class="kind-item"><Icon name="lock" size={12} />Only me</span>
          : <Segmented label="Who can see them" items={VISIBILITY} value={visibility} onChange={(v) => { if (!busy.current) setVisibility(v); }} />}</div>}
        {p.page && offered.length > 3 && <Checkbox checked={offered.every((r) => r.include)} disabled={adding} label={`All ${offered.length}`}
          onChange={(include) => { if (!busy.current) { setSaid(""); setRows((list) => list.map((r) => (r.there ? r : { ...r, include }))); } }} />}
        <ul ref={list} class="sv-rows" aria-label={p.page ? "Dates on this page" : p.pasted ? "Events in what you pasted" : "Events in what was sent"}>{rows.map((r) => {
          const problem = tried && r.include ? rowProblem(r) : null, hint = `sv-${r.key}`, bad = !problem ? "" : !r.title.trim() ? "title" : dayFromKey(r.date) === null ? "date" : r.last ? "last" : "time";
          // A row they don't want, or don't want yet, is a line to read. The fields to change it come with the tick.
          const about = <>{r.there ? "On your schedule already. " : ""}{r.check && <strong>{r.check} </strong>}</>;
          return <li key={r.key} class="sv-row" data-off={r.include ? undefined : ""}>
            <Checkbox checked={r.include} disabled={adding} onChange={(include) => edit(r.key, { include })}
              label={r.include ? <span class="sr-only">Add “{r.title}”</span> : <span class="sv-ti" dir="auto">{r.title}</span>} sub={!r.include && <>{about}{[whenIs(r, now), (p.page || r.repeat) && rowRepeats(r, now).replace(/\.$/, ""), r.said].filter(Boolean).join(". ")}</>} />
            {r.include && <div class="sv-main">
              <div class="sv-fields">
                <input class="inp sv-title" aria-label={`Title of event ${r.key}`} aria-describedby={hint} value={r.title} maxLength={LIMITS.title} readOnly={adding} aria-invalid={bad === "title" || undefined} onInput={(e) => edit(r.key, { title: e.currentTarget.value })} />
                <DateInput class="inp sv-date" boxClass="sv-date" aria-label={`Date of “${r.title}”`} aria-describedby={bad === "date" ? hint : undefined} aria-invalid={bad === "date" || undefined} value={r.date} readOnly={adding} onInput={(date) => edit(r.key, { date })} />
                {/* Several whole days: when they end. Emptied, it is one day, which can have a time. */}
                {r.last ? <><span class="sv-to" aria-hidden="true">to</span><DateInput class="inp sv-date" boxClass="sv-date" aria-label={`Last day of “${r.title}”`} aria-describedby={bad === "last" ? hint : undefined} aria-invalid={bad === "last" || undefined} value={r.last} min={r.date} readOnly={adding} onInput={(last) => edit(r.key, { last })} /></>
                  : <input class="inp sv-time" type="time" aria-label={`Start of “${r.title}”, empty for the whole day`} aria-describedby={bad === "time" ? hint : undefined} aria-invalid={bad === "time" || undefined} value={r.start} readOnly={adding} onInput={(e) => edit(r.key, { start: e.currentTarget.value })} />}
              </div>
              <p id={hint} class={`sv-line${problem ? " bad" : ""}`}>{problem ?? <>{about}{r.last ? `${daysOn(r)} days. ` : r.start ? "" : "Whole day. "}{(p.page || r.repeat) && `${rowRepeats(r, now)} `}{r.said && `${r.said} `}{r.under && <><q>{r.under}</q>, </>}{r.line && <q>{r.line}</q>}</>}</p>
            </div>}
          </li>;
        })}</ul>
        <p class="when-said" role="status">{said}</p>
      </div>
    </Dialog>
  );
}
