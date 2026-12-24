// "Between you two" on a person's sheet: the open tasks a teammate has that the reader can see, what the two gave each other,
// and the projects both are in. Pure: the section (sections/BetweenYou.tsx) reads and draws. It knows only what the reader
// may read, which is never all of somebody's work, so nothing here says that it is.
import { addressParts } from "@mini/types";
import { dueText, isDay, isOverdue } from "./projects";
import type { NamedPlace } from "./teamItems";
import type { MeWorkspace, OrgTask, Person } from "./types";
import { bare, plural } from "./util";

/** Rows before "Show all". */
export const BETWEEN_LIMIT = 5;
/** Projects named before "and 4 more projects". */
const NAMED = 3;

export type Gave = "you" | "them";
export const GAVE_WORDS: Record<Gave, string> = { you: "You gave this", them: "They gave you this" };

export interface BetweenRow {
  task: OrgTask;
  title: string;
  /** Its project, or the workspace whose own board it is on; empty when the portal did not say. */
  place: string;
  /** "Due tomorrow", "2 days overdue"; empty without a date that can be read. */
  due: string;
  late: boolean;
  /** Who handed it to the other of the two; absent when it came from elsewhere. */
  gave?: Gave;
}

const words = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
/** A person of this portal by address. A bot, or somebody on another portal with the same id, is not them. */
export const userOf = (address: unknown): string | null => {
  const p = addressParts(address);
  return p?.kind === "user" && p.host === null ? p.id : null;
};

/** The teammate's open tasks, and the reader's that the teammate gave: what is late first, then by due date, then undated. */
export function betweenTasks(tasks: readonly OrgTask[], meId: string, theirId: string, today: string): BetweenRow[] {
  const me = bare(meId), them = bare(theirId);
  if (!me || !them || me === them) return [];
  const rows = tasks.flatMap((task): BetweenRow[] => {
    const holder = userOf(task.assignee), by = userOf(task.assignedBy);
    if (task.done || !task.id || (holder !== them && !(holder === me && by === them))) return [];
    const dated = isDay(task.due);
    const gave: Gave | undefined = holder === me ? "them" : by === me ? "you" : undefined;
    return [{
      task, title: words(task.title) || "Untitled task", place: words(task.scope?.project?.name) || words(task.scope?.workspace?.name),
      due: dated ? dueText(task.due as string, today) : "", late: dated && isOverdue(task, today), ...(gave ? { gave } : {}),
    }];
  });
  // Days compare as text, so the most overdue comes first by itself.
  const at = (r: BetweenRow) => (r.due ? r.task.due as string : "~");
  return rows.sort((a, b) => (at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : 0) || a.title.localeCompare(b.title) || a.task.id.localeCompare(b.task.id));
}

/** "7 open, 2 overdue": how much there is in all, beside the title. */
export function betweenWords(rows: readonly BetweenRow[]): string {
  const late = rows.filter((r) => r.late).length;
  return [rows.length && `${rows.length} open`, late && `${late} overdue`].filter(Boolean).join(", ");
}

/**
 * The projects both are known to be in: a workspace's members are in all of its projects, and the directory says which
 * workspaces a person is a member of. Somebody added to a single project is not known here, and is left out. An admin sees
 * every workspace; one they have no part in themselves is not theirs to share.
 */
export function sharedProjects(workspaces: readonly MeWorkspace[], person: Pick<Person, "teams">): string[] {
  const theirs = new Set((person.teams ?? []).map((t) => bare(t.workspaceId)));
  return workspaces.filter((w) => theirs.has(bare(w.id)))
    .flatMap((w) => w.projects.filter((p) => w.role || p.role).map((p) => words(p.name)).filter(Boolean))
    .sort((a, b) => a.localeCompare(b));
}

/** "You are both in Launch and Search."; empty when no project is known. */
export function sharedWords(names: readonly string[]): string {
  const rest = names.length - NAMED;
  const parts = rest > 0 ? [...names.slice(0, NAMED), plural(rest, "more project")] : [...names];
  const last = parts.pop();
  if (!last) return "";
  return `You are both in ${parts.length ? `${parts.join(", ")} and ${last}` : last}.`;
}

/** The reader's workspaces and projects with those this teammate is known to be in first, so that a cut takes the others. */
export function pairPlaces(places: readonly NamedPlace[], person: Pick<Person, "teams">): NamedPlace[] {
  const theirs = new Set((person.teams ?? []).map((t) => bare(t.workspaceId)));
  const both = ({ place }: NamedPlace) => theirs.has(bare(place.kind === "project" ? place.workspaceId : place.id));
  return [...places.filter(both), ...places.filter((p) => !both(p))];
}
