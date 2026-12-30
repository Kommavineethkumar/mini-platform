// Finding hours and backlog items by their words to put in a project, several at once: the ones in no project first.
import { BusyButton, Button, Checkbox, Dialog, LinkButton, SearchField } from "@mini/kit";
import { useMemo, useState } from "preact/hooks";
import { totalTime } from "../backlogFind";
import type { Row } from "../core";
import { filterHours } from "../history";
import { clockWord, dayWord } from "../planTimes";
import { fold } from "../words";
import { ProjectMark } from "./parts";
import { type Project, projectIdOf } from "./projectModel";
import type { Rows } from "./useProjects";
import { rowsWords } from "./ChooseProject";

/** Rows drawn at first, and with each press of "Show more". */
const STEP = 40;
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
/** What can go in, for the words looked for. With none, only what is in no project: that is what is most often missing. */
export function foundFor(query: string, project: Project, projects: readonly Project[], hours: readonly Row[], backlog: readonly Row[], today: string): Rows {
  const loose = (r: Row) => !projects.some(p => p.id === projectIdOf(r)), other = (r: Row) => projectIdOf(r) !== project.id && (query.trim() !== "" || loose(r));
  const words = fold(query).split(/\s+/).filter(Boolean), start = (h: Row) => `${text(h.date)} ${text(h.startTime)}`;
  const first = (a: Row, b: Row) => Number(!loose(a)) - Number(!loose(b));
  return {
    hours: filterHours(hours.filter(other), query, null, today).sort((a, b) => first(a, b) || start(b).localeCompare(start(a))),
    items: backlog.filter(b => b.status === "open" && other(b) && words.every(w => fold(text(b.title)).includes(w))).sort(first),
  };
}

export function AddHours({ project, projects, hours, backlog, today, onAdd, onClose }: { project: Project; projects: Project[]; hours: Row[]; backlog: Row[]; today: string; /** Answers whether they are in. */ onAdd: (rows: Rows) => Promise<boolean>; onClose: () => void }) {
  const [query, setQuery] = useState(""), [picked, setPicked] = useState<ReadonlySet<string>>(new Set()), [most, setMost] = useState(STEP), [busy, setBusy] = useState(false);
  const found = useMemo(() => foundFor(query, project, projects, hours, backlog, today), [query, project, projects, hours, backlog, today]);
  const key = (r: Row) => `${text(r.title) && !text(r.intention) ? "b" : "h"}${r.id}`, all = [...found.items, ...found.hours], shown = all.slice(0, most);
  const rows: Rows = { hours: hours.filter(h => picked.has(`h${h.id}`)), items: backlog.filter(b => picked.has(`b${b.id}`)) }, n = rows.hours.length + rows.items.length;
  const every = all.length > 0 && all.every(r => picked.has(key(r)));
  const turn = (some: Row[], on: boolean) => { const next = new Set(picked); for (const r of some) if (on) next.add(key(r)); else next.delete(key(r)); setPicked(next); };
  const add = async () => { if (busy || !n) return; setBusy(true); if (!await onAdd(rows)) setBusy(false); };
  return <Dialog title={`Add to ${project.name}`} sub="Hours and backlog items you already have." width={540} onClose={onClose} first="input" footer={<>
    <Button onClick={onClose}>Cancel</Button>
    <BusyButton kind="primary" busy={busy} busyLabel="Adding…" disabled={!n} onClick={() => void add()}>{n ? `Add ${rowsWords(rows).startsWith("“") ? "1" : rowsWords(rows)}` : "Add"}</BusyButton></>}>
    <SearchField label="Search hours and backlog" placeholder="A word or a day, like Monday" value={query} onInput={v => { setQuery(v); setMost(STEP); }} onEnter={() => { if (query.trim() && all.length) turn(all, !every); }}/>
    <div class="pj-found"><span class="quiet" role="status">{all.length === 0 ? (query.trim() ? "Nothing matches. Try fewer words." : "Everything you have is in a project already. Search to find it.") : query.trim() ? `${all.length.toLocaleString()} found` : `${all.length.toLocaleString()} in no project`}</span>
      {all.length > 1 && <LinkButton onClick={() => turn(all, !every)}>{every ? "Choose none" : `Choose all ${all.length.toLocaleString()}`}</LinkButton>}</div>
    <ul class="pj-find">{shown.map(r => {
      const on = projects.find(p => p.id === projectIdOf(r)), item = key(r).startsWith("b");
      return <li key={key(r)}><Checkbox checked={picked.has(key(r))} onChange={v => turn([r], v)} label={<span dir="auto">{text(r.intention) || text(r.title) || "Untitled"}</span>}
        sub={<>{item ? ["Backlog", Number(r.minutes) > 0 && totalTime([r])].filter(Boolean).join(" · ") : `${dayWord(text(r.date), today)} ${clockWord(r.startTime)}${r.status === "completed" ? "" : ", planned"}`}{on && <> · <ProjectMark project={on} size="sm"/> {on.name}</>}</>}/></li>;
    })}</ul>
    {all.length > most && <LinkButton onClick={() => setMost(most + STEP)}>Show more</LinkButton>}
  </Dialog>;
}
