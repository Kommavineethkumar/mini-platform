// "Put in a project…": the open projects to choose from, one press each; a new one; or none.
import { Button, Dialog, Icon, SearchField } from "@mini/kit";
import { useState } from "preact/hooks";
import type { Row } from "../core";
import { ProjectMark } from "./parts";
import { hoursWord, isOpen, type Project, type ProjectFacts, projectIdOf } from "./projectModel";
import type { Rows } from "./useProjects";

/** How many projects a list has before it can be searched. */
const MANY = 8;
export const rowsWords = ({ hours, items }: Rows): string => {
  const one = hours.length + items.length === 1 ? hours[0] ?? items[0] : undefined;
  if (one) return `“${String(one.intention ?? one.title ?? "Untitled").trim()}”`;
  return [hours.length ? hoursWord(hours.length) : "", items.length ? `${items.length} backlog ${items.length === 1 ? "item" : "items"}` : ""].filter(Boolean).join(" and ");
};
export function ChooseProject({ rows, projects, facts, onPut, onNew, onClose }: { rows: Rows; projects: Project[]; facts: ReadonlyMap<string, ProjectFacts>; /** null takes them out. */ onPut: (project: Project | null) => void; onNew: () => void; onClose: () => void }) {
  const [query, setQuery] = useState(""), all: Row[] = [...rows.hours, ...rows.items], open = projects.filter(isOpen);
  const same = projects.find(p => all.every(r => projectIdOf(r) === p.id)), some = projects.some(p => all.some(r => projectIdOf(r) === p.id));
  const shown = open.filter(p => p.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return <Dialog title={some ? "Move to a project" : "Put in a project"} sub={rowsWords(rows)} width={400} onClose={onClose} footer={<>
    {some && <Button onClick={() => onPut(null)}>Take {all.length === 1 ? "it" : "them"} out</Button>}
    <Button icon="plus" onClick={onNew}>New project</Button></>}>
    {open.length > MANY && <SearchField label="Find a project" value={query} onInput={setQuery}/>}
    <span class="sr-only" role="status">{!query.trim() ? "" : shown.length ? `${shown.length} ${shown.length === 1 ? "project" : "projects"} found` : "No project has that in its name."}</span>
    {open.length === 0 ? <p class="quiet">You have no open projects yet. Make one, and {all.length === 1 ? "this goes" : "these go"} in it.</p> : shown.length === 0 ? <p class="quiet">No project has that in its name.</p> :
      <ul class="pj-options">{shown.map(p => <li key={p.id}><button type="button" class="pj-option" aria-current={p.id === same?.id ? "true" : undefined} onClick={() => (p.id === same?.id ? onClose() : onPut(p))}>
        <ProjectMark project={p}/><span class="pj-option-n" dir="auto">{p.name}</span><span class="quiet">{hoursWord((facts.get(p.id)?.closed.length ?? 0) + (facts.get(p.id)?.planned.length ?? 0))}</span>{p.id === same?.id && <Icon name="check" size={14}/>}
      </button></li>)}</ul>}
  </Dialog>;
}
