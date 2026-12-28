// What is said about a record of a made app that some of the workspace cannot see (docs/design/builder-team-data.md, "Who can do what").
// Mini's own discussion of an item is open to everyone in the workspace, so nothing of such a record goes there. Whoever a comment
// names or answers, or a note names (recordNames.ts), is told in a direct message instead, and only when they can see the record
// themselves. Loaded with recordTalk.ts.
import { everyoneSees, levelOf, readRoles, type TeamRoles } from "@mini/sdk/team-roles";
import type { CollabScope } from "@mini/types";
import { itemLink } from "@mini/types/itemLink";
import { api } from "../api/client";
import { readTeamRoom } from "./coreRooms";
import { orgPath } from "./itemDiscussions";
import type { DiscussedItem } from "./itemDiscussionsLogic";
import { saidBefore } from "./itemThread";
import type { Member } from "./newHere";
import { toast } from "./store";

const enc = encodeURIComponent, list = new Intl.ListFormat("en");
const runsIt = (m: Member): boolean => m.role === "owner" || m.role === "admin";

/** Who can do what in an app where somebody of the workspace does not see the records. Null where everybody does. */
export async function hiddenFrom(scope: CollabScope, app: string, team: string): Promise<TeamRoles | null> {
  const roles = readRoles(Object.fromEntries((await readTeamRoom(scope, app, `${team}.sharing`)).map((e) => [e.id, e])));
  return everyoneSees(roles) ? null : roles;
}

interface Told { to: string; conversation: string; message: string }
/** What this window sent of each comment, so that other words go after it, and it goes when the comment does. */
const sent = new Map<string, Told[]>();
const at = (scope: CollabScope, t: Told): string => orgPath(scope, `conversations/${enc(t.conversation)}/messages/${enc(t.message)}`);

export interface Direct { item: DiscussedItem; appName: string; roles: TeamRoles; comment: string; text: string; told: readonly Member[]; clientId: string; /** The field of the record it was written in; a comment stands in none. */ field?: string }
/** Tell the people a comment is for. The same comment is the same message, however often it is heard of. */
export async function tellDirectly({ item, appName, roles, comment, text, told, clientId, field }: Direct): Promise<void> {
  const { scope } = item, account = scope.account ?? "", had = sent.get(comment) ?? [];
  const link = itemLink({ app: item.appId, key: item.key, workspace: scope.workspaceId });
  const body = `About “${item.title}” in ${appName}${field ? `, under ${field}` : ""}: ${text}${link ? `\n${link}` : ""}`;
  await Promise.all(had.map((t) => api.portal(account, "PATCH", at(scope, t), { body }).catch(() => undefined)));
  const blind = told.filter((m) => !runsIt(m) && levelOf(roles, m.userId) === "none"), missed: string[] = [];
  for (const m of told) {
    if (blind.includes(m) || had.some((t) => t.to === m.userId)) continue;
    try {
      const { conversation } = await api.portal<{ conversation: { id: string } }>(account, "POST", orgPath(scope, "conversations"), { kind: "dm", members: [`user:${m.userId}`] });
      const { message } = await api.portal<{ message: { id: string } }>(account, "POST", orgPath(scope, `conversations/${enc(conversation.id)}/messages`), { body, clientId });
      had.push({ to: m.userId, conversation: conversation.id, message: message.id });
    } catch (e) { if (!field || !saidBefore(e)) missed.push(m.name); }
  }
  if (had.length) sent.set(comment, had);
  const kept = field ? "Your note is saved" : "Your comment is there";
  if (blind.length) toast(`${kept}, but ${list.format(blind.map((m) => m.name))} cannot see these records, so Mini did not tell them.`, { icon: "warn" });
  if (missed.length) toast(`${kept}, but ${list.format(missed)} did not get it in the inbox.`, { icon: "warn" });
}

/** The comment was taken back. False when this window told nobody of it directly. */
export async function takeBackDirectly(scope: CollabScope, comment: string): Promise<boolean> {
  const had = sent.get(comment);
  if (!had) return false;
  sent.delete(comment);
  await Promise.all(had.map((t) => api.portal(scope.account ?? "", "DELETE", at(scope, t))));
  return true;
}

/** For tests. */
export const resetDirectForTests = (): void => sent.clear();
