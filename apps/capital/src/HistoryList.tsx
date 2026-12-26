import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { AutoChunkSentinel, Chip, ChipGroup, Icon, LinkButton, listStep, useAutoChunk, useMakesRoom } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { categoryName, type Row } from "./core";
import { categoryCounts, filterHours, groupByDay, highlight, hourLines, isoDay, weekSummary } from "./history";
import { hoursOf, ProjectFilter } from "./projects/ProjectFilter";
import { ProjectTag } from "./projects/parts";
import { useProjects } from "./projects/useProjects";
import { firstWeekday } from "./weekPlan";
import { focusSoon } from "./focusSoon";
import { clockWord } from "./planTimes";
import { BY_KEY, isPlainDown } from "./rowStops";
import "./history.css";

/** The days drawn at first, and with each step further down: more than a tall window shows. */
const DAYS_FIRST = 40;

function typing(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
}

function Marked({ text, query }: { text: string; query: string }) {
  return <>{highlight(text, query).map((part, i) => part.hit ? <mark key={i} class="ch-hist-hit">{part.text}</mark> : part.text)}</>;
}

/** The hours of one day. Expand drops them in under their heading and the days under them make room, as a fold does. */
function DayHours({ id, open, children }: { id: string; open: boolean; children: ComponentChildren }) {
  const box = useRef<HTMLDivElement>(null);
  useMakesRoom(box, open ? "open" : "");
  return <div ref={box} id={id} hidden={!open}>{children}</div>;
}

/** The place of one hour in its day: as it reads, or the form that puts it right, which drops in there. */
function HourPlace({ form, children }: { form: ComponentChildren; children: ComponentChildren }) {
  const box = useRef<HTMLDivElement>(null);
  useMakesRoom(box, form ? "form" : "row");
  return <div ref={box}>{form || children}</div>;
}

/** Past hours, searchable ("/" focuses the field, Escape clears it), filtered by category and grouped by day. */
export function HistoryList({ hours: every, today = isoDay(new Date()), onExport, change }: { hours: Row[]; today?: string; onExport?: (rows: Row[]) => void;
  /** The form that puts a closed hour right, in the place of its row. */ change?: (hour: Row, close: () => void) => ComponentChildren }) {
  const [changing, setChanging] = useState("");
  const closeForm = (id: string) => { setChanging(""); focusSoon(() => document.querySelector<HTMLElement>(`[data-change="${id}"]`)); };
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const { projects, choose, byId, of } = useProjects(), [picked, setPicked] = useState(""), project = byId(picked) ? picked : "";
  /** The days opened and closed by hand, for the whole list and for the search or category now on: a day closed in the one does not
   *  hide what the other found. */
  const [folds, setFolds] = useState<Record<string, Record<string, boolean>>>({});
  /** The day whose button Tab comes to: a year of days is one stop, and the arrow keys go from day to day. */
  const [at, setAt] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null), days = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || typing(e.target)) return;
      e.preventDefault();
      input.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  // The days still to come stand on Today and in the week. Here they wait behind one press, and a search looks through them too.
  const [ahead, setAhead] = useState(false), past = useMemo(() => every.filter((h) => String(h.date ?? "") <= today), [every, today]);
  const later = every.length - past.length, hours = ahead || query.trim() || !past.length ? every : past;
  const counts = useMemo(() => categoryCounts(hours), [hours]);
  const active = category && counts.some((c) => c.category === category) ? category : null;
  const shown = useMemo(() => filterHours(hoursOf(hours, project), query, active, today, h => of(h)?.name ?? ""), [hours, query, active, today, project, projects]);
  const groups = useMemo(() => groupByDay(shown, today), [shown, today]);
  const week = useMemo(() => weekSummary(hours, today, firstWeekday()), [hours, today]);
  const filtering = Boolean(query.trim() || active || project);
  const view = filtering ? `${query.trim()}\n${active ?? ""}\n${project}` : "", open = folds[view] ?? {};
  const setOpen = (days: Record<string, boolean>) => setFolds({ "": folds[""] ?? {}, [view]: days });
  const isOpen = (day: string, i: number) => open[day] ?? (filtering || i === 0 || groups.length <= 3), allOpen = groups.every((g, i) => isOpen(g.day, i));
  const found = shown.length ? `${shown.length} of ${hours.length} ${hours.length === 1 ? "hour" : "hours"}` : "No hours match. Try fewer words, or a day such as yesterday.";
  // A year of days: the first are drawn at once, the rest as the page is scrolled.
  const chunk = useAutoChunk(groups.length, { initial: DAYS_FIRST, step: DAYS_FIRST, resetKey: `${query}\n${active ?? ""}\n${project}` });
  const drawn = groups.slice(0, chunk.shown), stop = drawn.some((g) => g.day === at) ? at : drawn[0]?.day;
  const onDayKey = (e: KeyboardEvent, i: number) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const to = listStep(e.key, i, drawn.length);
    if (to === null) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).closest("section")?.parentElement?.querySelectorAll<HTMLElement>(".ch-hist-toggle")[to]?.focus();
  };
  if (!every.length) return null;
  return <>
    {week.logged > 0 && <div class="ch-hist-summary">
      <span><strong>{week.logged}</strong> {week.logged === 1 ? "hour" : "hours"} closed this week</span>
      {week.topCategory && <span>Most used: <strong>{categoryName(week.topCategory)}</strong></span>}
    </div>}
    <div class="ch-hist-tools">
      <div class="ch-hist-search">
        <span class="ch-hist-search-icon"><Icon name="search" size={14} /></span>
        <input ref={input} class="inp" type="search" aria-label="Search hours" placeholder="A word or a day, like Monday" value={query}
          onInput={(e) => setQuery(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === "Escape" && query) { e.preventDefault(); e.stopPropagation(); setQuery(""); }
            else if (isPlainDown(e)) { const first = days.current?.querySelector<HTMLElement>(".ch-hist-toggle"); if (first) { e.preventDefault(); first.focus(BY_KEY); } } }} />
        {!query && <span class="ch-hist-key" aria-hidden="true"><span class="kbd">/</span></span>}
      </div>
      {counts.length > 1 && <ChipGroup label="Filter by category">
        <Chip pressed={!active} count={hours.length} onClick={() => setCategory(null)}>All</Chip>
        {counts.map((c) => <Chip key={c.category} pressed={active === c.category} count={c.count} onClick={() => setCategory(active === c.category ? null : c.category)}>{categoryName(c.category)}</Chip>)}
      </ChipGroup>}
      <ProjectFilter hours={hours} value={project} onChange={setPicked}/>
    </div>
    {/* Always here: a line that comes with its words in it is not read out. */}
    <span class="sr-only" role="status">{filtering ? found : ""}</span>
    {filtering && <div class="ch-hist-found">
      <span>{found}</span>
      {shown.length === 0 && <LinkButton onClick={() => { setQuery(""); setCategory(null); setPicked(""); input.current?.focus(); }}>Show all hours</LinkButton>}
      {projects.length > 0 && query.trim() !== "" && shown.length > 0 && <LinkButton onClick={() => choose({ hours: shown, items: [] })}>Put these in a project</LinkButton>}
      {onExport && shown.length > 0 && <LinkButton onClick={() => onExport(shown)}>Export these as CSV</LinkButton>}
    </div>}
    {(groups.length > 1 || (later > 0 && past.length > 0 && !query.trim())) && <div class="ch-hist-all">{later > 0 && past.length > 0 && !query.trim() && <LinkButton onClick={() => setAhead(!ahead)}>{ahead ? "Hide the hours after today" : `Show ${later} planned after today`}</LinkButton>}{groups.length > 1 && <LinkButton onClick={() => setOpen(Object.fromEntries(groups.map((g) => [g.day, !allOpen])))}>{allOpen ? "Collapse all days" : "Expand all days"}</LinkButton>}</div>}
    <div ref={days}>{drawn.map((g, i) => {
      const expanded = isOpen(g.day, i);
      return <section key={g.day} class="ch-hist-group" aria-label={g.label}>
      <h3 class="ch-hist-day">{g.label}<span class="ch-hist-day-count"><span class="sr-only">, </span>{g.hours.length}<span class="sr-only">{g.hours.length === 1 ? " hour" : " hours"}</span></span>
        <button type="button" class="ch-hist-toggle" tabIndex={g.day === stop ? 0 : -1} onFocus={() => setAt(g.day)} onKeyDown={(e) => onDayKey(e, i)} aria-expanded={expanded} aria-controls={`ch-hist-day-${g.day}`} aria-label={`${expanded ? "Collapse" : "Expand"} ${g.label}`} onClick={() => setOpen({ ...open, [g.day]: !expanded })}>{expanded ? "Collapse" : "Expand"}</button></h3>
      <DayHours id={`ch-hist-day-${g.day}`} open={expanded}>{expanded && g.hours.map((h) => {
        const form = change && changing === h.id ? change(h, () => closeForm(String(h.id))) : null;
        return <HourPlace key={String(h.id)} form={form}><article>{change && h.status === "completed" && <button type="button" class="row-extra ch-hist-change" data-change={String(h.id)} aria-label={`Change ${String(h.intention ?? "this hour")}`} onClick={() => setChanging(String(h.id))}>Change</button>}<strong>{clockWord(h.startTime)} · <Marked text={String(h.intention ?? "")} query={query} /></strong>{typeof h.category === "string" && h.category ? <span class="ch-hist-cat">{categoryName(h.category)}</span> : null}{h.status === "planned" ? <span class="ch-hist-cat">{g.day < today ? "Not closed out" : "Planned"}</span> : null}<ProjectTag row={h} dot={false}/>{hourLines(h, query).map((l) => <p key={l.name}>{l.name !== "Output" && `${l.name}: `}<Marked text={l.text} query={query} /></p>)}</article></HourPlace>;
      })}</DayHours>
    </section>;
    })}</div>
    <AutoChunkSentinel enabled={chunk.hasMore} onReach={chunk.loadMore} />
  </>;
}
