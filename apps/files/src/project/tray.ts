// What the project the person is in has in Files (Labs: Projects; docs/design/projects.md), as papers to lay on the tray above the
// workspace's top folder (ProjectTray.tsx). The shell says the ids Files' own rows have; what does not fit this workspace, or is a
// file Files never opens, is left out. Pure but for the listing it is given.
import type { ProjectHere } from "@mini/kit";
import { PLACE_PREFIX, placeOfKey, type Place } from "../openPlaces";
import { normalizePath, parentPath, pathSafety } from "../policy";

/** Papers in sight before "Show all". */
export const TRAY_SHOWN = 6;
/** Folders looked in for what is gone, at most: one listing each. */
export const MAX_LOOKS = 12;

/** `own`: the folder the project's work is in, which leads and goes by that name. */
export interface Paper extends Place { own?: true }

/** The project's papers: its own folder, then its files and folders, the one put in last first, as the sidebar has them. */
export function papersOf(project: Pick<ProjectHere, "ids" | "folder"> | null): Paper[] {
  if (!project) return [];
  const own = ((): Paper | null => {
    try { const path = normalizePath((project.folder ?? "").trim()); return path && !pathSafety(path).blocked ? { kind: "folder", path, own: true } : null; } catch { return null; }
  })();
  const seen = new Set(own ? [own.path] : []);
  const rest = [...project.ids].reverse().flatMap((id): Paper[] => {
    const place = id.startsWith(PLACE_PREFIX) ? placeOfKey(id.slice(PLACE_PREFIX.length)) : null;
    if (!place || seen.has(place.path) || pathSafety(place.path).blocked) return [];
    seen.add(place.path);
    return [place];
  });
  return own ? [own, ...rest] : rest;
}

type List = (folder: string, hidden: boolean) => Promise<{ entries: { path: string }[] }>;
/** Which of `paths`, all in `folder`, are not there any more. A folder that can't be read for another reason says nothing. */
export async function goneFrom(folder: string, paths: readonly string[], list: List): Promise<string[]> {
  try { const there = new Set((await list(folder, true)).entries.map((e) => e.path)); return paths.filter((p) => !there.has(p)); }
  catch (e) { return (e as { code?: unknown } | null)?.code === "not_found" ? [...paths] : []; }
}
/** `paths` by the folder each is in, without the top one, whose listing is on screen. */
export function byFolder(paths: readonly string[]): [string, string[]][] {
  const by = new Map<string, string[]>();
  for (const p of paths) { const f = parentPath(p); if (f) by.set(f, [...(by.get(f) ?? []), p]); }
  return [...by].slice(0, MAX_LOOKS);
}
