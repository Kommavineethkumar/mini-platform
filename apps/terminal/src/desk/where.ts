// Which project's folder a terminal is in (Labs: `labs.projectdesk`). A shell can `cd` into the folder of another project than the one its
// tab is of, and what is typed there then runs there. Pure but for the one question passed in, and it answers only when it is certain.
//
// A session's folder is a full path. A project's folder is as the person wrote it: `shop` in the workspace folder, `~/code/shop`, or full.
// An app is never told where the workspace folder is, so for the first kind the host is asked where the session is in it
// (`insideWorkspace`), once for each folder. The home folder nobody tells either: it is known once a terminal was started in a `~/…`
// folder and said what that is in full. Until then such a project is not named.
import { isWindowsPath } from "@mini/kit/src/nativePath";
import { deskFolderIn, type DeskProject, type ProjectDesk } from "@mini/kit/src/projectDesk";
import { type FolderStat, insideWorkspace, isFullPath } from "@mini/kit/src/workspacePath";
import { plain } from "../agentChanges";

const HOME = /^~[\\/]+(?=.)/;
const MAX_KNOWN = 300;

/** What follows `folder` in `path` ("" for the folder itself), or null when `path` is not in there. Both as `plain` writes them. */
const below = (path: string, folder: string): string | null => (path === folder ? "" : folder && path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : null);

export interface Known {
  /** Where the session is inside the workspace folder ("" for the folder itself), null when it is not in there. */
  rel: string | null;
  /** The home folder, or "" while it is not known. */
  home: string;
}

/**
 * The project whose folder holds `cwd`, when that is none of the tab's own (`homes`): the one with the deepest folder, as one can be inside
 * another. A folder that is the workspace folder or holds it says nothing about a project, as in `deskFolderIn`.
 */
export function strayIn(word: ProjectDesk | null, cwd: string, { rel, home }: Known, homes: readonly DeskProject[]): DeskProject | null {
  if (!word || !isFullPath(cwd) || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(cwd)) return null;
  const windows = isWindowsPath(cwd), at = plain(cwd), fold = (p: string) => (windows ? p.toLowerCase() : p);
  const held = word.projects.flatMap((p) => {
    const own = deskFolderIn(p), said = (p.folder ?? "").trim();
    if (own) { const rest = rel === null ? null : below(fold(rel), fold(own)); return rest === null ? [] : [{ p, rest: rest.length }]; }
    const full = isFullPath(said) ? said : home && HOME.test(said) ? said.replace(HOME, () => `${home}/`) : "";
    if (!full || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(full)) return [];
    const rest = below(at, plain(full));
    return rest === null || (rel !== null && rest.length >= rel.length) ? [] : [{ p, rest: rest.length }];
  });
  const least = Math.min(...held.map((h) => h.rest)), deepest = held.filter((h) => h.rest === least).map((h) => h.p);
  return deepest.some((p) => homes.some((h) => h.id === p.id)) ? null : deepest[0] ?? null;
}

/** The home folder, from what a terminal asked for in `~/…` got; "" when that does not tell (a link, another folder). */
export function homeFrom(asked: string | undefined, got: unknown): string {
  if (!asked || !HOME.test(asked) || typeof got !== "string" || !isFullPath(got)) return "";
  const tail = `/${asked.replace(HOME, "").replace(/[\\/]+/g, "/").replace(/\/$/, "")}`, full = plain(got);
  const ends = isWindowsPath(got) ? tail.toLowerCase() : tail;
  return full.endsWith(ends) ? full.slice(0, -ends.length) : "";
}

/** Where folders are in the workspace folder. What is known is not asked again; a "not in there" is, when the terminal comes back to it. */
export class FolderPlaces {
  private known = new Map<string, string>();
  private of: string | undefined;
  constructor(private readonly stat: FolderStat) {}
  get(workspace: string, cwd: string): string | undefined { return this.of === workspace ? this.known.get(cwd) : undefined; }
  async ask(workspace: string, cwd: string): Promise<string | null> {
    if (this.of !== workspace) { this.known.clear(); this.of = workspace; }
    const had = this.known.get(cwd);
    if (had !== undefined) return had;
    const rel = await insideWorkspace(cwd, this.stat).catch(() => null);
    if (rel !== null && this.of === workspace) {
      this.known.set(cwd, rel);
      if (this.known.size > MAX_KNOWN) for (const first of this.known.keys()) { this.known.delete(first); break; }
    }
    return rel;
  }
}
