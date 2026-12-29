// Mini's own window for who can do what in an app made in Builder: opening it, reading what the Portal holds and saying something new
// (appRoles.ts has the rules). Any page of Mini may open it with `openWhoCanDo`; an app may ask for it with `shared.roles`.
import { signal } from "@preact/signals";
import type { CollabScope } from "@mini/types";
import { everyoneSees, type TeamLevel } from "@mini/sdk/team-roles";
import { api, explain } from "../api/client";
import { bare } from "./inboxLogic";
import { levelOps, personRows, readAppRoles, roleOps, type AppRoles } from "./appRoles";
import { membersOf } from "./firstDayStore";
import { sharedGone } from "./sharedItems";
import { namesOf } from "./whoCanSee";
import { readLists } from "./whoCanSeeStore";

/** `key`: the app's own sharing key, which travels in its package (`records.teamKey`). */
export interface RolesSheet { scope: CollabScope; appId: string; name: string; key: string; /** The project the app is open in. */ project?: { id: string; name: string } }
export const rolesSheet = signal<RolesSheet | null>(null);
const KEY = /^[a-z0-9]{2,16}$/;
/** Which records these are. Null where nothing can be shared. An app's records are shared with the whole workspace, also when it is open in one of its projects. */
function recordsOf(o: RolesSheet): RolesSheet | null {
  if (!o.scope.account || !o.scope.orgId || o.scope.capabilities.isPersonal || !KEY.test(o.key)) return null;
  // The records are the workspace's, also where the project is another one's: its people are listed, and it is the one named.
  const { projectId, sharedFrom: _shares, ...rest } = o.scope, { project, ...label } = o.scope.label;
  return { ...o, scope: { ...rest, label, kind: "workspace" }, ...(o.scope.kind === "project" && projectId && project ? { project: { id: projectId, name: project } } : {}) };
}
/** Whether the window opened. */
export function openWhoCanDo(o: RolesSheet): boolean {
  const it = recordsOf(o);
  if (it) rolesSheet.value = it;
  return !!it;
}
export const closeWhoCanDo = (): void => { rolesSheet.value = null; };

const enc = encodeURIComponent;
const pathOf = ({ scope, appId, key }: RolesSheet): string => `orgs/${enc(bare(scope.orgId))}/collab/workspace/${enc(bare(scope.workspaceId))}/${enc(appId)}/${key}.sharing`;
export const readApp = async (o: RolesSheet): Promise<AppRoles> => readAppRoles(await api.portal<unknown>(o.scope.account ?? "", "GET", pathOf(o)));

/** Who is in the project the app is open in, by id, with their name. Null outside one, and where this person may not read it. */
export async function readProject({ scope, project }: RolesSheet): Promise<ReadonlyMap<string, string> | null> {
  if (!project) return null;
  try { return new Map(membersOf(await api.portal<unknown>(scope.account ?? "", "GET", `projects/${enc(bare(project.id))}/members`)).map((m) => [m.userId, m.name.trim()])); } catch { return null; }
}

/** The Portal takes this many changes at a time. */
const AT_ONCE = 50;
type Bound = Parameters<typeof sharedGone>[0]["bound"];
type Me = NonNullable<CollabScope["self"]>;
async function send(o: RolesSheet, opsOf: (me: Me) => unknown[]): Promise<string | null> {
  const me = o.scope.self;
  if (!me) return "Sign in again, then try this once more.";
  const ops = opsOf(me), session = `roles_${Math.random().toString(36).slice(2)}`;
  try {
    let no: string | undefined;
    for (let i = 0; i < ops.length && !no; i += AT_ONCE) no = (await api.portal<{ rejected?: { code?: string }[] } | null>(o.scope.account ?? "", "POST", `${pathOf(o)}/ops`, { session, ops: ops.slice(i, i + AT_ONCE) }))?.rejected?.[0]?.code;
    return !no ? null : no === "conflict" ? "Someone else changed this first. This is how it is now." : no === "not_yours" ? "Only the people who manage this app can change this." : "This was not saved. Try again.";
  } catch (e) { return explain(e); }
}
/** Say it. Null when the Portal has it, else why not, in words for the person. */
export const sayRole = (o: RolesSheet, a: AppRoles, can: TeamLevel | null, person: { id: string; name: string } | null) => send(o, (me) => roleOps(a, me, can, person));
/** The same for everybody and several people in one go. */
export const sayLevels = (o: RolesSheet, a: AppRoles, all: TeamLevel, people: Parameters<typeof levelOps>[3]) => send(o, (me) => levelOps(a, me, all, people));

/** Once not everybody sees the records any more, Mini lets go of the names it keeps of them for the workspace, as when sharing stops. */
export function namesGo({ scope, appId }: RolesSheet, was: AppRoles, now: AppRoles | null): void {
  if (!now?.shared || !everyoneSees(was.roles) || everyoneSees(now.roles)) return;
  sharedGone({ appId, viewId: "", key: "record:", bound: { account: scope.account ?? "", org: scope.orgId, workspace: scope.workspaceId } as Bound }, true);
}

/** The people of the workspace who may only look at an app's shared records, and the ones who do not see them, by id. Null where that is not
 *  said: an app of Mini's own, one that shares nothing, and one whose maker nobody asked to keep it to some. */
export async function readReach(scope: CollabScope, appId: string): Promise<{ looks: ReadonlySet<string>; blind: ReadonlySet<string> } | null> {
  if (appId.startsWith("dev.mini.")) return null;
  const { teamKey } = await api.appSource(appId), o = teamKey ? recordsOf({ scope, appId, name: "", key: teamKey }) : null;
  if (!o) return null;
  const [lists, app] = await Promise.all([readLists(o.scope), readApp(o)]);
  if (!app.roles) return null;
  const rows = personRows(lists, namesOf(o.scope), o.scope.self ?? null, app), ids = (can: TeamLevel) => new Set(rows.filter((r) => r.can === can).map((r) => r.id));
  return { looks: ids("view"), blind: ids("none") };
}
