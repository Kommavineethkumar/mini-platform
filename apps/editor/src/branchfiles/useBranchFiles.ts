// Files for each branch (Labs, `labsBranchWork`), the Editor's half: which branch the folder is on, what was open on each, and
// the offer to have that back after a change of branch. git is only read, and nothing at all is asked while the switch is off.
// It is asked when something says that it may have moved: git's own folder, a file or folder the Editor follows, coming back to
// the window, and a run that ends in Terminal. Never on a clock. What was open is kept in ../lastWork.ts, beside the last edit.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { Text } from "@codemirror/state";
import { mini } from "@mini/sdk";
import { LAST_RUN_LINK, LAST_RUN_RANGE, parseLastRun } from "@mini/sdk/last-run";
import { holderOf } from "@mini/kit/src/gitFolders";
import type { FolderStat } from "@mini/kit/src/workspacePath";
import type { GitBranch } from "@mini/types";
import { explain, fsx } from "../files";
import { useLabSwitch } from "../labSwitch";
import type { LastWorkStore } from "../lastWork";
import { join, toHostPath } from "../paths";
import { gitHere, repoHere, repoName } from "../repos/here";
import { useRepoDir } from "../repos/useRepoHere";
import { aboutHere, errorsIn, rootOf } from "../runerrors/model";
import { type Spot, spotOf } from "../sameLine";
import { filesWord, type Offer, type OpenNow } from "./model";
import { type BranchFile, type BranchSet, keyOf, setsOf } from "./sets";

/** git writes several files for one command: look once they have settled. */
const SETTLE_MS = 300;
/** The cursor moves with every key; where it rests is what counts. */
const REST_MS = 500;
/** A command as Terminal tells it that is all there: not cut, and nothing in it covered. */
const WHOLE = /^[^…█]{1,299}$/;

interface OpenTab { path: string; mtime: number; kind: string; dirty: boolean; draft?: boolean; unavailable?: boolean }
export interface BranchFilesDeps {
  work: LastWorkStore;
  workspace(): string;
  /** Counts up when the tabs of a workspace are back; 0 before that. */
  restored: number;
  /** The folder, or the Editor's own storage, is taken back (accessTaken.ts). */
  taken: boolean;
  /** For drawing; what is decided goes by `tabs()`. */
  shown: readonly OpenTab[];
  front: string | null;
  tabs(): readonly OpenTab[];
  cursor: { subscribe(fn: () => void): () => void };
  /** The text and cursor of an open file. */
  at(path: string): { doc: Text; head: number } | undefined;
  /** Has edits that are not on disk, is being written, or is typed in together with teammates. */
  busy(path: string): boolean;
  close(path: string): void;
  /** Open these in this order, each with its cursor where it was, and bring `front` up. Answers how many could not be opened. */
  reopen(files: readonly BranchFile[], front: string | undefined): Promise<number>;
}

/** The last run that failed on a branch, as Terminal told it. */
export interface FailedRun { command: string; folder: string }

export interface BranchFiles {
  on: boolean;
  /** The branch and all of them, newest commit first; null while there is none to speak of. */
  git: { /** The project's folder in the workspace folder; "" is that folder itself. */ dir: string; /** Its name, where the folder holds several. */ project?: string; current: string; branches: GitBranch[] } | null;
  sets(): readonly BranchSet[];
  offer: Offer | null;
  open: OpenNow;
  failed: FailedRun | undefined;
  busy: boolean;
  /** Something changed on disk. */
  look(): void;
  reopen(): Promise<void>;
  notNow(): void;
}

/** Whether a file is of the project in `dir`; every file is of the workspace folder's own repository. */
const isOf = (path: string, dir: string): boolean => !dir || holderOf(path, repoHere.all) === dir;
const projectOf = (dir: string): { project?: string } => (dir ? { project: repoName(dir, repoHere.all) } : {});
const isFile = (t: OpenTab): boolean => !t.draft && !t.path.startsWith("draft:");

export function useBranchFiles(d: BranchFilesDeps): BranchFiles {
  const lab = useLabSwitch("labsBranchWork"), on = lab && !d.taken;
  const [git, setGit] = useState<BranchFiles["git"]>(null);
  const [offer, paintOffer] = useState<Offer | null>(null);
  const [busy, setBusy] = useState(false);
  const now = useRef(d); now.current = d;
  const onRef = useRef(on); onRef.current = on;
  const offerRef = useRef<Offer | null>(null);
  const setOffer = useCallback((o: Offer | null) => { offerRef.current = o; paintOffer(o); }, []);
  /** Counts up when what is on the way no longer counts: another workspace, or the switch off. */
  const turn = useRef(0), ready = useRef(false);
  /** The branch the open files belong to, and since when that is known. */
  const branch = useRef<string | null>(null), since = useRef(0);
  /** The project that is of, and the same of the other ones that were in front (../repos/here.ts). */
  const at = useRef(""), away = useRef(new Map<string, { branch: string | null; since: number }>());
  /** When each open file was last read or saved, at the last word from git: a file that moved since may be of another branch. */
  const times = useRef(new Map<string, number>());
  const failed = useRef(new Map<string, FailedRun>());
  const { work } = d;

  /** Whether files of this project are on offer. */
  const asked = (dir: string) => offerRef.current?.dir === dir && offerRef.current.reopen.length > 0;
  /** The open files of a project. */
  const files = (dir = at.current) => now.current.tabs().filter((t) => isFile(t) && isOf(t.path, dir));
  const note = () => { times.current = new Map([...[...times.current].filter(([p]) => !isOf(p, at.current)), ...files().map((t): [string, number] => [t.path, t.mtime])]); };
  /** Keep what is open for the branch it is open on. `later`: only the cursor moved. */
  const keep = useCallback((later: boolean) => {
    const name = branch.current;
    if (!onRef.current || !ready.current || !name || asked(at.current)) return;
    const open = files(), key = keyOf(at.current, name);
    if (open.some((t) => { const was = times.current.get(t.path); return was !== undefined && was !== t.mtime; })) { void lookRef.current(); return; }
    const front = now.current.front, newest = work.facts.branches[0];
    const set: BranchSet = {
      name: key, at: Math.max(Date.now(), newest && newest.name !== key ? newest.at + 1 : 0),
      files: open.filter((t) => !t.unavailable).map((t): BranchFile => {
        const here = now.current.at(t.path);
        if (!here) return { path: t.path };
        const { line, column, hash } = spotOf(t.path, here.doc, here.head) as Spot;
        return { path: t.path, line, column, ...(hash ? { hash } : {}) };
      }),
      ...(front && open.some((t) => t.path === front) ? { front } : {}),
    };
    work.branch(set, later);
  }, [work]);

  /** From `from` to the branch the folder is on now: close what is not there, and see what was open here. */
  const moved = async (from: string, to: string, late: () => boolean) => {
    const dir = at.current, find = (name: string) => work.facts.branches.find((s) => s.name === keyOf(dir, name)), before = find(from), set = find(to);
    // What was open there is of now, also when it was kept a while ago: it is the branch worked on until this moment.
    if (before && !asked(dir)) work.branch({ ...before, at: Math.max(Date.now(), (work.facts.branches[0]?.at ?? 0) + (work.facts.branches[0] === before ? 0 : 1)) });
    const paths = [...new Set([...files().map((t) => t.path), ...(set?.files ?? []).map((f) => f.path)])], gone = new Set<string>();
    await Promise.all(paths.map(async (p) => {
      try { const st = await fsx.stat(p); if (st.exists === false || st.kind === "dir") gone.add(p); } catch (e) { if ((e as { code?: unknown } | null)?.code === "not_found") gone.add(p); }
    }));
    if (late()) return;
    const held = (t: OpenTab) => t.dirty || !!t.unavailable || now.current.busy(t.path);
    const shut = files().filter((t) => gone.has(t.path) && !held(t)).map((t) => t.path);
    branch.current = to; since.current = Date.now();
    const open = new Set(files().map((t) => t.path)), there = (set?.files ?? []).filter((f) => !gone.has(f.path));
    const next: Offer = {
      dir, ...projectOf(dir), branch: to, from, reopen: there.filter((f) => !open.has(f.path)), keep: there.map((f) => f.path), ...(set?.front && !gone.has(set.front) ? { front: set.front } : {}),
      missing: (set?.files.length ?? 0) - there.length, closed: shut.length,
    };
    // The offer is up before anything closes, so that what is left open is not taken for this branch's own files.
    if (next.reopen.length || shut.length) setOffer(next); else if (offerRef.current?.dir === dir) setOffer(null);
    for (const p of shut) now.current.close(p);
    note();
    keep(false);
  };

  const running = useRef<Promise<void> | null>(null), again = useRef(false);
  const look = useCallback((): Promise<void> => {
    if (!onRef.current || !ready.current) return Promise.resolve();
    if (running.current) { again.current = true; return running.current; }
    const once = async () => {
      const mine = turn.current, ws = now.current.workspace(), late = () => mine !== turn.current || !onRef.current || ws !== now.current.workspace();
      const said = await gitHere.branches().catch(() => null);
      if (late()) return;
      if (said && said.dir !== repoHere.dir) { again.current = true; return; } // another project came to the front meanwhile
      if (said && said.dir !== at.current) {
        away.current.set(at.current, { branch: branch.current, since: since.current });
        const known = away.current.get(said.dir);
        at.current = said.dir; branch.current = known?.branch ?? null; since.current = known?.since ?? 0;
      }
      // No git here, or no branch (a commit by itself, a rebase under way): nothing to show, and what is open is still of the last branch.
      if (!said?.current) { setGit(null); return; }
      const { current, dir } = said, sets = setsOf(work.facts.branches, dir), branches = said.branches.filter((b) => !b.remote);
      setGit({ dir, ...projectOf(dir), current, branches });
      const was = branch.current ?? sets[0]?.name ?? current;
      if (branches.length) work.branchesGone(sets.filter((s) => s.name !== current && s.name !== was && !branches.some((b) => b.name === s.name)).map((s) => keyOf(dir, s.name)));
      if (was !== current) { await moved(was, current, late); return; }
      if (branch.current === null) since.current = Date.now();
      branch.current = current;
      note();
      keep(true);
    };
    running.current = (async () => { do { again.current = false; await once(); } while (again.current); })().catch((e) => console.warn("[editor] could not follow the branch", e)).finally(() => { running.current = null; });
    return running.current;
  }, [work, keep]);
  const lookRef = useRef(look); lookRef.current = look;

  const reset = useCallback(() => { turn.current++; ready.current = false; branch.current = null; at.current = ""; away.current.clear(); times.current.clear(); failed.current.clear(); setGit(null); setOffer(null); setBusy(false); }, [setOffer]);

  // Another workspace: what was known here is not of it. Before the tabs are back nothing is looked at.
  useEffect(() => {
    if (!on) return;
    const offs = [mini.on("context", reset), mini.on("visibility", (v) => { if (v) void look(); }), mini.on("access", () => void look())];
    const focus = () => void look();
    window.addEventListener("focus", focus);
    return () => { for (const off of offs) off(); window.removeEventListener("focus", focus); reset(); };
  }, [on, look, reset]);
  useEffect(() => {
    if (!on || !d.restored) return;
    let dead = false;
    void work.read.then(() => { if (!dead) { ready.current = true; void look(); } });
    return () => { dead = true; };
  }, [on, d.restored, work, look]);

  // Another project came to the front: its branch, and what was open there.
  const inFront = useRepoDir();
  useEffect(() => { void look(); }, [inFront, look]);

  // git's own folder moves with every switch, commit and merge, whoever runs it. A linked worktree has only a file there.
  const known = on && !!git, folder = git?.dir ?? "";
  useEffect(() => {
    if (!known) return;
    let ended = false, off: (() => void) | undefined, timer: ReturnType<typeof setTimeout> | undefined;
    void (async () => mini.fs.watch(toHostPath(join(folder, ".git")), () => { clearTimeout(timer); timer = setTimeout(() => void look(), SETTLE_MS); }))().then((stop) => { if (ended) stop(); else off = stop; }, () => { /* coming back to the Editor looks again */ });
    return () => { ended = true; clearTimeout(timer); off?.(); };
  }, [known, folder, look]);

  // Terminal's last run: its end is a moment to look, and a run that failed is remembered with the branch, in memory only.
  useEffect(() => {
    if (!on || !mini.link) return;
    let root: string | null = null, dead = false;
    const c = mini.link.consume(LAST_RUN_LINK, { range: LAST_RUN_RANGE });
    const off = c.on("state", (v) => {
      const run = parseLastRun(v);
      void look().then(async () => {
        const name = branch.current, dir = at.current;
        // A run from before this branch was seen may be of another one.
        if (!run?.command || run.running || run.watching || !name || run.endedAt - run.took < since.current) return;
        root = await rootOf(run, ((p) => mini.fs.stat(p)) as FolderStat, root).catch(() => null);
        if (dead || !aboutHere(run, root, errorsIn(run, root))) return;
        if (dir && !(root && isOf(`${run.folder.slice(root.length).replace(/\/+$/, "")}/x`, dir))) return; // of another project, or of all of them
        const key = keyOf(dir, name);
        if (run.exit && !WHOLE.test(run.command)) return; // only part of it is known, or it held a secret
        if (run.exit) failed.current.set(key, { command: run.command, folder: run.folder }); else failed.current.delete(key);
      });
    });
    return () => { dead = true; off(); c.close(); };
  }, [on, look]);

  // What is open, as it changes.
  const openPaths = d.shown.filter(isFile).map((t) => t.path).join("\n");
  useEffect(() => {
    if (!on || !d.restored) return;
    // Every file on offer was opened by hand: nothing is left to ask.
    const o = offerRef.current, open = new Set(files(o?.dir).map((t) => t.path));
    if (o?.reopen.length && o.reopen.every((f) => open.has(f.path))) setOffer(null);
    keep(false);
  }, [on, openPaths, d.front, d.restored, keep, setOffer]);
  const { cursor } = d;
  useEffect(() => {
    if (!on) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = cursor.subscribe(() => { clearTimeout(timer); timer = setTimeout(() => keep(true), REST_MS); });
    return () => { clearTimeout(timer); off(); };
  }, [on, cursor, keep]);

  const others = () => { const want = new Set(offerRef.current?.keep); return files(offerRef.current?.dir).filter((t) => !want.has(t.path) && !t.dirty && !t.unavailable && !now.current.busy(t.path)).map((t) => t.path); };
  return {
    on, git: on ? git : null, sets: () => setsOf(work.facts.branches, git?.dir ?? ""), offer: on ? offer : null, busy,
    open: { unsaved: d.shown.filter((t) => t.dirty && isOf(t.path, offer?.dir ?? "")).length, others: offer?.reopen.length ? others().length : 0 },
    failed: offer ? failed.current.get(keyOf(offer.dir, offer.branch)) : undefined,
    look: () => { if (onRef.current) void look(); },
    reopen: async () => {
      const o = offerRef.current, mine = turn.current;
      if (!o || busy) return;
      setBusy(true);
      try {
        const set = work.facts.branches.find((s) => s.name === keyOf(o.dir, o.branch)), want = new Set(o.keep);
        const lost = await now.current.reopen((set?.files ?? o.reopen).filter((f) => want.has(f.path)), o.front);
        if (mine !== turn.current || offerRef.current !== o) return; // another workspace or branch meanwhile
        for (const p of others()) now.current.close(p);
        setOffer(null);
        note();
        keep(false);
        if (lost) mini.ui.toast(`${filesWord(lost)} could not be opened.`);
      } catch (e) { mini.ui.toastError(`Could not reopen the files. ${explain(e)}`); }
      finally { setBusy(false); }
    },
    notNow: () => { setOffer(null); keep(false); },
  };
}
