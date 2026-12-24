// Folders by name, for a sentence that says it wants one ("open the plans folder"): Files' own search finds files only, so the
// workspace's folders are read from the top, level by level, with the listing that walking them uses (pathWalk.ts). What Files hides
// or will not open is not in a listing, so it is never found and never looked into.
import type { InvokeRequest, InvokeResponse } from "@mini/types";
import type { CrossHit } from "../../state/crossSearch";
import { findKindly } from "../../state/words";
import { entryRow, LIST_ACTION, readEntries, type Entry } from "./pathWalk";

/** How far down, how many folders are opened to look, and how many are shown. */
const LEVELS = 3, LOOKS = 30, SHOWN = 5;
/** Folders of parts a project is built from, with thousands inside: found by name, not looked into. */
const HEAVY: ReadonlySet<string> = new Set(["node_modules", "target", "dist", "build", "vendor"]);

export async function findFolders(words: string, invoke: (r: InvokeRequest) => Promise<InvokeResponse>, workspace: string): Promise<CrossHit[]> {
  const found: Entry[] = [];
  let level = [""], left = LOOKS;
  for (let deep = 0; deep < LEVELS && level.length && left > 0; deep++) {
    const now = level.slice(0, left);
    left -= now.length;
    const lists = await Promise.all(now.map((path) => invoke({ action: LIST_ACTION, input: path ? { path } : {} }).then((r) => (r.status === "ok" ? readEntries(r.output) : []), () => [])));
    const dirs = lists.flat().filter((e) => e.dir);
    found.push(...dirs);
    level = dirs.filter((e) => !HEAVY.has(e.name)).map((e) => e.path);
  }
  return findKindly(found, words, (e) => [e.name], (e) => e.name).slice(0, SHOWN).map(({ x, close }) => {
    const hit = entryRow(x, workspace, 0).data as CrossHit, cut = x.path.lastIndexOf("/");
    return { ...hit, sub: cut > 0 ? x.path.slice(0, cut) : "Workspace folder", ...(close ? { close } : {}) };
  });
}
