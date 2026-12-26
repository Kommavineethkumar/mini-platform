// The team's shared files as this device last read them, for "Search files" in Mini's launcher (Labs, `labsShelf`). A worker can't open
// a room, but the SDK keeps a copy of each in the app's own storage. That copy says neither who this person is nor what the place is
// called, so the view notes it beside the copy (notePlace). Names only, and nothing is fetched: it runs as the person types.
import type { WorkerCtx } from "@mini/sdk/worker";
import { collabScopeKey, type LauncherItem, type LauncherSection } from "@mini/types";
import { SHARED_PARAM } from "@mini/types/sharedItem";
import { fileIcon, formatBytes } from "../core";
import { dayOf } from "./asks";
import { checkFile, cleanLine, holdsWords, isRecord, type SharedFile, SHELF_ROOM, shelfRows } from "./shelf";

const placeKey = (scope: string) => `shelf:place:${scope}`;
/** A list nobody opened here for this long says nothing any more: the person may have left, and what it says is old. */
const STALE_DAYS = 30;
/** Under the person's own files, so a few are enough: "Shared files" itself has the rest. */
export const SHARED_SHOWN = 10;

interface Store { get(key: string, workspace?: string): Promise<unknown>; set(key: string, value: unknown, workspace?: string): Promise<unknown> }
/** Who this person is in the team in front and what it is called, noted once a day while its list is open. Never sent. */
export async function notePlace(kv: Store, workspace: string | undefined, scope: string, { id, name }: { id: string; name: string }, now: number): Promise<void> {
  const next = { v: 1, id, name, on: dayOf(now) };
  if (JSON.stringify(await kv.get(placeKey(scope), workspace)) !== JSON.stringify(next)) await kv.set(placeKey(scope), next, workspace);
}

export interface Here { me: string; name: string; /** The day the list was last open here, as 2026-12-31. */ on: string; files: SharedFile[] }
/** Undefined with the switch off, in a personal workspace, and where the list was not open lately or was closed to this person. */
export async function sharedHere(ctx: WorkerCtx, now: number): Promise<Here | undefined> {
  const { account, org, workspace, project } = ctx.context;
  if (ctx.settings.labsShelf !== true || !account) return undefined;
  const scope = collabScopeKey(project ? "project" : "workspace", { account, ...(org ? { orgId: org } : {}), workspaceId: workspace, ...(project ? { projectId: project } : {}) });
  const at = `collab/v1/t/${scope}/${SHELF_ROOM}`, meta = `${at}/meta`, removed = `${at}/access-removed`;
  const { values } = await ctx.cap<{ values: Record<string, unknown> }>("storage.kv", "getMany", { keys: [placeKey(scope), meta, removed] });
  const place = values[placeKey(scope)];
  if (!isRecord(place) || typeof place.id !== "string" || !place.id || typeof place.on !== "string" || place.on < dayOf(now - STALE_DAYS * 86_400_000) || !values[meta] || values[removed] === true) return undefined;
  const { entries } = await ctx.cap<{ entries: { key: string; value: unknown }[] }>("storage.kv", "getPrefix", { prefix: `${at}/e/`, limit: 2000 });
  const rows = entries.flatMap(({ key, value: e }) => {
    const id = key.slice(at.length + 3);
    return isRecord(e) && e.tomb !== true && typeof e.by === "string" && typeof e.at === "number" && checkFile(id, e.value) === null ? [{ id, value: e.value, by: e.by, at: e.at }] : [];
  });
  // The list goes on being read while Files is open, so a change that is here says more than the day it was opened.
  const files = shelfRows(rows), changed = dayOf(files[0]?.updatedAt ?? 0);
  return { me: place.id, name: typeof place.name === "string" && place.name ? place.name : "your team", on: changed > place.on && changed <= dayOf(now) ? changed : place.on, files };
}

const dayWords = (at: number | string) => new Date(typeof at === "string" ? `${at}T12:00:00` : at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
/** The shared files whose name holds every word typed. */
export function sharedSection(here: Here, query: string, now: number): LauncherSection | undefined {
  const items = here.files.filter((f) => holdsWords(f.name, query)).slice(0, SHARED_SHOWN).map((f, n): LauncherItem => ({
    id: `s${n}`, title: cleanLine(f.name, 200), subtitle: `Shared by ${f.by.id === here.me ? "you" : cleanLine(f.by.name, 100)}`, icon: fileIcon({ kind: "file", name: f.name }),
    detail: { facts: [...(f.why ? [{ label: "Why", value: f.why }] : []), { label: "Size", value: formatBytes(f.size) }, { label: f.version > 1 ? "Updated" : "Shared", value: dayWords(f.updatedAt) }] },
    actions: [{ do: "open", title: "Open shared file", icon: "users", view: "main", params: { [SHARED_PARAM]: f.id } }],
  }));
  if (!items.length) return undefined;
  const old = here.on === dayOf(now) ? "" : `, as of ${dayWords(here.on)}`;
  return { title: `Shared in ${cleanLine(here.name, 60 - 10 - old.length)}${old}`, items };
}
