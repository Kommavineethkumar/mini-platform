// The git repositories in a folder that is not one itself, such as a folder with several projects: for the apps that show what
// changed in it. Pure: listing a folder is passed in.

/** Folders under it that are looked in: this deep, and no more than this many. */
const DEEP = 2, MOST_LISTED = 120, AT_ONCE = 8;

/** The deepest of `dirs` that holds `path`. */
export const holderOf = (path: string, dirs: readonly string[]): string | null =>
  dirs.reduce<string | null>((best, d) => (path.startsWith(`${d}/`) && d.length > (best?.length ?? 0) ? d : best), null);

/** Their folders, in order; none when the folder itself (`""`) is one. `list` names what is in a folder; `skip`: folders not to look in. */
export async function gitFolders(list: (dir: string) => Promise<readonly { name: string; kind: string }[]>, skip: (name: string) => boolean): Promise<string[]> {
  const out: string[] = [];
  let left = MOST_LISTED, level = [""];
  for (let deep = 0; deep <= DEEP && level.length; deep++) {
    const next: string[] = [], now = level.slice(0, left);
    left -= now.length;
    for (let i = 0; i < now.length; i += AT_ONCE) {
      const some = now.slice(i, i + AT_ONCE), held = await Promise.all(some.map((d) => list(d).catch(() => [])));
      for (const [k, dir] of some.entries()) {
        const entries = held[k] ?? [];
        if (entries.some((e) => e.name === ".git")) { if (!dir) return []; out.push(dir); continue; }
        for (const e of entries) if (e.kind === "dir" && !e.name.startsWith(".") && !skip(e.name)) next.push(dir ? `${dir}/${e.name}` : e.name);
      }
    }
    level = next;
  }
  return out.sort((a, b) => a.localeCompare(b));
}
