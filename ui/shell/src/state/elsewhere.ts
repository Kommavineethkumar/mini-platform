// An app's own shared room in the person's other workspaces and projects (docs/CONTRACT.md § 5, `places.count` and `places.read`).
// A frame works in one place and can read no other; the person can open them all. When they press for it, the shell reads the same
// room of the same app in their other places and hands the entries over once. Pure: who may ask, which places, in which order, and
// what of a room is passed on. state/elsewhereStore.ts does the reading.
import { PLACE_ENTRIES_MAX, PLACE_ENTRY_BYTES_MAX, PLACE_ENTRY_ID_MAX, type OtherPlace } from "@mini/types/places";
import type { Context, ContextsTree } from "@mini/types";
import { CREATIVE_APP } from "./labs";

/**
 * The apps that are answered, each with the rooms it may read. Adding one is a deliberate step, taken in review and written down in
 * CONTRACT § 5: an app that is answered learns which other workspaces, projects and organisations the person has, and a copy of the
 * app that runs for one team is handed what the person's other teams wrote.
 */
const ASKERS: ReadonlyMap<string, readonly string[]> = new Map([[CREATIVE_APP, ["sessions"]]]);

/** Whether `appId` is answered at all or, with a room, about that room. */
export function mayAsk(appId: string, room?: string): boolean {
  const rooms = ASKERS.get(appId);
  return !!rooms && (room === undefined || rooms.includes(room));
}

export type Place = Pick<OtherPlace, "context" | "kind" | "label">;

const isPlace = (a: Context, b: Context): boolean => a.workspace === b.workspace && (a.project ?? "") === (b.project ?? "");

/** How near a place is to `here`: 0 is another project of the same workspace. */
function distance(p: Place, here: Context): number {
  if (p.context.workspace === here.workspace) return p.kind === "project" ? 0 : 1;
  if (here.account && here.org && p.context.account === here.account && p.context.org === here.org) return 2;
  return p.kind === "personal" ? 3 : 4;
}

/** Every workspace and project of the person's but `here`, the likeliest first; those equally near keep the order of the tree. */
export function otherPlaces(tree: ContextsTree | null, here: Context): Place[] {
  if (!tree) return [];
  const all: Place[] = tree.local.map((w) => ({ context: { workspace: w.id }, kind: "personal", label: { workspace: w.name } }));
  for (const a of tree.accounts) for (const o of a.orgs) for (const w of o.workspaces) {
    const context = { account: a.id, org: o.id, workspace: w.id }, label = { workspace: w.name, org: o.name };
    all.push({ context, kind: "workspace", label });
    for (const p of w.projects) all.push({ context: { ...context, project: p.id }, kind: "project", label: { ...label, project: p.name } });
  }
  return all.filter((p) => !isPlace(p.context, here)).sort((a, b) => distance(a, here) - distance(b, here));
}

/** Where a team place's room is read (docs/HOST_API.md; the SDK's `teamRoomPath`). The shell's token names the app itself. */
export function roomPath({ context, kind }: Place, appId: string, room: string): string {
  const id = kind === "project" ? context.project ?? "" : context.workspace;
  const q = new URLSearchParams({ account: context.account ?? "", org: context.org ?? "", app_id: appId });
  return `/api/v1/collab/${kind}/${encodeURIComponent(id)}/${encodeURIComponent(room)}?${q}`;
}

/** Where a personal room keeps its entries in the app's own `storage.kv` (`kvDocStore` in sdk/js/src/collab.ts). */
export const roomPrefix = (room: string): string => `collab/v1/p/${room}/e/`;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const bytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;

/** The rows of a team room as the portal answers them (`{entries}`, or the same inside `doc`); null when that is not a room. */
export function rowsOf(answer: unknown): [string, unknown][] | null {
  const doc = isObj(answer) && isObj(answer.doc) ? answer.doc : answer;
  return isObj(doc) && isObj(doc.entries) ? Object.entries(doc.entries) : null;
}

/** What of a room's rows is passed on: id and value of the live ones, newest first, bounded. Who wrote a row and when stays here. */
export function liveEntries(rows: readonly [string, unknown][]): OtherPlace["entries"] {
  const live: { id: string; value: unknown; at: number }[] = [];
  for (const [id, row] of rows) {
    if (!id || id.length > PLACE_ENTRY_ID_MAX || !isObj(row) || "tomb" in row || row.value === undefined || bytes(row.value) > PLACE_ENTRY_BYTES_MAX) continue;
    live.push({ id, value: row.value, at: typeof row.at === "number" ? row.at : 0 });
  }
  return live.sort((a, b) => b.at - a.at).slice(0, PLACE_ENTRIES_MAX).map(({ id, value }) => ({ id, value }));
}
