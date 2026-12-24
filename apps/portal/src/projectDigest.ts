// "Write it up…" on a project's Home: what is late, blocked, next, waiting and finished lately, as short Markdown lists. It becomes an
// agenda in the person's own notes (`create.note`) or goes with a question to the Agent (`ask.agent`), by their own press.
//
// Pure, unit-tested in projectDigest.test.ts. The titles and names in it are teammates' words: `inLine` keeps them words in a note.
// A part that could not be read is named, so that a short list is never taken for the whole of it.
import type { IntentDataMap } from "@mini/types";
import { withWords } from "@mini/types/discussionIndex";
import { groupOf, plainLine } from "./gaveOut";
import { plain } from "./kept";
import { ofProject, reviewNeedsMe } from "./projectHome";
import { addDays, isBotTask, isClosed, isDay, isMine, isOverdue, milestoneOverdue, type ProjectRow } from "./projects";
import { isWith, itemWords, type TeamItem } from "./teamItems";
import type { Milestone, OrgTask } from "./types";
import { TITLE_BYTES, USE_MAX, cutLines, head, holdsSecret } from "./useShared";
import { bare } from "./util";

const DAY = 86_400_000;
/** Lines under each heading before "and 5 more". */
export const LINES_MAX = 8;
/** Dates this many days ahead are next, and what was finished this many days ago is still news. */
export const NEXT_DAYS = 14;
export const FINISHED_DAYS = 7;
const TITLE_MAX = 120, NAME_MAX = 60;
/** What `placeOf` (place.ts) takes for an id: a way back that would open nothing is left out. */
const ID = /^[A-Za-z0-9_-]{1,100}$/;

export interface DigestInput {
  project: Pick<ProjectRow, "projectId" | "name" | "status" | "targetDate" | "manages">;
  /** Null for a part that could not be read. */
  tasks: readonly OrgTask[] | null;
  milestones: readonly Milestone[] | null;
  /** What the team discusses here. `failed`: some of it could not be read. */
  talk: { items: readonly TeamItem[]; failed: boolean };
  today: string;
  now: number;
}

/**
 * Someone's words inside a line of Markdown, so that they start no heading, list or quote, make no link, picture, code or #tag, and
 * strike nothing out. Notes shows a backslash as a backslash and links what follows it all the same, so the marks themselves go or
 * become ones that only look alike; an address is left to read without its "https://".
 */
export function inLine(text: unknown, max = TITLE_MAX): string {
  const said = plain(plainLine(typeof text === "string" ? text : "", () => undefined), max);
  return said
    .replace(/[[\]<>`]/g, (c) => ({ "[": "(", "]": ")", "<": "‹", ">": "›" })[c] ?? "'")
    .replace(/\b[a-z][a-z0-9+.-]*:\/\//gi, "").replace(/:\/\//g, ":").replace(/\bwww\./gi, "")
    .replace(/~{2,}/g, "~")
    .replace(/(^|[^\w&/])#+(?=[a-z])/gi, "$1")
    .replace(/^(?:[-+*#=|]+(?:\s+|$))+/, "").trim();
}

/** "24 Dec", with the year when it is another one. */
export function dayWords(day: string, today: string): string {
  return new Date(`${day}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) });
}

/** `blocked` is the portal's own word on it; an older one sends only what the task waits on. A column called Blocked says it too. */
const isBlocked = (t: OrgTask) => (typeof t.blocked === "boolean" ? t.blocked : !!t.blockedBy?.length) || /^\s*blocked\s*$/i.test(t.columnName ?? "");

/** One line, made only when it is among those that are shown. */
interface Line { day?: string; mine?: boolean; say: () => string }
const byDay = (a: Line, b: Line) => (a.day ?? "9999").localeCompare(b.day ?? "9999");

/** The lists as Markdown. `me`: whose question it is, who then reads as "you"; an agenda is read by several people and names everyone. */
function listed(input: DigestInput, me: string): { text: string; raw: string[] } {
  const { project, today, now } = input, pid = bare(project.projectId), raw: string[] = [];
  const say = (text: unknown, max?: number) => { if (typeof text === "string") raw.push(text); return inLine(text, max); };
  const due = (day: string) => `${day < today ? "was due" : "due"} ${dayWords(day, today)}`;
  const nameOf = (t: OrgTask) => {
    const who = isMine(t, me) ? "you" : say(t.assigneeLabel, NAME_MAX);
    return `${say(t.title) || "Untitled task"}${who ? ` (${who}${isBotTask(t) ? ", bot" : ""})` : ""}`;
  };
  const milestoneOf = (m: Milestone) => `Milestone ${say(m.title) || "without a name"}`;

  // A due day that is not a real one is read as none.
  const tasks = ofProject(input.tasks ?? [], pid).map((t) => (t.due && !isDay(t.due) ? { ...t, due: null } : t)), open = tasks.filter((t) => !t.done);
  const milestones = (input.milestones ?? []).filter((m) => !m.projectId || bare(m.projectId) === pid).map((m) => (m.dueDate && !isDay(m.dueDate) ? { ...m, dueDate: null } : m));
  const target = !isClosed(project) && isDay(project.targetDate) ? project.targetDate : null;
  const soon = (day: string | null | undefined): day is string => !!day && day >= today && day <= addDays(today, NEXT_DAYS);
  const lately = (at: number | undefined) => typeof at === "number" && at > now - FINISHED_DAYS * DAY;
  const newest = (a: { updatedAt?: number }, b: { updatedAt?: number }) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0);

  const blocked = open.filter(isBlocked), late = open.filter((t) => isOverdue(t, today) && !isBlocked(t));
  const sections: [string, Line[]][] = [
    ["Late", [
      ...(target && target < today ? [{ day: target, say: () => `Target date, was ${dayWords(target, today)}` }] : []),
      ...milestones.filter((m) => milestoneOverdue(m, today)).map((m) => ({ day: m.dueDate ?? "", say: () => `${milestoneOf(m)}, ${due(m.dueDate ?? "")}` })),
      ...late.map((t) => ({ day: t.due ?? "", say: () => `${nameOf(t)}, ${due(t.due ?? "")}` })),
    ].sort(byDay)],
    ["Blocked", blocked.map((t): Line => ({ ...(t.due ? { day: t.due } : {}), say: () => `${nameOf(t)}${t.due ? `, ${due(t.due)}` : ""}` })).sort(byDay)],
    ["Next dates", [
      ...(soon(target) ? [{ day: target, say: () => `Target date, ${dayWords(target, today)}` }] : []),
      ...milestones.filter((m) => m.status !== "closed" && soon(m.dueDate)).map((m) => ({ day: m.dueDate ?? "", say: () => `${milestoneOf(m)}, ${due(m.dueDate ?? "")}` })),
    ].sort(byDay)],
    ["Waiting on an answer", [
      ...input.talk.items.filter((i) => i.with || (i.talk && !i.talk.resolved && i.talk.count > 0)).map((i): Line => ({ mine: isWith(i, me), say: () => {
        const words = i.with ? withWords(i.with, me || undefined) : itemWords({ ...i, kept: undefined } as TeamItem, me);
        return `${say(i.title) || "Untitled"}, ${say(`${words.slice(0, 1).toLowerCase()}${words.slice(1)}`)}`;
      } })),
      // Work back for a look waits on somebody's answer as much as a comment does.
      ...open.filter((t) => groupOf(t) === "review").map((t): Line => {
        const kind = t.approvalStatus === "pending" ? "approval" as const : "review" as const, mine = !!me && reviewNeedsMe(t, kind, me, project.manages);
        return { mine, say: () => `${nameOf(t)}, waiting for ${kind}${mine ? ", needs you" : ""}` };
      }),
    ].sort((a, b) => Number(!!b.mine) - Number(!!a.mine))],
    [`Finished in the last ${FINISHED_DAYS} days`, [
      ...milestones.filter((m) => m.status === "closed" && lately(m.updatedAt)).sort(newest).map((m) => ({ say: () => `${milestoneOf(m)} closed` })),
      ...tasks.filter((t) => t.done && lately(t.updatedAt)).sort(newest).map((t) => ({ say: () => nameOf(t) })),
    ]],
  ];
  const unread = [
    !input.tasks && "Tasks could not be read.",
    !input.milestones && "Milestone dates could not be read.",
    input.talk.failed && (input.talk.items.length ? "Some discussions could not be read." : "Discussions could not be read."),
  ].filter(Boolean).join(" ");
  const parts = sections.filter(([, lines]) => lines.length > 0).map(([title, lines]) => [
    `## ${title}`, "",
    ...lines.slice(0, LINES_MAX).map((l) => `- ${l.say()}`),
    ...(lines.length > LINES_MAX ? [`- and ${lines.length - LINES_MAX} more`] : []),
  ].join("\n"));
  const none = parts.length || unread ? "" : "Nothing is recorded as late, blocked, due soon, waiting or finished lately.";
  return { text: [unread, none, ...parts].filter(Boolean).join("\n\n"), raw };
}

/** Looked for in the words as they were written too: `inLine` may take the mark that gives a password away. */
export const mayGo = (d: { text: string; raw: string[] }, name = "") => ![name, d.text, ...d.raw].some(holdsSecret);

export type Given<K extends keyof IntentDataMap> = { intent: K; data: IntentDataMap[K] };
/** Ids only: the note, or the question, can lead back to the project. */
function backTo(project: DigestInput["project"]) {
  const id = bare(project.projectId);
  return ID.test(id) ? { back: { view: "main", params: { section: "projects", project: id } } } : {};
}

/** The agenda as a new note, "Spring launch, 24 Dec", with room for what is decided. Null when something in it seems to be a password or a key. */
export function agendaNote(input: DigestInput): Given<"create.note"> | null {
  const { project, today } = input, d = listed(input, "");
  if (!mayGo(d, project.name)) return null;
  return { intent: "create.note", data: {
    title: head(`${inLine(project.name) || "Project"}, ${dayWords(today, today)}`, TITLE_BYTES),
    text: `${d.text}\n\n## Decisions\n\n- `, ...backTo(project),
  } };
}

/** The same lists with a question for the Agent. It arrives as a question that is not sent, and teammates' words ride along as an attachment. */
export function catchUpAsk(input: DigestInput, meId: string): Given<"ask.agent"> | null {
  const { project, today } = input, d = listed(input, bare(meId)), name = plain(project.name, 80);
  if (!mayGo(d, project.name)) return null;
  return { intent: "ask.agent", data: {
    prompt: `Catch me up on ${name || "this project"}: what changed, what is late, and what needs me? Use the attached lists, in which "you" is me.`,
    attachments: [{ kind: "text", title: plain(`${name || "Project"}, ${dayWords(today, today)}`, 100), text: cutLines(d.text, USE_MAX.agent) }], ...backTo(project),
  } };
}
