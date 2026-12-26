// The way to projects from the Backlog, where work without an hour waits: the open ones with how far they are, or one quiet line.
import { Button } from "@mini/kit";
import type { Row } from "../core";
import { dayOf } from "../todayGlanceModel";
import { inOrder, isOpen } from "./projectModel";
import { Card, useFacts } from "./ProjectsPage";
import type { Held } from "./useProjects";

const FIRST = 3;
export function ProjectStrip({ held, hours, backlog, now, onOpen, onNew }: { held: Held; hours: Row[]; backlog: Row[]; now: Date; onOpen: (id: string | null) => void; onNew: () => void }) {
  const facts = useFacts(held.projects, hours, backlog, now), open = inOrder(held.projects.filter(isOpen), facts), today = dayOf(now);
  if (!held.loaded && !held.error) return null;
  // Before there is anything to put together, the backlog is all there is to see here; Alt P still opens Projects.
  if (!held.projects.length && !held.error && hours.length + backlog.length < 2) return null;
  if (!open.length) return <section class="pj-strip is-line"><p><b>Projects</b> <span class="quiet">See what a piece of work took, and what came of it.</span></p>{held.projects.length || held.error ? <Button size="sm" onClick={() => onOpen(null)}>See projects</Button> : <Button size="sm" onClick={onNew}>New project</Button>}</section>;
  return <section class="pj-strip" aria-labelledby="pj-strip-h"><div class="card-head"><h2 id="pj-strip-h">Projects</h2><Button size="sm" onClick={() => onOpen(null)}>{open.length > FIRST ? `All ${open.length} projects` : "All projects"}</Button></div>
    <ul class="pj-cards">{open.slice(0, FIRST).map(p => <li key={p.id}><Card project={p} facts={facts.get(p.id)} today={today} onOpen={() => onOpen(p.id)}/></li>)}</ul></section>;
}
