// Who can see this (whoCanSee.ts has the rules): reading the lists of a place when somebody asks, and asking for more access.
// Nothing is read until then, and nothing is kept.
import { signal } from "@preact/signals";
import type { CollabScope } from "@mini/types";
import { HostError, api, explain } from "../api/client";
import { membersOf } from "./firstDayStore";
import { bare } from "./inboxLogic";
import { activeTeamScope } from "./itemDiscussions";
import { placePath } from "./starters";
import { randomWord } from "./starterValues";
import type { Lists } from "./whoCanSee";

/** What was in front when it was asked: the item is only named, since it is seen by whoever sees the place it is shared in. */
export interface SeeSheet { scope: CollabScope; item?: string; /** Go straight to asking for more access. */ ask?: boolean }
export const seeSheet = signal<SeeSheet | null>(null);
export function openWhoSees(scope = activeTeamScope.peek(), opts: Omit<SeeSheet, "scope"> = {}): void {
  if (scope?.account && !scope.capabilities.isPersonal) seeSheet.value = { scope, ...opts };
}
export const closeWhoSees = (): void => { seeSheet.value = null; };

const enc = encodeURIComponent;
const members = async (scope: CollabScope, path: string) => membersOf(await api.portal<unknown>(scope.account ?? "", "GET", path));

/** Read the lists. A guest of one project may not read its workspace: that list is null then. Any other failure is thrown. */
export async function readLists(scope: CollabScope): Promise<Lists> {
  const org = `orgs/${enc(bare(scope.orgId ?? ""))}/members`, ws = `workspaces/${enc(bare(scope.workspaceId))}/members`;
  const [owners, admins, guests, leaving, workspace, project] = await Promise.all([
    members(scope, `${org}?role=owner`), members(scope, `${org}?role=admin`), members(scope, `${org}?role=guest`), members(scope, `${org}?status=offboarding`),
    members(scope, ws).catch((e: unknown) => { if (scope.kind === "project" && e instanceof HostError && (e.status === 403 || e.status === 404)) return null; throw e; }),
    scope.kind === "project" ? members(scope, `${placePath(scope)}/members`) : null,
  ]);
  const ids = (list: { userId: string }[]) => new Set(list.map((m) => m.userId));
  return { runs: [...owners.map((m) => ({ ...m, role: "owner" })), ...admins.map((m) => ({ ...m, role: "admin" }))], guests: ids(guests), leaving: ids(leaving), workspace, project };
}

/** The question that failed last: the same words to the same person go again as the same message, so it never arrives twice. */
let failed: { to: string; text: string; clientId: string } | null = null;
/** Send the person's own words to one teammate, as a direct message. Null when it went, else why not. */
export async function askFor(scope: CollabScope, to: string, text: string): Promise<string | null> {
  const path = `orgs/${enc(bare(scope.orgId ?? ""))}/conversations`, account = scope.account ?? "";
  const clientId = failed?.to === to && failed.text === text ? failed.clientId : `access-${randomWord(16)}`;
  try {
    const dm = await api.portal<{ conversation: { id: string } }>(account, "POST", path, { kind: "dm", members: [`user:${to}`] });
    await api.portal(account, "POST", `${path}/${enc(dm.conversation.id)}/messages`, { body: text, clientId });
    failed = null;
    return null;
  } catch (e) { failed = { to, text, clientId }; return explain(e); }
}
