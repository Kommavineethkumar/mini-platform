// The marks behind "Your projects" on the home page; what is news by them is homeProjectsNews.ts. In
// `localStorage["mini.home.projects.v1"]`, in the form With your team keeps its own (`Look`, homeTeam.ts), on this computer only and
// out of reach of every app. Two kinds: for each project, since when things in it are news (set when the person comes in, leaves, closes
// the window inside it, or marks it as seen); and under `FRONT`, when a thing of a project was last in front of the person, in
// any project or none. A project met for the first time starts now, so nothing in it is news on the first day.
//
// `visit` is what was news in the project this window came into, for its page to say (frame/HomeProject.tsx). It is in memory only and
// goes with the visit. A window that starts again inside a project has not come in, so there it is empty.
import { batch, effect, signal, untracked } from "@preact/signals";
import { announce } from "./announce";
import { askSentence } from "./askWords";
import { requestRowKeys } from "./attention";
import { nowRows, type NowList } from "./home";
import { projectsNews, type ProjectNews } from "./homeProjectsNews";
import { markSeen, parseLooks, putLook, type Look } from "./homeTeam";
import { changesIn, NO_VISIT, seeIn, visitOf, type Visit } from "./homeVisit";
import { labProjects } from "./labSignals";
import { holds, thingKey, type Project } from "./projects";
import { currentProject, entered, onlyYou, projects, projectsLocked, projectsState } from "./projectsStore";
import { entries } from "./sidebar";
import { keyOf } from "./sidebarModel";
import { pendingRequests } from "./store";

export const MARKS_KEY = "mini.home.projects.v1";
/** No project has this id. */
const FRONT = "front";
/** Marks kept, over all workspaces; a workspace holds at most 60 projects. */
const MARKS_MAX = 300;
const ls = typeof localStorage === "undefined" ? undefined : localStorage;

function stored(): Record<string, Look> | null {
  try { const raw = ls?.getItem(MARKS_KEY); return raw ? parseLooks(JSON.parse(raw)) : null; } catch { return null; }
}
const marks = signal<Record<string, Look>>(stored() ?? {});

/** Another window may have moved a mark since, so each change starts from what is stored. */
function change(places: readonly string[], next: (was: Look | null) => Look): void {
  if (!places.length) return;
  let all = stored() ?? marks.peek();
  for (const place of places) all = putLook(all, place, next(all[place] ?? null), MARKS_MAX);
  marks.value = all;
  try { ls?.setItem(MARKS_KEY, JSON.stringify(all)); } catch { /* kept for this session */ }
}
const seenNow = (...ids: (string | null)[]) => change(ids.filter((id): id is string => !!id), () => ({ from: Date.now(), seen: {} }));

/** The person has seen what is new in this project. */
export function markProjectSeen(p: Project): void {
  seenNow(p.id);
  announce(`${p.name} marked as seen`);
}

let inside: string | null = null;
let came = entered.peek();
export const visit = signal<Visit>(NO_VISIT);
/** What is news in this project now, before its mark moves. */
function newsAtDoor(p: Project): Visit {
  const from = marks.value[p.id]?.from, time = Date.now(), rows = entries.value;
  if (from === undefined || projectsLocked.value || !onlyYou.value) return NO_VISIT;
  return visitOf(changesIn(p, from, { entries: rows, covers: nowRows(rows, pendingRequests.value, time).covers, front: marks.value[FRONT] ?? null, time }));
}
let front: ReadonlySet<string> = new Set();
const leftFront = (keys: readonly string[]) => { if (keys.length) change([FRONT], (was) => markSeen(was, keys.map((key) => ({ key, stamp: "", at: Date.now() })), Date.now())); };

effect(() => {
  if (!labProjects.value || projectsLocked.value) return;
  const had = marks.value;
  seenNow(...projectsState.value.projects.flatMap((p) => (had[p.id] ? [] : [p.id])));
});
effect(() => {
  const p = currentProject.value, id = p?.id ?? null;
  if (id === inside) return;
  const was = inside, door = entered.peek();
  inside = id;
  visit.value = p && door !== came ? untracked(() => newsAtDoor(p)) : NO_VISIT;
  came = door;
  seenNow(was, id);
});
effect(() => {
  const list = labProjects.value ? projectsState.value.projects : [];
  const was = front;
  front = new Set(list.length ? entries.value.filter((e) => e.selected && !e.private && !e.redacted && list.some((p) => holds(p, e))).map(thingKey) : []);
  leftFront([...was].filter((k) => !front.has(k)));
});
effect(() => { if (visit.value.size) visit.value = seeIn(visit.value, entries.value.filter((e) => e.selected).map(thingKey)); }); // outside a visit nothing here reads the sidebar
if (typeof window !== "undefined") {
  const away = () => batch(() => { seenNow(inside); leftFront([...front]); });
  window.addEventListener("pagehide", away);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") away(); });
  window.addEventListener("storage", (e) => { if (e.key === MARKS_KEY) marks.value = stored() ?? {}; });
}

/** The projects of the workspace in front with something to say. Reads signals, so a component that calls it follows them. */
export function newsOfProjects(now: NowList, time: number): ProjectNews[] {
  if (!labProjects.value || projectsLocked.value || !onlyYou.value) return [];
  const rows = entries.value;
  return projectsNews({
    projects: projects.value, entries: rows, now, marks: marks.value, front: marks.value[FRONT] ?? null, time,
    asks: ({ request: r }) => { const [key] = requestRowKeys([r], rows, time); return { entry: key ? rows.find((e) => keyOf(e) === key) : undefined, words: askSentence(r) }; },
  });
}

/** Tests: forget every mark. */
export function resetProjectsNewsForTests(): void {
  try { ls?.removeItem(MARKS_KEY); } catch { /* none */ }
  front = new Set();
  marks.value = {};
  visit.value = NO_VISIT;
}
