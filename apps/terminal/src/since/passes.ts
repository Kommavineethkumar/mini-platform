// "It worked before. What did I change since?" (part of Labs, What to do after a command fails). When a command that checks something
// passes, how the project's files were is remembered (tree.ts); when the same command fails later, this says when it last passed and
// which files are different since. It is one memory for all sessions of this Terminal, also for the Editor's own runs, which are told
// over `coding.lastrun` (lastRunLink.ts). In memory only: closing Mini forgets it. Loaded when the first such command ends.
//
// Why like this: Terminal may read the workspace folder and nothing more, and git's own copies (a stash, a tree) or the copies that
// Files keeps would both need a new permission. git's list of files, read as a file, says as much for the files that are committed.
import { insideWorkspace, type FolderStat } from "@mini/kit/src/workspacePath";
import { foldersUp, PROJECT_FILES } from "@mini/kit/src/projectNames";
import { mini } from "@mini/sdk";
import { SINCE_LIMITS, sinceWords, type SincePass } from "@mini/sdk/since-pass";
import { checksSomething, looksUpFor, spelled } from "./commands";
import { type Changed, hostPath, type Tree, type TreeIo, Trees } from "./tree";

/** Commands remembered in one project, and projects. */
export const COMMANDS_MAX = 20, PROJECTS_MAX = 6;

export interface Ended { command: string; cwd: string; exit: number; /** Unix ms. */ endedAt: number }
/** What a failure can say of the last pass. */
export interface Since { passedAt: number; /** Null: which files changed is not known. */ changed: readonly Changed[] | null; tree: Tree | null }

interface Pass { at: number; tree: Tree | null }
/** Where a command ran: `top` is the project whose files count, inside the workspace folder. `key`: the same for the same command. */
interface Place { top: string; key: string }

export class Passes {
  private readonly projects = new Map<string, Map<string, Pass>>();
  private readonly latest = new Map<string, Tree>();
  private readonly trees: Trees;
  /** One look at a time, so that a failure sees the pass before it. */
  private chain: Promise<unknown> = Promise.resolve();
  /** How long the last look after a pass took, in ms. */
  cost = 0;

  constructor(private readonly io: TreeIo, private readonly now: () => number = Date.now) { this.trees = new Trees(io, now); }

  /** A command that checks something ended. Null when there is nothing to say: it passed, it did not pass here before, or it ran outside the workspace folder, where Terminal may not look. */
  ended(e: Ended): Promise<Since | null> {
    const next = this.chain.then(() => this.take(e));
    this.chain = next.catch(() => {});
    return next;
  }

  private async take(e: Ended): Promise<Since | null> {
    const at = await this.place(spelled(e.command), e.cwd);
    if (!at) return null;
    const { top, key } = at;
    if (e.exit !== 0) {
      const pass = this.projects.get(top)?.get(key);
      return pass ? { passedAt: pass.at, tree: pass.tree, changed: pass.tree && await this.trees.since(pass.tree).catch(() => null) } : null;
    }
    const from = performance.now(), tree = await this.trees.take(top, this.latest.get(top)).catch(() => null);
    this.cost = performance.now() - from;
    const own = this.projects.get(top) ?? new Map<string, Pass>();
    this.projects.delete(top); own.delete(key); // back in as the newest
    this.projects.set(top, own); own.set(key, { at: e.endedAt, tree });
    if (tree) this.latest.set(top, tree); else this.latest.delete(top);
    for (const k of own.keys()) { if (own.size <= COMMANDS_MAX) break; own.delete(k); }
    for (const k of this.projects.keys()) { if (this.projects.size <= PROJECTS_MAX) break; this.projects.delete(k); this.latest.delete(k); }
    return null;
  }

  private async place(command: string, cwd: string): Promise<Place | null> {
    const rel = cwd ? await insideWorkspace(cwd, this.io.stat as FolderStat).catch(() => null) : null;
    if (rel === null) return null;
    const up = foldersUp(rel), there = async (dir: string, names: readonly string[]) => (await Promise.all(names.map((n) => this.io.stat(hostPath(dir, n)).catch(() => null)))).some((s) => s?.exists === true);
    const nearest = async (names: readonly string[]) => { for (const dir of up) if (await there(dir, names)) return dir; return null; };
    const top = await nearest([".git"]) ?? await nearest(PROJECT_FILES) ?? rel, looks = looksUpFor(command);
    return { top, key: `${command}\n${(looks && await nearest(looks)) ?? rel}` };
  }

  /** Another workspace has other files behind the same names. */
  forget(): void { this.projects.clear(); this.latest.clear(); }
}

/** What goes to the Editor. Null when there is nothing to show there. */
export function sinceData(command: string, s: Since, failed?: SincePass["failed"]): SincePass | null {
  if (!s.tree || !s.changed?.length) return null;
  const { top, commit } = s.tree, all = s.changed.slice(0, SINCE_LIMITS.files);
  let room: number = SINCE_LIMITS.texts;
  const files = all.map(({ path, was, gone }) => {
    if ("text" in was) room -= was.text.length;
    return { path: top ? `${top}/${path}` : path, ...(gone ? { gone } : {}), was: "text" in was && (was.text.length > SINCE_LIMITS.text || room < 0) ? { why: "large" as const } : was };
  });
  return { command: command.trim().slice(0, SINCE_LIMITS.command), passedAt: s.passedAt, top, commit, files, ...(s.changed.length > all.length ? { more: s.changed.length - all.length } : {}), ...(failed ? { failed } : {}) };
}
export const saidOf = (s: Since, now: number): string => sinceWords(s.passedAt, now, s.changed ? s.changed.length : null);

const io: TreeIo = {
  list: (p) => mini.fs.list(p), read: (p) => mini.fs.read(p), stat: (p) => mini.fs.stat(p) as ReturnType<TreeIo["stat"]>,
  bytes: async (p) => Uint8Array.from(atob(await mini.fs.read(p, { encoding: "base64" })), (c) => c.charCodeAt(0)),
};
/** The one memory of this Terminal. */
export const passes = new Passes(io);
let of: string | undefined;
/** ... for a command that ended just now. Undefined: it checks nothing. */
export function endedNow(e: Ended): Promise<Since | null> | undefined {
  if (!checksSomething(e.command) || e.exit === 130 || e.exit === 143) return undefined;
  const ws = mini.context?.workspace ?? "";
  if (of !== undefined && of !== ws) passes.forget();
  of = ws;
  return passes.ended(e);
}
