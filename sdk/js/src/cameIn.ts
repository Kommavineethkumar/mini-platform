// `editor.camein` v1 (docs/INTEGRATION.md): how much came in between two commits, for the line Terminal shows after a pull, a merge or a
// change of branch. A frame link relayed by the shell: the Editor, which may read git, provides; Terminal, which may not, consumes and
// has one call. The answer is numbers, names of files Terminal asked about, and names of settings; never a line of a file.
//
//   const said = parseCameIn(await link.call(CAME_IN_ASK, { folder, from, to, paths, examples } satisfies CameInAsk));
//
// Also the part of `show.changes` that asks the Editor to show those changes, read only (`between`).
import type { MiniLink } from "./link";

export const CAME_IN_LINK = "editor.camein";
export const CAME_IN_VERSION = "1.0.0";
export const CAME_IN_RANGE = "^1.0.0";
export const CAME_IN_ASK = "between";
/** Room for the call: at most this many paths, and this many characters of them together. */
export const CAME_IN_LIMITS = { paths: 40, chars: 2500, examples: 4, names: 100, commits: 500 } as const;

/** Two commits of the repository at `folder` (its full path, or one from `${workspace}`). */
export interface Between {
  folder: string;
  from: string;
  to: string;
  /** Count the commits up to here, where the newest ones are the person's own, put on top again (a pull with rebase). */
  tip?: string;
}
export interface CameInAsk extends Between {
  /** Which of these differ? Files or folders, from the top of the repository. */
  paths: string[];
  /** Settings files of the project's own (.env.example): which names are new in them? */
  examples: string[];
}
export interface CameIn {
  /** Files that differ between the two. */
  files: number;
  /** Commits that came in, without the ones that only join two branches; null when there are more than were counted. */
  commits: number | null;
  /** Of `paths`, the ones that differ. */
  changed: string[];
  /** The names that are new in `examples`, all together. */
  names: string[];
}

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const sha = (v: unknown): v is string => typeof v === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(v);
const inside = (p: unknown): p is string => typeof p === "string" && !!p && p.length <= 1000 && !/^[/\\:~-]|^[A-Za-z]:|\p{Cc}/u.test(p) && !p.split(/[\\/]/).includes("..");
const words = (v: unknown, ok: (x: unknown) => x is string, most: number): string[] => (Array.isArray(v) ? v.filter(ok).slice(0, most) : []);
const setting = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z_][\w.]{0,199}$/.test(v);
const count = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

/** `between` of `show.changes`, from outside; null for anything else. */
export function parseBetween(v: unknown): Between | null {
  const b = rec(v);
  return b && typeof b.folder === "string" && b.folder && b.folder.length <= 4096 && !/\p{Cc}/u.test(b.folder) && sha(b.from) && sha(b.to) ? { folder: b.folder, from: b.from, to: b.to, ...(sha(b.tip) ? { tip: b.tip } : {}) } : null;
}
/** What the consumer asks, as the provider reads it. */
export function parseCameInAsk(v: unknown): CameInAsk | null {
  const b = parseBetween(v), a = rec(v);
  return b && a ? { ...b, paths: words(a.paths, inside, CAME_IN_LIMITS.paths), examples: words(a.examples, inside, CAME_IN_LIMITS.examples) } : null;
}
/** The provider's answer, as the consumer reads it. */
export function parseCameIn(v: unknown): CameIn | null {
  const a = rec(v);
  return a && count(a.files) ? { files: a.files, commits: count(a.commits) ? a.commits : null, changed: words(a.changed, inside, CAME_IN_LIMITS.paths), names: words(a.names, setting, CAME_IN_LIMITS.names) } : null;
}

/** Ask the Editor, when it is open. Null when it is not, or did not answer in time: the consumer says less then. */
export async function askCameIn(links: MiniLink | undefined, ask: CameInAsk, waitMs = 1200): Promise<CameIn | null> {
  const link = links?.consume?.(CAME_IN_LINK, { range: CAME_IN_RANGE });
  if (!link) return null;
  let off = () => {}, timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const up = await new Promise<boolean>((done) => { timer = setTimeout(() => done(false), waitMs); off = link.on("status", (s) => done(s.state === "up")); });
    return up ? parseCameIn(await link.call(CAME_IN_ASK, ask)) : null;
  } catch { return null; } finally { clearTimeout(timer); off(); link.close(); }
}
