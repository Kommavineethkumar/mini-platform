// Projects on a page of their own over the section they were opened from: the list of them, or one of them (ProjectPage.tsx).
import { Button, Disclosure, Empty, ErrorNote, Icon } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef } from "preact/hooks";
import type { Act, Row } from "../core";
import { focusSoon } from "../focusSoon";
import { isTyping } from "../shortcuts";
import { dayOf } from "../todayGlanceModel";
import { firstWeekday } from "../weekPlan";
import { ProjectMark } from "./parts";
import { ProgressBar } from "./Progress";
import { ProjectPage } from "./ProjectPage";
import type { StartWith } from "./ProjectForm";
import { dueWords, hoursWord, ideas, inOrder, isOpen, progressOf, type Project, type ProjectFacts, projectFacts, restWords, spentWords, whenWords } from "./projectModel";
import type { Held } from "./useProjects";
import "../patterns.css";
import "../patterns-compare.css";
import "../review/review.css";
import "./projects.css";

export interface PlaceProps {
  held: Held; loaded: boolean; hours: Row[]; backlog: Row[]; now: Date; act: Act;
  /** Go to one, or with null to the list. */ onOpen: (id: string | null) => void;
  onNew: (startWith?: StartWith) => void; onEdit: (project: Project) => void; onAdd: (project: Project) => void;
  /** Plan an hour of it on Today, from a backlog item when one is given. */ onPlan: (project: Project, item?: Row) => void;
}

export function ProjectsPage({ id, backTo, onBack, ...props }: PlaceProps & { /** The one on show, or null for the list. */ id: string | null; /** The section it was opened from. */ backTo: string; onBack: () => void }) {
  const { held, loaded, onOpen } = props, back = useRef<HTMLDivElement>(null), project = id === null ? undefined : held.projects.find(p => p.id === id), leave = useRef(onBack);
  leave.current = id === null ? onBack : () => onOpen(null);
  // The button that opened the page went with the page before: the keyboard goes on from the top of this one.
  useEffect(() => { focusSoon(() => back.current?.querySelector<HTMLElement>("button")); window.scrollTo?.({ top: 0 }); }, [id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || isTyping(e.target) || document.querySelector("dialog[open], [role=dialog], [role=menu]")) return;
      e.preventDefault();
      leave.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return <div class="pj">
    <div class="rv-top" ref={back}><Button size="sm" kind="ghost" icon="left" onClick={() => leave.current()}>{id === null ? `Back to ${backTo}` : "All projects"}</Button></div>
    {held.error && !held.loaded ? <section><h2>Projects</h2><div class="rv-trouble"><ErrorNote error={`Your projects could not be read. ${held.error}`}/><Button size="sm" onClick={() => void held.read()}>Try again</Button></div></section>
      : !held.loaded || !loaded ? <section><h2>Projects</h2><p class="quiet" aria-busy="true">Reading your projects…</p></section>
      : id === null ? <List {...props}/>
      : project ? <ProjectPage key={project.id} {...props} project={project}/>
      : <section><h2>Projects</h2><p class="quiet">That project is not here any more. Its hours are still in your history.</p><Button onClick={() => onOpen(null)}>See all projects</Button></section>}
  </div>;
}

/** What every project came to, worked out once for a page. */
export function useFacts(projects: readonly Project[], hours: readonly Row[], backlog: readonly Row[], now: Date): ReadonlyMap<string, ProjectFacts> {
  const minute = Math.floor(now.getTime() / 60_000);
  return useMemo(() => new Map(projects.map(p => [p.id, projectFacts(p.id, hours, backlog, now, firstWeekday())])), [projects, hours, backlog, minute]);
}

function List({ held, hours, backlog, now, onOpen, onNew }: PlaceProps) {
  const { projects } = held, facts = useFacts(projects, hours, backlog, now), open = inOrder(projects.filter(isOpen), facts), finished = projects.filter(p => !isOpen(p)).sort((a, b) => b.finishedAt.localeCompare(a.finishedAt));
  const starts = useMemo(() => ideas(hours, projects), [hours, projects]), today = dayOf(now);
  const begin = starts.length > 0 && <div class="pj-ideas"><h3>{projects.length ? "You come back to these, too" : "You come back to these"}</h3><div>{starts.map(i => <button key={i.name} type="button" class="intent-chip" title={`Make a project of ${i.name}`} onClick={() => onNew(i)}><Icon name="plus" size={12}/><span class="rv-hint-words" dir="auto">{i.name}</span><span class="quiet">{hoursWord(i.hours.length)}</span></button>)}</div></div>;
  if (!projects.length) return <section class="pj-none-yet"><h2>Projects</h2>
    <Empty icon="layers" title={<>See what a piece of work took{" "}</>} sub="Put hours and backlog items together under one name. You see the time it took, what came of it, and what is next." action={<Button kind="primary" icon="plus" onClick={() => onNew()}>New project</Button>}/>
    {begin}
  </section>;
  return <>
    <section class="pj-list"><div class="card-head"><h2>Projects<span class="timeline-count">{open.length}</span></h2><Button size="sm" kind="primary" icon="plus" onClick={() => onNew()}>New project</Button></div>
      {open.length ? <ul class="pj-cards">{open.map(p => <li key={p.id}><Card project={p} facts={facts.get(p.id)} today={today} onOpen={() => onOpen(p.id)}/></li>)}</ul> : <p class="quiet">All your projects are finished.</p>}
      {begin}
    </section>
    {finished.length > 0 && <section class="pj-finished"><Disclosure title={`Finished (${finished.length})`} defaultOpen={open.length === 0}><ul>{finished.map(p => <li key={p.id}><button type="button" class="pj-option" onClick={() => onOpen(p.id)}>
      <ProjectMark project={p}/><span class="pj-option-n" dir="auto">{p.name}</span><span class="quiet">{hoursWord(facts.get(p.id)?.closed.length ?? 0)}</span><Icon name="right" size={14}/></button></li>)}</ul></Disclosure></section>}
  </>;
}

/** One project as a card: what it is, how far it is, and what comes next. */
export function Card({ project: p, facts: f, today, onOpen }: { project: Project; facts: ProjectFacts | undefined; today: string; onOpen: () => void }) {
  if (!f) return null;
  const progress = progressOf(p, f), foot: ComponentChildren = f.next ? <><Icon name="clock" size={12}/>{whenWords(f.next, today)}</> : f.late.length ? <>{f.late.length === 1 ? "1 hour" : `${f.late.length} hours`} to close out</> : "Nothing planned";
  return <button type="button" class="pj-card mini-tone" data-tone={p.color} onClick={onOpen}>
    <span class="pj-card-top"><ProjectMark project={p}/><span class="pj-card-n" dir="auto">{p.name}</span></span>
    <span class="pj-card-figure">{spentWords(p, progress.closed)}</span>
    <ProgressBar of={progress}/>
    <span class="pj-card-foot"><span class="pj-card-next">{foot}</span>{p.due && <span>{dueWords(p.due, today).replace(/,.*$/, "")}</span>}</span>
    {restWords(progress) && <span class="sr-only">{restWords(progress)}</span>}
  </button>;
}
