// Labs: Your project's commands. Watches a project's folder for changed files, with the rules of watch.ts. Mini reports a folder's
// own entries, not those below it, so the folders are found once and the ones that matter are watched. Nothing here polls. No SDK.
import { chooseFolders, DEPTH_MAX, type Ignore, ignoring, LISTED_MAX, type Listed } from "./watch";
import { joined } from "./look";

interface Entry { name: string; kind: "file" | "dir" | "symlink" | "other"; mtime: number }
export interface WatchFiles {
  list(path: string): Promise<Entry[]>;
  read(path: string): Promise<string>;
  watch(path: string, on: (changes: { name?: string; kind: "created" | "modified" | "removed" }[]) => void): Promise<() => void>;
}

export interface Watcher {
  /** How many folders are watched, and how many there are. */
  readonly folders: { watched: number; of: number };
  /** Look at every folder once: what changed in those that are not watched. For when Terminal comes back into sight. */
  look(): Promise<void>;
  stop(): void;
}

const AT_ONCE = 8;
/** A folder that was made or taken away may change what is watched; looked at after this much quiet. */
const RELOOK_MS = 1000;

/** `room`: how many more folders this app may watch now. Rejects when nothing at all can be watched. */
export async function watchProject(files: WatchFiles, root: string, room: () => number, onChange: (paths: string[]) => void): Promise<Watcher> {
  const own = (await files.list(root)).some((e) => e.name === ".gitignore");
  const ignore: Ignore = ignoring(own ? await files.read(joined(root, ".gitignore")).catch(() => null) : null);
  const on = new Map<string, () => void>();
  let seen = new Map<string, number>(), of = 0, over = false, timer: ReturnType<typeof setTimeout> | undefined, looking: Promise<void> | null = null;

  /** Every folder that counts, with its newest file, and every file's time. */
  const walk = async () => {
    const found: Listed[] = [], times = new Map<string, number>();
    let level = [root];
    for (let depth = 0; level.length && depth <= DEPTH_MAX && !over; depth++) {
      const next: string[] = [];
      for (let i = 0; i < level.length && found.length < LISTED_MAX; i += AT_ONCE) {
        const some = level.slice(i, i + AT_ONCE);
        const lists = await Promise.all(some.map((p) => files.list(p).catch((e: unknown) => { if (p === root) throw e; return null; })));
        for (const [k, list] of lists.entries()) {
          const path = some[k];
          if (!list || path === undefined) continue;
          const own = list.filter((x) => x.kind === "file" && !ignore.file(x.name));
          for (const f of own) times.set(joined(path, f.name), f.mtime);
          found.push({ path, newest: own.reduce((n, f) => Math.max(n, f.mtime), 0), files: own.length });
          next.push(...list.filter((x) => x.kind === "dir" && !ignore.folder(x.name)).map((x) => joined(path, x.name)));
        }
      }
      level = next;
    }
    return { found, times };
  };

  const hear = (folder: string, changes: { name?: string; kind: string }[]) => {
    if (over) return;
    const names = changes.flatMap((c) => (c.name ? [c.name] : []));
    const paths = names.filter((n) => !ignore.file(n)).map((n) => joined(folder, n));
    // A name with no ending may be a folder that came or went.
    if (changes.some((c) => c.kind !== "modified" && c.name && !c.name.includes(".") && !ignore.folder(c.name))) { clearTimeout(timer); timer = setTimeout(() => { void look(); }, RELOOK_MS); }
    if (paths.length) onChange(paths);
  };

  const sync = async (found: readonly Listed[]) => {
    of = found.filter((f, i) => i === 0 || f.files > 0).length;
    const want = chooseFolders(found, on.size + Math.max(0, room()));
    for (const [p, off] of on) if (!want.includes(p)) { off(); on.delete(p); }
    for (const p of want) {
      if (over) return;
      if (on.has(p)) continue;
      try { const off = await files.watch(p, (c) => hear(p, c)); if (over) off(); else on.set(p, off); }
      catch (e) {
        if (!on.size) throw e;
        // No more to be had just now. What is watched stays watched.
        if ((e as { detail?: { reason?: unknown } } | null)?.detail?.reason === "too_many_watches") return;
      }
    }
  };

  const look = (): Promise<void> => (looking ??= (async () => {
    const { found, times } = await walk();
    if (over) return;
    const news = [...times].filter(([p, t]) => seen.get(p) !== t).map(([p]) => p).concat([...seen.keys()].filter((p) => !times.has(p)));
    seen = times;
    await sync(found);
    // The watched ones were told already.
    const missed = news.filter((p) => !on.has(p.slice(0, p.lastIndexOf("/")) || "/"));
    if (!over && missed.length) onChange(missed);
  })().catch(() => { /* asked again the next time */ }).finally(() => { looking = null; }));

  const first = await walk();
  seen = first.times;
  try { await sync(first.found); } catch (e) { over = true; for (const off of on.values()) off(); throw e; }
  return {
    get folders() { return { watched: on.size, of }; },
    look,
    stop() { over = true; clearTimeout(timer); for (const off of on.values()) off(); on.clear(); },
  };
}
