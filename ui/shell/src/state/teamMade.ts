// The apps teammates shared with the place in front that this person does not have yet: what the catalogue lists for them, so nothing
// they may not add is ever named. An app somebody shared before a person joined told them nothing, so a first day says it
// (docs/design/project-starters.md, "Welcome"). Adding one is the Library's, with everything the app may do said first.
import { computed, signal } from "@preact/signals";
import type { CatalogEntry, CollabScope } from "@mini/types";
import { DID_STOPPED, type ActivityEntry } from "@mini/types/teamActivity";
import { oneLine } from "@mini/types/oneLine";
import { api } from "../api/client";
import { bare } from "./inboxLogic";
import { activeTeamScope } from "./itemDiscussions";
import { CORE } from "./layout";
import { appById, connection, openView } from "./store";

export interface SharedApp { id: string; name: string; by: string }
type Listed = Pick<CatalogEntry, "packageId" | "name" | "source" | "publisher"> & { scopeKind?: string; scopeId?: string | null };

/** Those shared with this workspace, and in a project with the project too, by name. */
export function sharedWith(all: readonly Listed[], scope: Pick<CollabScope, "account" | "workspaceId" | "projectId" | "kind">): SharedApp[] {
  const out = new Map<string, SharedApp>();
  for (const e of all) {
    const at = e.scopeKind === "workspace" ? scope.workspaceId : e.scopeKind === "project" && scope.kind === "project" ? scope.projectId : null, name = oneLine(e.name, 80);
    if (at && name && e.source === `portal:${scope.account}` && bare(e.scopeId) === bare(at)) out.set(e.packageId, { id: e.packageId, name, by: oneLine(e.publisher, 60) });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}
/** Those people used last come first. */
export function usedFirst(all: readonly SharedApp[], changes: readonly ActivityEntry[]): SharedApp[] {
  const last = new Map<string, number>();
  for (const e of changes) if (e.did.at(-1) !== DID_STOPPED) last.set(e.app, Math.max(last.get(e.app) ?? 0, e.at));
  return [...all].sort((a, b) => (last.get(b.id) ?? 0) - (last.get(a.id) ?? 0));
}

const read = signal<{ place: string; all: SharedApp[] } | null>(null);
const placeOf = (s: CollabScope | null): string | null => (s?.self && s.account ? JSON.stringify([s.account, s.self.id, s.key]) : null);
let reading = "";
export async function lookMade(): Promise<void> {
  const scope = activeTeamScope.peek(), place = placeOf(scope);
  if (!scope || !place || connection.peek() !== "online" || reading === place) return;
  reading = place;
  try { const all = await api.catalog(); if (placeOf(activeTeamScope.peek()) === place) read.value = { place, all: sharedWith(all as Listed[], scope) }; }
  catch { /* asked again the next time something needs it */ }
  finally { if (reading === place) reading = ""; }
}
/** Not on this computer yet. Empty until it was read. */
export const madeToAdd = computed<SharedApp[]>(() => { const r = read.value; return r && r.place === placeOf(activeTeamScope.value) ? r.all.filter((a) => !appById.value.has(a.id)) : []; });

/** Go to its page in the Library, where it can be looked over and added; to the page with all the team made when none is named. */
export function openMade(id?: string): true { openView({ appId: CORE, viewId: "library", params: { made: id ?? "all" } }); return true; }

/** For tests: forget what this window holds. */
export function resetMadeForTests(): void { read.value = null; reading = ""; }
