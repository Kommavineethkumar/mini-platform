// One project: how far it is, how it moved, what came of it, and what is still open.
import { Button, Disclosure, Empty, ErrorNote, Icon, LinkButton } from "@mini/kit";
import { useEffect, useMemo, useState } from "preact/hooks";
import { totalTime } from "../backlogFind";
import { categoryName, type Row } from "../core";
import { MoreMenu, type MoreItem } from "../MoreMenu";
import { clockWord, dayWord } from "../planTimes";
import { dayOf } from "../todayGlanceModel";
import { firstWeekday } from "../weekPlan";
import { ProjectMark } from "./parts";
import { ProgressBar, Weeks } from "./Progress";
import { dateWord, dueWords, hoursWord, isOpen, paceWords, progressOf, type Project, projectFacts, projectText, restWords, spentWords, whenWords } from "./projectModel";
import type { PlaceProps } from "./ProjectsPage";
import { useProjectItems } from "./useProjects";

const COPIED_MS = 1500, RESULTS = 5, HOURS = 30;
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export function ProjectPage({ project: p, hours, backlog, now, act, onOpen, onEdit, onAdd, onPlan }: PlaceProps & { project: Project }) {
  const today = dayOf(now), minute = Math.floor(now.getTime() / 60_000), f = useMemo(() => projectFacts(p.id, hours, backlog, now, firstWeekday()), [p.id, hours, backlog, minute]);
  const progress = progressOf(p, f), open = isOpen(p), empty = !f.closed.length && !f.planned.length && !f.items.length && !f.done, move = useProjectItems();
  const [results, setResults] = useState(RESULTS), [closed, setClosed] = useState(HOURS), [copied, setCopied] = useState<"" | "yes" | "no">("");
  useEffect(() => { if (!copied) return; const t = setTimeout(() => setCopied(""), copied === "yes" ? COPIED_MS : 6000); return () => clearTimeout(t); }, [copied]);
  const copy = () => { const done = navigator.clipboard?.writeText(projectText(p, f, today)); if (!done) { setCopied("no"); return; } done.then(() => setCopied("yes"), () => setCopied("no")); };
  const finish = (finished: boolean) => void act("project.update", { project: p.id, finished }, finished ? `Finished “${p.name}”` : `“${p.name}” is open again`);
  const out = (row: Row, list: "hours" | "items"): MoreItem[] => [...move(row, list), { label: "Take out of this project", onSelect: () => void act("project.put", { project: "", [list]: [row.id] }, `Took “${text(row.intention) || text(row.title)}” out of “${p.name}”`) }];
  const more: MoreItem[] = [
    { label: "Edit", sub: "Its name, look, hours and day", onSelect: () => onEdit(p) },
    ...(open ? [{ label: "Finish this project", sub: "It stays here to look back on", onSelect: () => finish(true) }] : []),
    { label: "Copy as text", onSelect: copy },
    { label: "Delete this project", sub: "Its hours stay in Capital", danger: true, onSelect: () => void act("project.delete", { project: p.id }, `Deleted “${p.name}”. Its hours are still there`).then(done => { if (done) onOpen(null); }) },
  ];
  const lines = [progress.over || progress.planned || progress.left ? restWords(progress) : "", open ? dueWords(p.due, today) : ""].filter(Boolean), pace = open ? paceWords(p, f, today) : "";
  const left = f.planned.length + f.items.length;
  return <>
    <section class="pj-hero mini-tone" data-tone={p.color} aria-labelledby="pj-name">
      <div class="pj-head"><ProjectMark project={p} size="lg"/><div class="pj-head-n"><h2 id="pj-name" dir="auto">{p.name}</h2>{!open && <p class="quiet"><Icon name="check" size={12}/> Finished {dateWord(dayOf(new Date(p.finishedAt)), today)}</p>}</div>
        <span class="rv-acts">{open ? <Button size="sm" kind={empty ? undefined : "primary"} onClick={() => onPlan(p)}>Plan an hour</Button> : <Button size="sm" onClick={() => finish(false)}>Open again</Button>}<MoreMenu label={`More for ${p.name}`} items={more}/></span></div>
      <p class="sr-only" role="status">{copied === "yes" ? "Project copied." : ""}</p>
      {copied === "no" && <ErrorNote error="Copying was not possible here. Select the text of the project and copy it by hand."/>}
      {!empty && <><p class="mini-home-figure">{spentWords(p, progress.closed)}</p><ProgressBar of={progress}/></>}
      {lines.length > 0 && <p class="pj-lines">{lines.map(l => <span key={l}>{l}</span>)}</p>}
      {pace && <p class="quiet pj-pace">{pace}</p>}
      {p.goal && <p class="pj-goal"><span>What done looks like</span><q dir="auto">{p.goal}</q></p>}
      {open && !empty && <p class="pj-next"><Icon name="clock" size={14}/>{f.next ? <span><b>{whenWords(f.next, today)}</b> <span dir="auto">{text(f.next.intention)}</span></span> : <span class="quiet">No hour of it is planned.</span>}</p>}
    </section>
    {empty ? <section class="pj-start"><Empty icon="layers" title={<>Nothing in it yet{" "}</>} sub="Plan its first hour, or bring in hours you already have." action={<span class="pj-start-acts"><Button kind="primary" onClick={() => onPlan(p)}>Plan an hour</Button>{(hours.length > 0 || backlog.length > 0) && <Button onClick={() => onAdd(p)}>Add hours you have</Button>}</span>}/></section> : <>
      {f.weeks.length > 0 && <Weeks color={p.color} weeks={f.weeks} today={today}/>}
      <section class="pj-open" aria-labelledby="pj-open-h"><div class="card-head"><h2 id="pj-open-h">Still open{left > 0 && <span class="timeline-count">{left}</span>}</h2><Button size="sm" onClick={() => onAdd(p)}>Add hours you have</Button></div>
        {left === 0 && <p class="quiet">{open ? "Nothing planned and nothing in the backlog." : "Nothing was left open."}{f.done > 0 ? ` ${f.done} backlog ${f.done === 1 ? "item is" : "items are"} done.` : ""}</p>}
        {f.planned.map(h => { const name = text(h.intention) || "Untitled", late = f.late.includes(h); return <article key={h.id} class="cap-row" data-row={h.id}><div class="row-main"><strong><span class="time">{dayWord(text(h.date), today)} {clockWord(h.startTime)}</span> · <span dir="auto">{name}</span></strong><p>{late ? "Its time is over" : "Planned"} · {categoryName(h.category)}</p></div>
          <div class="row-acts">{late && <button type="button" aria-label={`Happened: ${name}`} onClick={() => void act("hour.done", { id: h.id }, `Closed “${name}” as planned`)}>Happened</button>}<MoreMenu label={`More for ${name}`} items={[...out(h, "hours"), { label: "Remove from plan", danger: true, onSelect: () => void act("hour.delete", { id: h.id }, `Removed “${name}”`) }]}/></div></article>; })}
        {f.items.map(b => { const name = text(b.title) || "Untitled"; return <article key={b.id} class="cap-row" data-row={b.id}><div class="row-main"><strong dir="auto">{name}</strong><p>Backlog{Number(b.minutes) > 0 ? ` · ${totalTime([b])}` : ""}</p></div>
          <div class="row-acts"><button type="button" aria-label={`Plan this hour: ${name}`} onClick={() => onPlan(p, b)}>Plan this hour</button><MoreMenu label={`More for ${name}`} items={[{ label: "Mark complete", onSelect: () => void act("backlog.complete", { id: b.id }, `Completed “${name}”`) }, ...out(b, "items")]}/></div></article>; })}
      </section>
      <section class="pj-results" aria-labelledby="pj-results-h"><h2 id="pj-results-h">Results{f.results.length > 0 && <span class="timeline-count">{f.results.length}</span>}</h2>
        {f.results.length === 0 ? <p class="quiet">Nothing written yet. What you put under Output when you close an hour stands here.</p> : <ol class="pj-made">{f.results.slice(0, results).map(h => <li key={h.id}><span class="pj-made-day">{dateWord(text(h.date), today)}</span><div><p dir="auto">{text(h.output)}</p>{text(h.intention) !== text(h.output) && <p class="quiet" dir="auto">{text(h.intention)}</p>}</div></li>)}</ol>}
        {f.results.length > results && <LinkButton onClick={() => setResults(results + 20)}>Show more</LinkButton>}
      </section>
      {f.closed.length > 0 && <section class="pj-hours"><Disclosure title={`Closed hours (${f.closed.length.toLocaleString()})`}>
        {f.closed.slice(0, closed).map(h => { const name = text(h.intention) || "Untitled"; return <article key={h.id} class="cap-row"><div class="row-main"><strong><span class="time">{dayWord(text(h.date), today)}</span> · <span dir="auto">{name}</span></strong><p>{[clockWord(h.startTime), categoryName(h.category), typeof h.score === "number" ? `Value ${h.score} of 5` : ""].filter(Boolean).join(" · ")}</p></div><div class="row-acts"><MoreMenu label={`More for ${name}`} items={out(h, "hours")}/></div></article>; })}
        {f.closed.length > closed && <LinkButton onClick={() => setClosed(closed + 60)}>Show more</LinkButton>}
      </Disclosure></section>}
    </>}
  </>;
}
