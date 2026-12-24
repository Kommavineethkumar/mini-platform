// "In your other organisations" on Portal's Home: how much waits on this person in the organisations that are not on show.
// Pure: which organisations to ask, what counts, and the words. The counting is whatNeedsMe's, so an organisation says here
// what its own Needs you lists; only numbers leave this module, never a title or a name of what was read.
import type { Conversation, OrgNotification } from "@mini/types";
import type { MeOrg, OrgTask } from "./types";
import { bare, plural } from "./util";
import { isWaiting, whatNeedsMe } from "./whatNeedsMe";

/** Organisations asked at most: each one is several reads. */
export const ELSEWHERE_ORGS = 6;
/** Rows before "Show all". */
export const ELSEWHERE_LIMIT = 5;

export interface OtherOrg { id: string; name: string; role: string }
/** What waits in one organisation. Each thing is counted once: a due task with a notice about it is a due task. */
export interface Waiting { approvals: number; due: number; messages: number; mention: number; handoff: number; review: number; work: number }

/** The organisations of this account that are not on show, in the order of the organisation menu. */
export function otherOrgs(orgs: readonly MeOrg[] | undefined, current: string): OtherOrg[] {
  const seen = new Set([bare(current)]);
  return (orgs ?? []).flatMap((o) => {
    const id = bare(o.id);
    if (!id || seen.has(id)) return [];
    seen.add(id);
    return [{ id, name: String(o.name ?? "").trim() || "Another organisation", role: String(o.role) }];
  });
}

export interface Found {
  tasks: readonly OrgTask[];
  notifications: readonly OrgNotification[];
  conversations: readonly Conversation[];
  /** Left out for someone who may not open Approvals there. */
  approvals?: number | undefined;
}

const readableNotice = (n: unknown): n is OrgNotification => {
  const r = n as { id?: unknown; kind?: unknown } | null | undefined;
  return typeof r?.id === "string" && typeof r.kind === "string";
};

export function waitingIn(found: Found, meId: string, today: string): Waiting {
  const w: Waiting = { approvals: 0, due: 0, messages: 0, mention: 0, handoff: 0, review: 0, work: 0 };
  const { items } = whatNeedsMe({ ...found, notifications: found.notifications.filter(readableNotice), meId, today });
  for (const it of items) {
    if (!isWaiting(it)) continue;
    if (it.type === "approvals") w.approvals += it.count;
    else if (it.type === "unread") w.messages += it.unread.count;
    else if ((it.type === "task" || it.type === "notice") && it.due) w.due++;
    else if (it.type === "notice") w[it.kind]++;
  }
  return w;
}

/** "2 tasks due, 3 unread messages, 1 mention", or "" when nothing waits. */
export function waitingWords(w: Waiting): string {
  const say = (n: number, one: string, many?: string) => (n > 0 ? [plural(n, one, many)] : []);
  return [
    ...say(w.approvals, "approval"),
    ...say(w.due, "task due", "tasks due"),
    ...say(w.messages, "unread message"),
    ...say(w.mention, "mention"),
    ...say(w.handoff, "task handed to you", "tasks handed to you"),
    ...say(w.review, "review"),
    ...say(w.work, "update from your bots", "updates from your bots"),
  ].join(", ");
}

/** The one line about what could not be read. */
export function notCheckedWords(names: readonly string[]): string {
  if (names.length > 2) return `Could not check ${names.length} organisations.`;
  return names.length ? `Could not check ${names.join(" and ")}.` : "";
}
