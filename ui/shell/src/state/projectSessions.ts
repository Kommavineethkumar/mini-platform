// Which project each running terminal is of, as Terminal says (Labs: `labs.projectdesk`; docs/design/projects.md, "In Terminal"). Terminal
// keeps a tab in the project it was opened in or moved to. The sidebar lists those sessions among the project's things while they run, and
// writes nothing down: a project only keeps what the person put in it, so a terminal that ends leaves nothing behind. In memory only, and
// empty with the switch off (frame/projectSessionFrames.ts hears it, checks it and forgets it).
import * as MINI from "@mini/types/appIds";
import { signal } from "@preact/signals";
import { holds, itemOf, teamId, type Project } from "./projects";
import { entries } from "./sidebar";
import { keyOf, type SbEntry } from "./sidebarModel";

export const TERMINAL_APP = MINI.terminal;
/** A team's project gets an id of the person's own once they put something in it: the team's id is what stays, and what apps are told. */
export const deskId = (p: Pick<Project, "id" | "team">): string => (p.team ? teamId(p.team) : p.id);

/** Session id to the project's `deskId`. */
export const sessionsSaid = signal<ReadonlyMap<string, string>>(new Map());
const saidOf = (e: Pick<SbEntry, "appId" | "id">): string | undefined => (e.appId === TERMINAL_APP ? sessionsSaid.value.get(e.id) : undefined);

/** Terminal says this row is of this project. */
export const isOf = (p: Pick<Project, "id" | "team">, e: Pick<SbEntry, "appId" | "id">): boolean => saidOf(e) === deskId(p);
/** Terminal says it is of some project: then it is not offered to another. */
export const isOfAny = (e: Pick<SbEntry, "appId" | "id">): boolean => saidOf(e) !== undefined;

/** The project with the terminals that run in it now, to draw. Never to write, and never for the Agent or an app. */
export function withSessions(p: Project): Project {
  if (!sessionsSaid.value.size) return p;
  const more = entries.value.flatMap((e) => (isOf(p, e) && !holds(p, e) ? itemOf(e, e.openedAt ?? 0) ?? [] : []));
  return more.length ? { ...p, items: [...p.items, ...more] } : p;
}

export interface SessionPut { project: string; sessions: string[]; in: boolean }
let teller: (put: SessionPut) => void = () => {};
/** Who passes on to Terminal what the person did here. */
export const tellPutsTo = (fn: typeof teller) => { teller = fn; };

function put(change: SessionPut) {
  // Shown at once: Terminal says the same when it has heard.
  const next = new Map(sessionsSaid.peek());
  for (const s of change.sessions) if (change.in) next.set(s, change.project); else next.delete(s);
  sessionsSaid.value = next;
  teller(change);
}
/** The person takes these rows out of the project: the terminals among them that Terminal keeps in it leave it there too. Answers the way back, or null when there are none. */
export function takeSessionsOut(p: Pick<Project, "id" | "team">, keys: ReadonlySet<string>): (() => void) | null {
  const project = deskId(p), sessions = [...sessionsSaid.peek()].flatMap(([id, of]) => (of === project && keys.has(keyOf({ appId: TERMINAL_APP, id })) ? [id] : []));
  if (!sessions.length) return null;
  put({ project, sessions, in: false });
  return () => put({ project, sessions, in: true });
}
