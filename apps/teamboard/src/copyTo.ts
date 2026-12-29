// "Copy to another board…" on a task: where a copy may go, what goes in it, and the words. Pure; CopyDialog.tsx asks and useCopyTo.ts does.
//
// Where: a team's board of the same account and organisation, or, from a personal board, any organisation's. That is the rule
// `places.take` has for words (CONTRACT § 5). Nothing here offers a personal board to a team's task: a personal board is kept in its
// own workspace, which no other can write, and nothing of an organisation's is kept in the store that follows the person.
// What: the title, and the notes, steps and date the person leaves ticked. Nothing else is ever read into a copy.
import { capabilitiesFor, effectiveRole, rolesInPlace } from "@mini/types";
import type { Context } from "@mini/types";
import { withoutAsked } from "@mini/briefs/handover";
import { taskLinkTitle } from "@mini/sdk/taskLink";
import { bare, inOrganisation, isEmptyValue } from "./core";
import type { BoardData, Ctx, Task } from "./core";
import { contextOf, isRecord, named, onThisBoard, placeKey } from "./everywhere";
import type { Named, Place } from "./everywhere";
import type { NewTask } from "./portal";
import { BOARD, readPrivateBack } from "./privateWork";
import type { PrivateWork } from "./privateWork";
import { stepsOf } from "./steps";

type TeamPlace = Extract<Place, { kind: "org" }>;
/** One board: a project's, or (`project` null) the workspace's own. */
export interface Target { key: string; place: TeamPlace; project: Named | null; name: string }
export interface Tree { me: string; targets: Target[] }

const MAX = 500;
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.slice(0, MAX).filter(isRecord) : []);
const role = (v: Record<string, unknown>): string | undefined => (typeof v.role === "string" ? v.role : undefined);
const keyOf = (account: string, org: string, workspace: string, project: string | undefined): string => `${placeKey(account, org, workspace)}|${bare(project)}`;

/** Whether a task of the board the person is on may be copied to `to`. Asked when the list is made, and again on the press. */
export const mayCopy = (from: Ctx, to: Pick<Target, "place">): boolean =>
  !inOrganisation(from) || (to.place.account === from.account && bare(to.place.org.id) === bare(from.org));

/** The boards one account may add a task to, from the portal's `GET /me`. Null when the answer is not one. */
export function targetsOf(raw: unknown, account: string, from: Ctx): Tree | null {
  if (!isRecord(raw) || !isRecord(raw.user) || typeof raw.user.id !== "string" || !raw.user.id || !Array.isArray(raw.orgs)) return null;
  const targets = new Map<string, Target>();
  for (const o of list(raw.orgs)) {
    const org = named(o, "Organisation");
    if (!org || !bare(org.id)) continue;
    for (const w of list(o.workspaces)) {
      const at = named(w, "Workspace");
      if (!at || !bare(at.id)) continue;
      const projects = list(w.projects).flatMap((p) => { const n = named(p, "Project"); return n && bare(n.id) ? [{ ...n, role: role(p), sharedFrom: typeof p.sharedFrom === "string" ? p.sharedFrom : undefined }] : []; });
      const place: TeamPlace = { key: placeKey(account, org.id, at.id), kind: "org", ...at, account, org, projects: projects.map(({ id, name }) => ({ id, name })) };
      const add = (project: Named | null, kind: "workspace" | "project", own?: Parameters<typeof rolesInPlace>[2]) => {
        const t: Target = { key: keyOf(account, org.id, at.id, project?.id), place, project, name: project?.name ?? at.name };
        if (capabilitiesFor(effectiveRole(rolesInPlace(role(o), role(w), own), kind), kind).canWrite && mayCopy(from, t) && !onThisBoard(t, from)) targets.set(t.key, t);
      };
      add(null, "workspace");
      for (const { role: own, sharedFrom, ...p } of projects) add(p, "project", { role: own, sharedFrom });
    }
  }
  return { me: raw.user.id, targets: [...targets.values()] };
}

/** With more boards than this there is a field to find one. */
export const FIND_FROM = 7;
/** The boards whose names hold every word typed. */
export function findTargets(targets: readonly Target[], typed: string): Target[] {
  const words = typed.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return targets.filter((t) => { const all = [t.name, t.place.name, t.place.org.name].join(" ").toLocaleLowerCase(); return words.every((w) => all.includes(w)); });
}

export interface Group { key: string; label: string; targets: Target[] }
/** By workspace, the one the person is in first. From a personal board the organisation is always said. */
export function groupTargets(targets: readonly Target[], from: Ctx): Group[] {
  const team = inOrganisation(from), here = team ? placeKey(from.account ?? "", from.org ?? "", from.workspace) : "";
  const out = new Map<string, Group>();
  for (const t of targets) {
    const { key, name, org } = t.place, g = out.get(key) ?? { key, label: team || name === org.name ? name : `${name}, ${org.name}`, targets: [] };
    g.targets.push(t);
    out.set(key, g);
  }
  return [...out.values()].sort((a, b) => Number(b.key === here) - Number(a.key === here));
}

/** Who will read the copy. */
export const seenBy = (t: Target, from: Ctx): string => `Everyone in ${t.name}${inOrganisation(from) || t.place.org.name === t.name ? "" : ` at ${t.place.org.name}`} sees it.`;

// ---------------------------------------------------------------- what goes

/** Notes taken apart: the words, and the steps with what stands under each. That it was asked for with a form stays with the first one. */
export interface Parts { words: string; steps: string; count: number; done: number }
export function partsOf(all: string): Parts {
  const notes = withoutAsked(all);
  const steps = stepsOf(notes), blocks: string[] = [];
  let words = "", at = 0;
  for (const s of steps) {
    if (s.parent >= 0 || s.start < at) continue;
    words += notes.slice(at, s.start);
    blocks.push(notes.slice(s.start, s.blockEnd));
    at = s.blockEnd;
  }
  words += notes.slice(at);
  return { words: steps.length ? words.replace(/\r\n/g, "\n").replace(/\n[ \t]*(?:\n[ \t]*)+\n/g, "\n\n").trim() : words.trim() ? words : "",
    steps: blocks.join("\n"), count: steps.length, done: steps.filter((s) => s.done).length };
}

export interface Picks { notes: boolean; steps: boolean; due: boolean }
/** Everything goes unless the person says otherwise, but for a date that has passed: it would be late the moment it arrives. */
export const firstPicks = (task: Pick<Task, "due">, today: string): Picks => ({ notes: true, steps: true, due: !!task.due && task.due >= today });

/** The task to make. Steps keep their ticks: this is the same work somewhere else, not a new round of it. */
export function copyFor(task: Pick<Task, "title" | "notes" | "due">, picks: Picks): NewTask {
  const p = partsOf(task.notes), whole = withoutAsked(task.notes);
  const notes = picks.notes && picks.steps ? (whole.trim() ? whole : "") : picks.notes ? p.words : picks.steps ? p.steps : "";
  return { title: task.title, ...(notes ? { notes } : {}), ...(picks.due && task.due ? { due: task.due } : {}) };
}

const joined = (xs: readonly string[]): string => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
/** What the task has that a copy never takes, in one line; empty when there is nothing. */
export function staysWords(task: Task, linked: number): string {
  const left = [
    task.commentCount > 0 ? (task.commentCount === 1 ? "1 comment" : `${task.commentCount} comments`) : "",
    task.assignee || task.assigneeLabel ? "who has it" : "",
    task.labels.length ? "labels" : "",
    task.milestoneId ? "its milestone" : "",
    Object.values(task.fields ?? {}).some((v) => !isEmptyValue(v)) || task.risk ? "other fields" : "",
    task.blockedBy?.length ? "what it waits for" : "",
    linked > 0 ? "linked work" : "",
  ].filter(Boolean);
  return left.length ? `Stays here: ${joined(left)}.` : "";
}

// ---------------------------------------------------------------- the other board

/** The board as it was just read, when it is the one that was asked for and can be used; else null. */
export function readTarget(raw: unknown, t: Target): BoardData | null {
  if (!isRecord(raw) || !isRecord(raw.board) || !isRecord(raw.can) || !Array.isArray(raw.tasks)) return null;
  const { workspaceId, projectId } = raw.board;
  if (bare(typeof workspaceId === "string" ? workspaceId : "") !== bare(t.place.id) || bare(typeof projectId === "string" ? projectId : "") !== bare(t.project?.id)) return null;
  return { ...raw, tasks: raw.tasks.filter(isRecord), people: Array.isArray(raw.people) ? raw.people.filter(isRecord) : [] } as unknown as BoardData;
}

const codeOf = (e: unknown): unknown => (e as { code?: unknown } | null)?.code;
/** Why a board could not be used, when it is the board and not the connection. */
export function shutWords(e: unknown, name: string): string | null {
  if (codeOf(e) === "not_found") return `${name} is gone, or you can no longer open it. Pick another board.`;
  return codeOf(e) === "forbidden" ? cannotAdd(name) : null;
}
export const cannotAdd = (name: string): string => `You cannot add tasks to ${name}. Pick another board, or ask someone who manages it.`;

/** A copy that was sent and never answered, on the board as it is now. */
export const foundCopy = (tasks: readonly Task[], sent: { title: string; before: ReadonlySet<string> }, me: string): Task | undefined =>
  tasks.find((t) => !sent.before.has(t.id) && t.title === sent.title && t.createdBy?.id === me);

// ---------------------------------------------------------------- the two know each other

export const targetContext = (t: Target): Context => contextOf(t);

/** The board the person is on, as a link can name it. Null for a personal one: that never goes on a team's task. */
const boardAt = (c: Context): Record<string, string> | null =>
  (c.account && c.org ? { account: c.account, org: bare(c.org), workspace: bare(c.workspace), ...(c.project ? { project: bare(c.project) } : {}) } : null);

/**
 * "Copied to Website: Fix the header", a link only this person sees (privateWork.ts), or null when the board cannot be named. Teammates
 * are told nothing: people of one board may not be able to open the other, or know that it is there.
 */
export function copyLink(way: "to" | "from", board: { name: string; context: Context }, task: Pick<Task, "id" | "title">): PrivateWork | null {
  const at = boardAt(board.context), back = at && readPrivateBack(BOARD, { view: "main", params: { task: task.id, ...at } });
  const title = taskLinkTitle(`Copied ${way} ${board.name}: ${task.title}`);
  return back && title ? { app: BOARD, title, back } : null;
}

/** The boards this task was copied to before, by their key, as its links say. */
export function copiedBefore(links: readonly object[]): ReadonlySet<string> {
  return new Set(links.flatMap((l) => {
    const w = l as Partial<PrivateWork>, p = w.back?.params;
    return w.app === BOARD && p && w.title?.startsWith("Copied to ") ? [keyOf(String(p.account), String(p.org), String(p.workspace), p.project === undefined ? undefined : String(p.project))] : [];
  }));
}
