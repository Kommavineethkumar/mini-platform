// "Write up these projects…" on the Projects page: how each project stands, as one short Markdown list. It becomes a status note in the
// person's own notes (`create.note`) or goes with a question to the Agent (`ask.agent`), by their own press.
//
// Pure, unit-tested in portfolioDigest.test.ts. It says only what the page holds, for the projects the page shows, and it names what
// the page could not read. Names and check-ins in it are teammates' words: `inLine` (projectDigest.ts) keeps them words in a note.
import { dayWords, inLine, mayGo, type Given } from "./projectDigest";
import { HEALTH_LABEL, STATUS_LABEL, addDays, isClosed, isDay, isoDay, needsAttention, type ProjectRow, type RowScope } from "./projects";
import type { OrgTask, ProjectUpdate } from "./types";
import { TITLE_BYTES, USE_MAX, cutLines, head } from "./useShared";
import { bare, plural } from "./util";

/** Projects written out before "and 5 more". Those that need attention come first, so they are the last to be cut. */
export const PROJECTS_MAX = 40;
const NAME_MAX = 80, WHERE_MAX = 60, SAID_MAX = 120;

export interface PortfolioInput {
  /** The rows the page shows, in its order. */
  rows: readonly ProjectRow[];
  /** What narrows the page now. `workspace`: the name of the one picked. */
  filter: { scope: RowScope; q: string; workspace?: string | undefined };
  /** The person has more than one workspace, so a project says which one it is in. */
  manyWorkspaces: boolean;
  /** Null when they could not be read. `stale`: these are from before a read that failed. */
  tasks: readonly OrgTask[] | null;
  stale?: boolean;
  /** Ids of the workspaces whose project details, or whose rollups (check-ins, milestones), could not be read. */
  unread: { details: readonly string[]; rollups: readonly string[] };
  today: string;
}

/** Finished and archived projects stay out of a status note, unless the person searched for them or nothing else is shown. */
export function toWrite(rows: readonly ProjectRow[], q: string): readonly ProjectRow[] {
  const live = rows.filter((r) => !isClosed(r));
  return q.trim() || !live.length ? rows : live;
}

/** "6 projects and 1 workspace board" */
export function countWords(rows: readonly Pick<ProjectRow, "kind">[]): string {
  const projects = rows.filter((r) => r.kind === "project").length, boards = rows.length - projects;
  return [projects && plural(projects, "project"), boards && plural(boards, "workspace board")].filter(Boolean).join(" and ") || "0 projects";
}

/** The first line of a check-in that says something: its title, or the first line under a heading like "What moved". */
function firstWords(u: ProjectUpdate): string {
  if (typeof u.title === "string" && u.title.trim()) return u.title;
  const lines = String(u.body ?? "").split(/\r?\n/).filter((l) => l.trim()), [first = "", second = ""] = lines;
  const bullet = /^\s*[-*+]\s/, heading = /^\s*#/.test(first) || (!bullet.test(first) && bullet.test(second));
  return heading && second ? second : first;
}

/** The earliest open due day from today on, by row key: a row itself knows only the earliest, which may be long past. */
function nextDues(tasks: readonly OrgTask[] | null, today: string): Map<string, string> {
  const next = new Map<string, string>();
  for (const t of tasks ?? []) {
    if (t.done || !isDay(t.due) || t.due < today) continue;
    const key = bare(t.projectId) || `ws:${bare(t.workspaceId)}`, had = next.get(key);
    if (!had || t.due < had) next.set(key, t.due);
  }
  return next;
}

function written(input: PortfolioInput): { text: string; raw: string[] } {
  const { filter, today, unread } = input, raw: string[] = [];
  const say = (text: unknown, max: number) => { if (typeof text === "string") raw.push(text); return inLine(text, max); };
  const day = (d: string) => dayWords(d, today);
  const dues = nextDues(input.tasks, today);
  const counted = (r: ProjectRow) => r.countsFrom === "server" || !!input.tasks;

  /** Health in words and why, as the project's card says it: health worked out from tasks needs tasks that were read. */
  const standing = (r: ProjectRow): string => {
    if (isClosed(r)) return r.status ? STATUS_LABEL[r.status].toLowerCase() : "";
    const health = r.healthFrom !== "tasks" || (counted(r) && r.total > 0);
    return [
      // "At risk" as a status is said by the health.
      r.status && r.status !== "active" && r.status !== "at_risk" && STATUS_LABEL[r.status].toLowerCase(),
      health && HEALTH_LABEL[r.health].toLowerCase(),
      counted(r) && r.overdue > 0 && `${plural(r.overdue, "task")} overdue`,
      isDay(r.targetDate) && r.targetDate < today && `target date was ${day(r.targetDate)}`,
      isDay(r.nextMilestone) && r.nextMilestone < today && `milestone was due ${day(r.nextMilestone)}`,
    ].filter(Boolean).join(", ");
  };
  const next = (r: ProjectRow): string => {
    if (isClosed(r)) return "";
    const dates: [string | null | undefined, string][] = [[r.targetDate, "target date"], [r.nextMilestone, "next milestone"], [dues.get(r.key), "next task due"]];
    const [first] = dates.filter((d): d is [string, string] => isDay(d[0]) && d[0] >= today).sort((a, b) => a[0].localeCompare(b[0]));
    return first ? `${first[1]} ${day(first[0])}` : "";
  };
  const progress = (r: ProjectRow): string => (!counted(r) ? "" : r.total ? `${r.done} of ${r.total} done` : "no tasks yet");
  const checkin = (u: ProjectUpdate | null): string => {
    const words = u ? say(firstWords(u), SAID_MAX) : "";
    if (!u || !words) return "";
    const at = u.createdAt > 946_684_800_000 && u.createdAt < 8e15 ? isoDay(new Date(u.createdAt)) : "", by = say(u.author?.name, WHERE_MAX);
    return `Check-in${at && at <= addDays(today, 1) ? ` ${day(at)}` : ""}${by ? `, ${by}` : ""}: ${words}`;
  };
  const project = (r: ProjectRow): string => {
    // A star in the name would end the bold early.
    const name = (say(r.name, NAME_MAX) || "Untitled project").replace(/\*/g, "∗");
    const where = input.manyWorkspaces && !filter.workspace && r.kind === "project" ? say(r.workspaceName, WHERE_MAX) : "";
    const facts = [progress(r), next(r)].filter(Boolean).join(", "), stands = standing(r);
    return [
      `- **${name}**${where ? ` (${where})` : ""}${stands ? `: ${stands}` : ""}`,
      facts && `  - ${facts.replace(/^./, (c) => c.toUpperCase())}`,
      checkin(r.latestUpdate).replace(/^(?=.)/, "  - "),
    ].filter(Boolean).join("\n");
  };

  const rows = toWrite(input.rows, filter.q), one = rows.length === 1;
  const attention = rows.filter(needsAttention), rest = rows.filter((r) => !needsAttention(r)).sort((a, b) => Number(isClosed(a)) - Number(isClosed(b)));
  const more = rows.length - PROJECTS_MAX;
  const listed: [string, readonly ProjectRow[]][] = [["Needs attention", attention.slice(0, PROJECTS_MAX)], ["Everything else", rest.slice(0, Math.max(0, PROJECTS_MAX - attention.length))]];
  const lists = listed.filter(([, l]) => l.length > 0).map(([title, l], i, all) => [
    // One list of projects that are all right needs no heading over it.
    ...(attention.length ? [`## ${title}`, ""] : []), ...l.map(project),
    ...(more > 0 && i === all.length - 1 ? [`- and ${more} more`] : []),
  ].join("\n"));

  const scope: Record<RowScope, string> = { all: "", mine: " that you work on", attention: one ? " that needs attention" : " that need attention", overdue: " with overdue tasks" };
  const q = say(filter.q, WHERE_MAX), out = input.rows.filter((r) => !rows.includes(r));
  const about = `${countWords(rows)}${filter.workspace ? ` in ${say(filter.workspace, WHERE_MAX)}` : ""}${scope[filter.scope]}${q ? `, matching “${q}”` : ""}.`;
  const left = out.length ? `${plural(out.length, "finished or archived project")} left out.` : "";
  const missing = [
    !input.tasks && "Tasks could not be read, so some counts and dates are missing.",
    input.tasks && input.stale && "Tasks could not be read again, so counts may be out of date.",
    rows.some((r) => r.countsFrom !== "server" && unread.details.includes(r.workspaceId)) && "Some project details could not be read, so target dates and health may be missing.",
    rows.some((r) => r.kind === "project" && r.countsFrom !== "server" && unread.rollups.includes(r.workspaceId)) && "Some check-ins and milestone dates could not be read.",
  ].filter(Boolean).join(" ");
  return { text: [[about, left].filter(Boolean).join(" "), missing, ...lists].filter(Boolean).join("\n\n"), raw };
}

const titleOf = (today: string) => head(`Projects, ${dayWords(today, today)}`, TITLE_BYTES);
const BACK = { back: { view: "main", params: { section: "projects" } } };

/** The status note, "Projects, 24 Dec". Null when something in it seems to be a password or a key. */
export function statusNote(input: PortfolioInput): Given<"create.note"> | null {
  const d = written(input);
  return mayGo(d) ? { intent: "create.note", data: { title: titleOf(input.today), text: cutLines(d.text, USE_MAX.note), ...BACK } } : null;
}

/** The same note with a question for the Agent. It arrives as a question that is not sent, with teammates' words only in the attachment. */
export function summaryAsk(input: PortfolioInput): Given<"ask.agent"> | null {
  const d = written(input);
  return mayGo(d) ? { intent: "ask.agent", data: {
    prompt: "Sum up how my projects stand, from the attached status note: what needs attention first, what comes next, and what I should follow up on. Keep it short.",
    attachments: [{ kind: "text", title: titleOf(input.today), text: cutLines(d.text, USE_MAX.agent) }], ...BACK,
  } } : null;
}
