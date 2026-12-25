// "It worked before": how the files of a project were at one moment, for as little as that can cost. One listing of each folder gives
// every file's size and time. A file that is as git last saw it (gitFiles.ts) needs only git's id of it, so its text is not read; the
// text is kept of the others, those with changes that are not committed, up to a bound. Never of a file that may hold passwords or
// keys, and all of it in memory only. Later the same look says which files are different. Nothing is written. No SDK.
import { blobId } from "@mini/kit/src/gitBlob";
import { WORKSPACE } from "@mini/kit/src/workspacePath";
import { maySecret, secretName } from "@mini/kit/src/secretPath";
import type { Was, WhyNot } from "@mini/sdk/since-pass";
import { asGitHas, gitDirs, type GitIo, headCommit, type Known, parseIndex } from "./gitFiles";
import { isIgnored, LEFT_BEHIND, MADE_FOLDERS, readIgnore, type Rules } from "./ignored";

export interface TreeIo extends GitIo {
  list(path: string): Promise<readonly { name: string; kind: string; size: number; mtime: number }[]>;
  stat(path: string): Promise<{ exists?: boolean; kind?: string; size?: number; mtime?: number }>;
  bytes(path: string): Promise<Uint8Array>;
}

interface Seen { size: number; mtime: number; /** git's id of it, when it was as git had it. */ blob?: string }
export interface Tree {
  /** The project's folder inside the workspace folder. */
  top: string;
  commit: string | null;
  /** By their path from `top`. */
  files: ReadonlyMap<string, Seen>;
  texts: ReadonlyMap<string, string>;
  why: ReadonlyMap<string, WhyNot>;
}
export interface Changed { /** From `top`. */ path: string; was: Was; gone?: true }

export const MOST = { files: 20_000, folders: 3000, ms: 6000, index: 8 * 1024 * 1024, text: 256 * 1024, texts: 2 * 1024 * 1024, kept: 400, staged: 60, checked: 300 } as const;
const AT_ONCE = 8;

const secret = (path: string): boolean => maySecret(path) || secretName(path);
export const hostPath = (...parts: string[]): string => [WORKSPACE, ...parts].filter(Boolean).join("/");
/** `fn` for each of them, a few at the same time. */
async function each<T>(all: readonly T[], fn: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, all.length) }, async () => { while (i < all.length) await fn(all[i++] as T); }));
}

interface Git { commit: string | null; known: Map<string, Known>; seen: number; moved: number }
interface Look { files: Map<string, Seen>; git: Git | null }

/** Looks at one project after another; keeps git's list as long as that stays the same. */
export class Trees {
  private lists = new Map<string, { mtime: number; size: number; known: Map<string, Known> | null }>();
  private ignores = new Map<string, { mtime: number; size: number; text: string }>();
  constructor(private readonly io: TreeIo, private readonly now: () => number = Date.now) {}

  private async git(top: string): Promise<Git | null> {
    const at = await gitDirs(this.io, hostPath(top));
    if (!at) return null;
    const path = `${at.own}/index`;
    const [s, commit, log] = await Promise.all([this.io.stat(path).catch(() => null), headCommit(this.io, at), this.io.stat(`${at.own}/logs/HEAD`).catch(() => null)]);
    if (!s || s.exists === false || !s.mtime || (s.size ?? 0) > MOST.index) return null;
    let had = this.lists.get(path);
    if (had?.mtime !== s.mtime || had.size !== s.size) {
      had = { mtime: s.mtime, size: s.size ?? 0, known: parseIndex(await this.io.bytes(path)) };
      this.lists.delete(path);
      this.lists.set(path, had);
      for (const k of this.lists.keys()) { if (this.lists.size <= 4) break; this.lists.delete(k); }
    }
    return had.known && { commit, known: had.known, seen: s.mtime, moved: log?.mtime ?? 0 };
  }

  private async ignore(top: string, dir: string, e: { size: number; mtime: number }): Promise<Rules> {
    const path = hostPath(top, dir, ".gitignore"), had = this.ignores.get(path);
    if (had?.mtime === e.mtime && had.size === e.size) return readIgnore(had.text, dir);
    const text = e.size > MOST.text ? "" : await this.io.read(path).catch(() => "");
    if (this.ignores.size > 500) this.ignores.clear();
    this.ignores.set(path, { mtime: e.mtime, size: e.size, text });
    return readIgnore(text, dir);
  }

  /** Null when the project is too large to look at, or can't be read. */
  private async look(top: string): Promise<Look | null> {
    const git = await this.git(top).catch(() => null), files = new Map<string, Seen>(), until = this.now() + MOST.ms;
    // The folders git knows files in, whatever they are called.
    const folders = new Set<string>();
    for (const p of git?.known.keys() ?? []) for (let i = p.lastIndexOf("/"); i > 0; i = p.lastIndexOf("/", i - 1)) { const d = p.slice(0, i); if (folders.has(d)) break; folders.add(d); }
    let level: { dir: string; rules: readonly Rules[]; /** Left out as a whole: only what git knows in it counts. */ out: boolean }[] = [{ dir: "", rules: [], out: false }], looked = 0, whole = true;
    while (level.length && whole) {
      const next: typeof level = [];
      looked += level.length;
      if (looked > MOST.folders) return null;
      await each(level, async ({ dir, rules: above, out }) => {
        if (!whole || this.now() > until) { whole = false; return; }
        let entries: Awaited<ReturnType<TreeIo["list"]>>;
        try { entries = await this.io.list(hostPath(top, dir)); } catch { if (!dir) whole = false; return; }
        // A project of its own inside this one.
        if (dir && !folders.has(dir) && entries.some((e) => e.name === ".git")) return;
        const own = entries.find((e) => e.name === ".gitignore" && e.kind === "file"), rules = own ? [...above, await this.ignore(top, dir, own)] : above;
        for (const e of entries) {
          const path = dir ? `${dir}/${e.name}` : e.name;
          if (e.kind === "dir") {
            const left = out || MADE_FOLDERS.has(e.name) || isIgnored(rules, path, true);
            if (!left || (folders.has(path) && e.name !== ".git")) next.push({ dir: path, rules, out: left });
          } else if (e.kind === "file") {
            const k = git?.known.get(path);
            // Settings that are kept out of git (.env) are the project's too, and a change there is often the reason.
            if (!k && (out || LEFT_BEHIND.test(e.name) || (!e.name.startsWith(".env") && isIgnored(rules, path, false)))) continue;
            files.set(path, { size: e.size, mtime: e.mtime, ...(git && asGitHas(k, e.size, e.mtime, git.seen) ? { blob: k.blob } : {}) });
          }
        }
        if (files.size > MOST.files) whole = false;
      });
      level = next;
    }
    return whole ? { files, git } : null;
  }

  /** How the project is now. `before`: an earlier look, whose texts are used again for files that are still the same. */
  async take(top: string, before?: Tree | null): Promise<Tree | null> {
    const l = await this.look(top);
    if (!l) return null;
    const commit = l.git?.commit ?? null, was = before?.top === top ? before : null;
    if (was && was.commit === commit && was.files.size === l.files.size && [...l.files].every(([p, s]) => { const w = was.files.get(p); return w?.size === s.size && w.mtime === s.mtime && w.blob === s.blob; })) return was;
    // Staged after the last commit, git has a text that is in no commit. A project that was just fetched is as young, all of it, so only a few are taken for that.
    const staged = l.git ? [...l.files].filter(([, s]) => s.blob && s.mtime > (l.git?.moved ?? 0)) : [];
    const texts = new Map<string, string>(), why = new Map<string, WhyNot>();
    const keep = [...[...l.files].filter(([, s]) => !s.blob || !commit), ...(commit && staged.length <= MOST.staged ? staged : [])];
    let room = MOST.texts, count = 0;
    const read: [string, Seen][] = [];
    // The newest first: those are what a person is at work on.
    for (const [path, s] of keep.sort((a, b) => b[1].mtime - a[1].mtime)) {
      if (secret(path)) { why.set(path, "secret"); continue; }
      const same = was?.files.get(path), had = same?.size === s.size && same.mtime === s.mtime ? was?.texts.get(path) : undefined;
      if (s.size > MOST.text || room < s.size || count >= MOST.kept) { why.set(path, "large"); continue; }
      room -= s.size; count++;
      if (had !== undefined) texts.set(path, had); else read.push([path, s]);
    }
    await each(read, async ([path]) => {
      const text = await this.io.read(hostPath(top, path)).catch(() => null);
      if (text === null || text.includes("\0")) why.set(path, "nottext"); else texts.set(path, text);
    });
    return { top, commit, files: l.files, texts, why };
  }

  /** The files that are different from how they were; null when that can't be told. */
  async since(tree: Tree): Promise<Changed[] | null> {
    const l = await this.look(tree.top);
    if (!l) return null;
    const out: Changed[] = [], unsure: [string, Seen, Seen][] = [], away: [string, Seen][] = [];
    const wasOf = (path: string, s: Seen): Was => { const text = tree.texts.get(path); return text !== undefined ? { text } : s.blob && tree.commit ? { blob: s.blob } : { why: tree.why.get(path) ?? "large" }; };
    for (const [path, s] of tree.files) {
      const now = l.files.get(path);
      if (!now) away.push([path, s]);
      else if (s.blob && now.blob ? s.blob !== now.blob : now.size !== s.size) out.push({ path, was: wasOf(path, s) });
      else if (!(s.blob && now.blob) && now.mtime !== s.mtime) unsure.push([path, s, now]);
    }
    for (const path of l.files.keys()) if (!tree.files.has(path)) out.push({ path, was: { none: true } });
    // Still there, and only left out by now (another .gitignore): not gone.
    await each(away, async ([path, s]) => { if (away.length > MOST.checked || (await this.io.stat(hostPath(tree.top, path)).catch(() => null))?.exists !== true) out.push({ path, was: wasOf(path, s), gone: true }); });
    // Written again, perhaps with the same text: that is no change.
    let looked = 0;
    await each(unsure, async ([path, s, now]) => {
      if (!secret(path) && now.size <= 4 * MOST.text && looked++ < MOST.checked && (await this.same(tree, path, s).catch(() => false))) return;
      out.push({ path, was: wasOf(path, s) });
    });
    return out.sort((a, b) => (a.path < b.path ? -1 : 1));
  }

  private async same(tree: Tree, path: string, s: Seen): Promise<boolean> {
    const text = tree.texts.get(path);
    if (text !== undefined) return (await this.io.read(hostPath(tree.top, path))) === text;
    return !!s.blob && s.blob.length === 40 && (await blobId(await this.io.bytes(hostPath(tree.top, path)))) === s.blob;
  }
}
