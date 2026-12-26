// "Copy to another workspace…" in Files (Labs: the Files setting `labsOtherWorkspace`; docs/design/copy-to-workspace.md). Files says what
// the person means, Mini's window asks which workspace, and only the person's press there hands Files a destination. Files then writes the
// copies itself, through its own action in that workspace. Shared by the shell, Files' view and Files' worker. Pure.
import type { Context } from "./index";
import { plainName } from "./projectNames";
import { isPersonalWorkspaceId, isTeamWorkspace } from "./workspace";

/** Files asks where to: `{id, items: [{title, kind}], files, bytes, left}`. */
export const PLACE_ASKED = "place.pick";
/** Files made the copies: `{id, items: [{path, kind}]}`, paths in the other workspace. */
export const PLACE_COPIED = "place.copied";
/** An Undo put these in that workspace's Trash: `{id, paths}`. */
export const PLACE_UNDONE = "place.undone";
/** Show the copies there: `{id}`. */
export const PLACE_SHOW = "place.show";
/** The shell says whether there is anywhere to copy to: `{on}`. */
export const PLACE_MAY = "labs.places.copy";
/** The shell answers an ask: `{id, to, name}` after the press, `{id}` alone when the person closed it or it was refused. */
export const PLACE_PICKED = "labs.places.picked";

export const PLACE_MAX = { items: 200, title: 120, path: 4096 } as const;

export type PlaceKind = "file" | "dir";
export interface PlaceAsk { id: string; items: { title: string; kind: PlaceKind }[]; files: number; bytes: number; /** How many stay behind: a password or key, a link, git's history. */ left: number }
export interface PlaceCopied { id: string; items: { path: string; kind: PlaceKind }[] }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export const isPlaceId = (v: unknown): v is string => typeof v === "string" && /^[\w-]{8,64}$/.test(v);
const kind = (v: unknown): v is PlaceKind => v === "file" || v === "dir";
const count = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
/** A path inside a workspace: from its folder, on one line, going nowhere up. */
const path = (v: unknown): v is string => typeof v === "string" && !!v && v.length <= PLACE_MAX.path && !/\p{Cc}/u.test(v) && !/^[\\/]/.test(v) && !v.split("/").some((p) => !p || p === "." || p === "..");

export function parsePlaceAsk(d: Record<string, unknown>): PlaceAsk | null {
  if (!isPlaceId(d.id) || !Array.isArray(d.items) || !d.items.length || d.items.length > PLACE_MAX.items || !count(d.files) || !count(d.bytes) || !count(d.left)) return null;
  const items: PlaceAsk["items"] = [];
  for (const x of d.items as unknown[]) {
    if (!isObj(x) || typeof x.title !== "string" || !kind(x.kind)) return null;
    items.push({ title: plainName(x.title, PLACE_MAX.title), kind: x.kind });
  }
  return { id: d.id, items, files: d.files, bytes: d.bytes, left: d.left };
}
export function parsePlaceCopied(d: Record<string, unknown>): PlaceCopied | null {
  if (!isPlaceId(d.id) || !Array.isArray(d.items) || !d.items.length || d.items.length > PLACE_MAX.items) return null;
  const items: PlaceCopied["items"] = [];
  for (const x of d.items as unknown[]) {
    if (!isObj(x) || !path(x.path) || !kind(x.kind)) return null;
    items.push({ path: x.path, kind: x.kind });
  }
  return { id: d.id, items };
}
export function parsePlaceUndone(d: Record<string, unknown>): { id: string; paths: string[] } | null {
  return isPlaceId(d.id) && Array.isArray(d.paths) && d.paths.length > 0 && d.paths.length <= PLACE_MAX.items && d.paths.every(path) ? { id: d.id, paths: d.paths } : null;
}

/**
 * May files go from one workspace to the other? What is an organisation's stays with it: from a team workspace only to another workspace
 * of the same organisation on the same account. From a personal one, anywhere. An unclear organisation counts as another one.
 */
export function mayCopyTo(from: Context | null | undefined, to: Context | null | undefined): "yes" | "same" | "organisation" {
  if (!from?.workspace || !to?.workspace) return "organisation";
  if (from.workspace === to.workspace) return "same";
  if (isPersonalWorkspaceId(from.workspace)) return "yes";
  return isTeamWorkspace(from) && isTeamWorkspace(to) && from.org && from.org === to.org && from.account === to.account ? "yes" : "organisation";
}
