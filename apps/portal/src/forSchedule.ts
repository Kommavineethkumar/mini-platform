// The days of the organisation's projects, for Schedule to show beside the person's events (`dates.items`,
// developer/dates-items.md): a project's target date, and the due dates of its open milestones. What is late is something for
// today. Finished and archived projects are left out, and closed milestones.
//
// Reads, GET only and with the person's own rights, in the organisation in front: their tree, one rollup for each workspace,
// and the milestones only of projects whose rollup says that one is open. An answer replaces the one before it and has no way
// to say "not all", so a read that fails fails the whole answer: Schedule then keeps what it had and says so.
// Pure apart from the reads passed in. A name goes along as one line of text; one that looks like a password or key does not.
import { DATES_LIMITS, type DateItem } from "@mini/sdk/dates";
import { keptLine } from "@mini/sdk/kept";
import { looksLikeSecret } from "./approvalCard";
import { dueText, isClosed, isoDay, isStatus } from "./projects";
import { day, detailsOf, idOf, isRecord, projectTree, PROJECT_READS, whole, WORKSPACE_READS, type ProjectReads } from "./projectsWidget";

/** Projects one answer asks for their milestones, the ones with the nearest milestone first, and how many at a time. */
export const MILESTONE_PROJECTS = 12;
const AT_ONCE = 4;
/** Room for both names of "Public launch · Spring launch" in one title. */
const MILESTONE_MAX = 70, PROJECT_MAX = 45;

/** GETs only. `null`: this person may not read that, or the portal does not have it. A real failure throws. */
export interface DateReads extends Pick<ProjectReads, "me" | "summaries" | "projects" | "summary"> { milestones(project: string): Promise<unknown> }

const unreadable = () => new Error("The portal gave an answer that could not be read.");
/** The rows of an answer. One without them is no answer, which is not the same as no dates. */
function rowsOf(raw: unknown, key: string): Record<string, unknown>[] {
  const v = isRecord(raw) ? raw[key] : raw;
  if (!Array.isArray(v)) throw unreadable();
  return v.filter(isRecord);
}
function named(v: unknown, max: number, otherwise: string): string {
  const t = keptLine(v, 300);
  if (!t || looksLikeSecret(t)) return otherwise;
  return t.length > max ? `${keptLine(t, max - 1)}…` : t;
}

/** What a rollup says of one project, or its own fields alone from a portal without rollups. */
interface Plan { closed: boolean; target: string | null; /** No task is left open. */ allDone: boolean; /** A milestone is open. */ open: boolean; next: string | null }

function addPlan(raw: unknown, to: Map<string, Plan>): void {
  const p = isRecord(raw) && isRecord(raw.project) ? raw.project : null, id = idOf(p?.id);
  if (!isRecord(raw) || !p || !id) return;
  const { status, targetDate } = detailsOf(p, id), t = isRecord(raw.tasks) ? raw.tasks : {}, m = isRecord(raw.milestones) ? raw.milestones : {};
  to.set(id, { closed: isStatus(status) && isClosed({ status }), target: targetDate ?? null, allDone: t.open === 0, open: whole(m.open) && m.open > 0, next: day(m.nextDue) });
}

/** The dates of the organisation `org`, not yet cut to a range. */
export async function datesOfProjects(org: string, read: DateReads, now = Date.now()): Promise<DateItem[]> {
  const me = await read.me();
  rowsOf(me, "orgs");
  const workspaces = (projectTree(me, org)?.workspaces ?? []).slice(0, WORKSPACE_READS), plans = new Map<string, Plan>();
  const refused = (await Promise.all(workspaces.map(async (w) => {
    const sums = await read.summaries(w.id);
    if (sums !== null) { for (const s of rowsOf(sums, "projects")) addPlan(s, plans); return []; }
    const plain = await read.projects(w.id);
    if (plain === null) return w.projects.map((p) => p.id);
    for (const project of rowsOf(plain, "projects")) addPlan({ project }, plans);
    return [];
  }))).flat();
  // Someone who is only on a project may not list its workspace, but may read that project.
  await Promise.all(refused.slice(0, PROJECT_READS).map(async (id) => {
    const one = await read.summary(id);
    if (one !== null && !(isRecord(one) && isRecord(one.summary))) throw unreadable();
    addPlan(isRecord(one) ? one.summary : null, plans);
  }));

  const today = isoDay(new Date(now));
  const going = workspaces.flatMap((w) => w.projects).flatMap((p) => { const plan = plans.get(p.id); return plan && !plan.closed ? [{ id: p.id, name: p.name, ...plan }] : []; });
  const put = (id: string, title: string, due: string, open: Record<string, string>, what?: string): DateItem => {
    const late = due < today, detail = [what, late && dueText(due, today)].filter(Boolean).join(", ");
    return { id: `${id}/${due}`, title, day: late ? today : due, ...(detail ? { detail } : {}), open: { view: "main", params: { section: "projects", ...open } } };
  };
  // A target date that passed with nothing left to do is history, as on the Projects page.
  const targets = going.flatMap((p) => (p.target && !(p.target < today && p.allDone)
    ? [put(`target/${p.id}`, `${named(p.name, DATES_LIMITS.title - 20, "A project")}: target date`, p.target, { project: p.id })] : []));

  const asked = going.filter((p) => p.open).sort((a, b) => (a.next ?? "9999-12-31").localeCompare(b.next ?? "9999-12-31")).slice(0, MILESTONE_PROJECTS);
  const milestones: DateItem[] = [];
  for (let i = 0; i < asked.length; i += AT_ONCE) {
    milestones.push(...(await Promise.all(asked.slice(i, i + AT_ONCE).map(async (p) => {
      const raw = await read.milestones(p.id);
      return raw === null ? [] : rowsOf(raw, "milestones").flatMap((m): DateItem[] => {
        const id = idOf(m.id), due = day(m.dueDate);
        return id && due && m.status !== "closed"
          ? [put(`milestone/${id}`, `${named(m.title, MILESTONE_MAX, "Milestone")} · ${named(p.name, PROJECT_MAX, "A project")}`, due, { project: p.id, milestone: id }, "Milestone")] : [];
      });
    }))).flat());
  }
  return [...targets, ...milestones];
}
