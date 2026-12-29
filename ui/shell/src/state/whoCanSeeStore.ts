// Who can see this (whoCanSee.ts has the rules): reading the lists of a place when somebody asks, and asking for more access.
// Nothing is read until then, and nothing is kept.
import { signal } from "@preact/signals";
import type { CollabScope } from "@mini/types";
import { HostError, api, explain } from "../api/client";
import { membersOf } from "./firstDayStore";
import { bare } from "./inboxLogic";
import { activeTeamScope } from "./itemDiscussions";
import { placeName, placePath } from "./starters";
import { randomWord } from "./starterValues";
import { deedDone, namesOf, whyLook, type Deed, type Lists, type Step } from "./whoCanSee";
import { contexts, toast } from "./store";

/** What was in front when it was asked: the item is only named, since it is seen by whoever sees the place it is shared in. */
export interface SeeSheet { scope: CollabScope; item?: string; /** Go straight to asking for more access. */ ask?: boolean }
export const seeSheet = signal<SeeSheet | null>(null);
export function openWhoSees(scope = activeTeamScope.peek(), opts: Omit<SeeSheet, "scope"> = {}): void {
  if (scope?.account && !scope.capabilities.isPersonal) seeSheet.value = { scope, ...opts };
}
export const closeWhoSees = (): void => { seeSheet.value = null; };

/** Why this person may look here and not change it, from their own roles: nothing has to be read for it. */
export function whyLookHere(scope: CollabScope): string {
  const ws = contexts.value?.accounts.find((a) => a.id === scope.account)?.orgs.find((o) => o.id === scope.orgId)?.workspaces.find((w) => w.id === scope.workspaceId);
  const project = scope.kind === "project" ? ws?.projects.find((p) => p.id === scope.projectId)?.role : undefined;
  // In a project another workspace shares, only the role somebody has in it counts.
  return whyLook(scope.guest ? "guest" : ws?.role === "viewer" && !scope.sharedFrom ? "workspace" : project === "viewer" ? "project" : undefined, namesOf(scope));
}

const enc = encodeURIComponent;
const members = async (scope: CollabScope, path: string) => membersOf(await api.portal<unknown>(scope.account ?? "", "GET", path));

/** Read the lists. The members of a workspace that only takes part do not see the project, so that list is not read. A guest of one project may not read its workspace: that list is null then. Any other failure is thrown. */
export async function readLists(scope: CollabScope): Promise<Lists> {
  const org = `orgs/${enc(bare(scope.orgId ?? ""))}/members`, ws = `workspaces/${enc(bare(scope.workspaceId))}/members`;
  const [owners, admins, guests, leaving, workspace, project] = await Promise.all([
    members(scope, `${org}?role=owner`), members(scope, `${org}?role=admin`), members(scope, `${org}?role=guest`), members(scope, `${org}?status=offboarding`),
    scope.sharedFrom ? null : members(scope, ws).catch((e: unknown) => { if (scope.kind === "project" && e instanceof HostError && (e.status === 403 || e.status === 404)) return null; throw e; }),
    scope.kind === "project" ? members(scope, `${placePath(scope)}/members`) : null,
  ]);
  const ids = (list: { userId: string }[]) => new Set(list.map((m) => m.userId));
  return { runs: [...owners.map((m) => ({ ...m, role: "owner" })), ...admins.map((m) => ({ ...m, role: "admin" }))], guests: ids(guests), leaving: ids(leaving), workspace, project };
}

/** The question that failed last: the same words to the same person go again as the same message, so it never arrives twice. */
let failed: { to: string; text: string; clientId: string } | null = null;
/** What a question for access carries, with the place it is about after it (accessAsked.ts). A direct message shows no subject. */
export const ACCESS_SUBJECT = "mini.access: ";
const subjectOf = (s: CollabScope): string => `${ACCESS_SUBJECT}${[s.workspaceId, s.kind === "project" ? s.projectId : ""].map((id) => bare(id ?? "")).filter(Boolean).join("/")}`;
/** Send the person's own words to one teammate, as a direct message. Null when it went, else why not. */
export async function askFor(scope: CollabScope, to: string, text: string): Promise<string | null> {
  const path = `orgs/${enc(bare(scope.orgId ?? ""))}/conversations`, account = scope.account ?? "";
  const clientId = failed?.to === to && failed.text === text ? failed.clientId : `access-${randomWord(16)}`;
  try {
    const dm = await api.portal<{ conversation: { id: string } }>(account, "POST", path, { kind: "dm", members: [`user:${to}`] });
    await api.portal(account, "POST", `${path}/${enc(dm.conversation.id)}/messages`, { body: text, clientId, subject: subjectOf(scope) });
    failed = null;
    return null;
  } catch (e) { failed = { to, text, clientId }; return explain(e); }
}

/** Goes up when somebody's access was changed here, so an open list is read again. */
export const accessTurn = signal(0);
/** Put one person's role on one list, or take them off it, with this person's own rights. The Portal refuses it when their role is not
 *  `from` any more: a teammate changed it in the meantime. */
async function put(scope: CollabScope, id: string, at: Step["at"], role: string | null, from: string | null): Promise<void> {
  const account = scope.account ?? "", user = enc(id);
  if (at === "org") return void await api.portal(account, "PATCH", `orgs/${enc(bare(scope.orgId ?? ""))}/members/${user}`, { role, from });
  const path = at === "project" ? placePath(scope) : `workspaces/${enc(bare(scope.workspaceId))}`;
  if (role) await api.portal(account, "POST", `${path}/members`, { userId: id, role, from });
  else await api.portal(account, "DELETE", `${path}/members/${user}${from ? `?from=${enc(from)}` : ""}`);
}
/** Change what somebody can do here, say so, and offer to take it back. The list is read again either way: it shows what the Portal holds. Whether it was done. */
export async function doDeed(scope: CollabScope, d: Deed): Promise<boolean> {
  const back = async () => { for (const s of d.steps) await put(scope, d.user, s.at, s.was, s.role); };
  try {
    for (const s of d.steps) await put(scope, d.user, s.at, s.role, s.was);
    toast(deedDone(d, namesOf(scope), placeName(scope)), { action: "Undo", undo: true, onAction: () => {
      void back().then(() => { toast(`${d.name} has the access they had before`); }, (e) => { toast(explain(e), { icon: "warn" }); }).finally(() => { accessTurn.value++; });
    } });
    return true;
  } catch (e) {
    // Half of it would let nobody do anything more, but it would leave a role nobody chose.
    if (d.steps.length > 1) await back().catch(() => null);
    toast(explain(e), { icon: "warn" });
    return false;
  } finally { accessTurn.value++; }
}
