// Mini's own window for who can do what in an app made in Builder: opening it, reading what the Portal holds and saying something new
// (appRoles.ts has the rules). Any page of Mini may open it with `openWhoCanDo`; an app may ask for it with `shared.roles`.
import { signal } from "@preact/signals";
import type { CollabScope } from "@mini/types";
import type { TeamLevel } from "@mini/sdk/team-roles";
import { api, explain } from "../api/client";
import { bare } from "./inboxLogic";
import { readAppRoles, roleOps, type AppRoles } from "./appRoles";

/** `key`: the app's own sharing key, which travels in its package (`records.teamKey`). */
export interface RolesSheet { scope: CollabScope; appId: string; name: string; key: string }
export const rolesSheet = signal<RolesSheet | null>(null);
const KEY = /^[a-z0-9]{2,16}$/;
/** Whether the window opened. An app's records are shared with the whole workspace, also when it is open in one of its projects. */
export function openWhoCanDo(o: RolesSheet): boolean {
  if (!o.scope.account || !o.scope.orgId || o.scope.capabilities.isPersonal || !KEY.test(o.key)) return false;
  const { projectId: _project, ...rest } = o.scope, { project: _name, ...label } = o.scope.label;
  rolesSheet.value = { ...o, scope: { ...rest, label, kind: "workspace" } };
  return true;
}
export const closeWhoCanDo = (): void => { rolesSheet.value = null; };

const enc = encodeURIComponent;
const pathOf = ({ scope, appId, key }: RolesSheet): string => `orgs/${enc(bare(scope.orgId))}/collab/workspace/${enc(bare(scope.workspaceId))}/${enc(appId)}/${key}.sharing`;
export const readApp = async (o: RolesSheet): Promise<AppRoles> => readAppRoles(await api.portal<unknown>(o.scope.account ?? "", "GET", pathOf(o)));

/** Say it. Null when the Portal has it, else why not, in words for the person. */
export async function sayRole(o: RolesSheet, a: AppRoles, can: TeamLevel | null, person: { id: string; name: string } | null): Promise<string | null> {
  const me = o.scope.self;
  if (!me) return "Sign in again, then try this once more.";
  try {
    const r = await api.portal<{ rejected?: { code?: string }[] } | null>(o.scope.account ?? "", "POST", `${pathOf(o)}/ops`, { session: `roles_${Math.random().toString(36).slice(2)}`, ops: roleOps(a, me, can, person) });
    const no = r?.rejected?.[0]?.code;
    return !no ? null : no === "conflict" ? "Someone else changed this first. This is how it is now." : no === "not_yours" ? "Only the people who manage this app can change this." : "This was not saved. Try again.";
  } catch (e) { return explain(e); }
}
