// "Copy to another workspace…" (Labs): what would go and what stays, found out before the person is asked where to. Nothing is read but
// lists. Too much is refused whole, in words, so a copy never starts that could not end. Pure but for the list it is handed.
import { formatBytes } from "../core";
import { parentPath } from "../policy";

/** The most one copy takes. The receiving side holds to the same (receive.ts). */
export const MOST = { files: 200, folders: 200, fileBytes: 50 * 1024 * 1024, bytes: 200 * 1024 * 1024 } as const;

export interface Place { path: string; kind: string }
interface Listed { path: string; name: string; kind: string; size: number; blocked?: boolean; blockReason?: string }
export type ListFolder = (folder: string) => Promise<{ entries: readonly Listed[] }>;

/** One picked thing. `rel` paths start with its own name, as they will under the other workspace's folder. */
export interface AcrossItem { path: string; name: string; kind: "file" | "dir"; folders: string[]; files: { path: string; rel: string; size: number }[] }
export interface AcrossPlan { items: AcrossItem[]; files: number; bytes: number; /** What stays, and why: a password or key, a link, git's own history. */ left: Left[] }
export interface Left { name: string; why: string }

const NOTHING = "Nothing was copied.";
const DEEPEST = 32;

export async function planAcross(places: readonly Place[], list: ListFolder): Promise<AcrossPlan> {
  const plan: AcrossPlan = { items: [], files: 0, bytes: 0, left: [] };
  let folders = 0;
  /** Why it stays, or nothing. */
  const stays = (e: Listed): string => e.blocked ? e.blockReason ?? "Files keeps it closed." : e.name === ".git" ? "It is the folder’s history in git." : e.kind !== "dir" && e.kind !== "file" ? "It is a link." : "";
  const add = (item: AcrossItem, e: Listed, rel: string) => {
    if (e.size > MOST.fileBytes) throw new Error(`“${e.name}” is larger than ${size(MOST.fileBytes)}, the most Files can copy to another workspace. ${NOTHING}`);
    plan.files++; plan.bytes += Math.max(0, e.size);
    if (plan.files > MOST.files) throw new Error(`That is more than ${MOST.files} files, the most Files can copy to another workspace at once. ${NOTHING}`);
    if (plan.bytes > MOST.bytes) throw new Error(`That is more than ${size(MOST.bytes)}, the most Files can copy to another workspace at once. ${NOTHING}`);
    item.files.push({ path: e.path, rel, size: e.size });
  };
  const folder = (item: AcrossItem, rel: string) => {
    if (++folders > MOST.folders) throw new Error(`That is more than ${MOST.folders} folders, the most Files can copy to another workspace at once. ${NOTHING}`);
    item.folders.push(rel);
  };
  const known = new Map<string, Promise<{ entries: readonly Listed[] }>>();
  for (const place of places) {
    const above = parentPath(place.path), listing = known.get(above) ?? list(above);
    known.set(above, listing);
    const top = (await listing).entries.find((e) => e.path === place.path);
    if (!top) throw new Error(`“${leaf(place.path)}” is not there any more. ${NOTHING}`);
    const why = stays(top);
    if (why) { plan.left.push({ name: top.name, why }); continue; }
    const item: AcrossItem = { path: top.path, name: top.name, kind: top.kind === "dir" ? "dir" : "file", folders: [], files: [] };
    plan.items.push(item);
    if (item.kind === "file") { add(item, top, top.name); continue; }
    folder(item, top.name);
    // The outer folders first, so each is made before what is in it.
    const todo = [{ path: top.path, rel: top.name, depth: 0 }];
    for (let at = todo.shift(); at; at = todo.shift()) {
      for (const e of (await list(at.path)).entries) {
        const rel = `${at.rel}/${e.name}`;
        const why = stays(e) || (at.depth >= DEEPEST ? "It is too many folders deep." : "");
        if (why) { plan.left.push({ name: e.name, why }); continue; }
        if (e.kind === "dir") { folder(item, rel); todo.push({ path: e.path, rel, depth: at.depth + 1 }); } else add(item, e, rel);
      }
    }
  }
  const [first] = plan.left;
  if (!plan.items.length) throw new Error(first && plan.left.length === 1 ? `“${first.name}” was not copied. ${first.why}` : `${NOTHING} Files keeps all of these here, such as “${first?.name}”. ${first?.why}`);
  return plan;
}

const size = (bytes: number) => formatBytes(bytes).replace(".0 ", " ");
export const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
