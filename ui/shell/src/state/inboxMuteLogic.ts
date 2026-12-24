// Muting in the inbox, as pure functions (no signals, no fetch): what can be muted, what a mute keeps back, and how the list of
// mutes is read from the core settings. `inboxMutes.ts` keeps the list.
//
// One rule: a mute keeps back mentions and news about the thing or the place that was muted. What is given to the person (a task,
// a hand-over, something to review, a teammate asking to share an app) always comes through, so muting never hides work that waits
// on them. What is kept back stays unread on the Portal, is listed under Muted, and is back in the list when the mute ends.
import { isAppNotification, type ContextsTree } from "@mini/types";
import { bare, isCanvasChat, isDiscussion, noteTitle, waitsOnMe, type InboxItem, type InboxNote, type NoteWords } from "./inboxLogic";

/** The core setting the list is kept in, for this person on this computer. */
export const MUTES_KEY = "inbox.mutes";
/** The most mutes kept: the oldest go first. */
export const MUTES_MAX = 200;
const TITLE_MAX = 200;

const KINDS = ["task", "conversation", "project", "workspace"] as const;
export interface Mute {
  account: string;
  org: string;
  kind: (typeof KINDS)[number];
  /** The id of the task, conversation, project or workspace. */
  id: string;
  /** What it was called when it was muted, for the list. */
  title: string;
  at: number;
  /** Where a task or conversation is, so its name is let go of with the place. A mute kept before this has none. */
  in?: { workspace: string; project?: string };
}

export const muteKey = (m: Pick<Mute, "account" | "org" | "kind" | "id">): string => JSON.stringify([m.account, bare(m.org), m.kind, bare(m.id)]);

const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() && v.length <= max ? v : null);
/** The stored list, with anything that is not a mute left out, newest first and each thing once. */
export function parseMutes(raw: unknown): Mute[] {
  if (!Array.isArray(raw)) return [];
  const out = new Map<string, Mute>();
  for (const r of raw as Partial<Record<keyof Mute, unknown>>[]) {
    const account = text(r?.account, 200), org = text(r?.org, 200), id = text(r?.id, 200), title = text(r?.title, TITLE_MAX);
    const kind = KINDS.find((k) => k === r?.kind);
    if (!account || !org || !id || !title || !kind || typeof r.at !== "number" || !Number.isFinite(r.at)) continue;
    const at = r.in as { workspace?: unknown; project?: unknown } | undefined, workspace = text(at?.workspace, 200), project = text(at?.project, 200);
    const m: Mute = { account, org, kind, id, title, at: r.at, ...(workspace ? { in: { workspace, ...(project ? { project } : {}) } } : {}) }, k = muteKey(m);
    if ((out.get(k)?.at ?? Number.NEGATIVE_INFINITY) < m.at) out.set(k, m);
  }
  return [...out.values()].sort((a, b) => b.at - a.at).slice(0, MUTES_MAX);
}

export const withMute = (mutes: readonly Mute[], m: Mute): Mute[] => parseMutes([m, ...mutes.filter((x) => muteKey(x) !== muteKey(m))]);
export const withoutMute = (mutes: readonly Mute[], key: string): Mute[] => mutes.filter((m) => muteKey(m) !== key);

/** The conversation or task a notification is about, as something to mute. An app is not: it says one thing, once. */
export function thingOf(it: InboxItem, words?: NoteWords, at = 0): Mute | null {
  const n = it.note;
  if (isAppNotification(n)) return null;
  // A direct message has no name of its own: say whose it is.
  const title = n.kind === "message" && !n.title?.trim() && n.sender ? `Messages with ${n.sender}` : noteTitle(it, words);
  const place = n.workspaceId ? { in: { workspace: bare(n.workspaceId), ...(n.projectId ? { project: bare(n.projectId) } : {}) } } : {};
  return { account: it.account, org: it.org, title: title.slice(0, TITLE_MAX), at, ...place, ...(n.kind === "message" ? { kind: "conversation" as const, id: n.conversationId } : { kind: "task" as const, id: n.taskId }) };
}

/** The place it happened in: the project, else the workspace. Null for a direct message, and for a place this person no longer sees. */
export function placeOf(tree: ContextsTree | null, it: InboxItem, at = 0): Mute | null {
  const { workspaceId, projectId } = it.note;
  if (!workspaceId) return null;
  const org = tree?.accounts.find((a) => a.id === it.account)?.orgs.find((o) => bare(o.id) === bare(it.org));
  const ws = org?.workspaces.find((w) => bare(w.id) === bare(workspaceId));
  const found = projectId ? ws?.projects.find((p) => bare(p.id) === bare(projectId)) : ws;
  return found ? { account: it.account, org: it.org, kind: projectId ? "project" : "workspace", id: bare(found.id), title: found.name.slice(0, TITLE_MAX), at } : null;
}

/** Does this person still see where a notification comes from? Yes for one that is in no workspace. */
export const inSight = (tree: ContextsTree | null, it: InboxItem): boolean => !it.note.workspaceId || placeOf(tree, it) !== null;
/** Does this person still see what a mute is about? One of theirs from a place they left keeps nothing back, and its name is not shown. */
export function muteInSight(tree: ContextsTree | null, m: Mute): boolean {
  const all = tree?.accounts.find((a) => a.id === m.account)?.orgs.find((o) => bare(o.id) === bare(m.org))?.workspaces ?? [];
  if (m.kind === "project") return all.some((w) => w.projects.some((p) => bare(p.id) === bare(m.id)));
  const at = m.kind === "workspace" ? { workspace: m.id, project: undefined } : m.in;
  return !at || all.some((w) => bare(w.id) === bare(at.workspace) && (!at.project || w.projects.some((p) => bare(p.id) === bare(at.project as string))));
}

/** The keys of the mutes that would cover a notification, the narrowest first. A workspace covers its projects. */
function coveredBy(it: InboxItem): string[] {
  const { account, org, note: n } = it, key = (kind: Mute["kind"], id: string | null | undefined) => (id ? [muteKey({ account, org, kind, id })] : []);
  return [...(isAppNotification(n) ? [] : n.kind === "message" ? key("conversation", n.conversationId) : key("task", n.taskId)), ...key("project", n.projectId), ...key("workspace", n.workspaceId)];
}

/** The rows with what is muted taken out, and what was taken out by the mute that did it. Only unread rows are kept back: what was read is history. */
export function keepBack(items: readonly InboxItem[], mutes: readonly Mute[], me: (account: string) => string | undefined): { heard: InboxItem[]; held: Map<string, InboxItem[]> } {
  const held = new Map<string, InboxItem[]>();
  if (!mutes.length) return { heard: [...items], held };
  const on = new Set(mutes.map(muteKey));
  const heard = items.filter((it) => {
    if (it.note.readAt !== null || waitsOnMe(it.note, me(it.account))) return true;
    const by = coveredBy(it).find((k) => on.has(k));
    if (by === undefined) return true;
    held.set(by, [...(held.get(by) ?? []), it]);
    return false;
  });
  return { heard, held };
}

/** What a thing is, in the menu's words. */
export function thingWords(n: InboxNote): string {
  return n.kind !== "message" ? "this task" : isDiscussion(n) ? "this item" : isCanvasChat(n) ? "this chat" : "this conversation";
}

/** How much a mute kept back: "Nothing new", "1 update", "4 updates". */
export const heldWords = (n: number): string => (n === 0 ? "Nothing new" : n === 1 ? "1 update" : `${n} updates`);
/** A name on a line of its own: "a discussion in Canvas" and "the note “Launch plan”" start a line there. */
export const listed = (title: string): string => (/^(?:an?|the) /.test(title) ? `${title[0].toUpperCase()}${title.slice(1)}` : title);
