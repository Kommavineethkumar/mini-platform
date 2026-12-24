// Review and commit (Labs, `labsCommit`): asks git, and does what the person pressed. No component: the status bar, the file
// list's marks and the Changes view all follow the one state kept here. git is asked again when something moved (App.tsx and
// useCommit.ts say when), never on a timer, and one look at a time. Every write names the repository it was shown, so a press
// that lands after a workspace switch is refused by the host instead of reaching another folder.
import { mini } from "@mini/sdk";
import type { GitDiff, GitStatus } from "@mini/types";
import { fsx, isNotText } from "../files";
import { basename, MAX_OPEN_BYTES, toHostPath } from "../paths";
import { gitHere, repoHere } from "../repos/here";
import { keepable, readKept, textHash, withKept, withoutKept, type KeptWrite } from "../undo";
import { type Change, changesOf, type Doing, doingOf, type FileDiff, filesWord, commitsWord, MOST_FILES, newRows, planOf, type Remote, remoteOf, rowsOf, suggested, tidyMessage, withCounts } from "./model";
import { START } from "./host";
import { type Marks, movedBetween, filesNamed, STOPPED_TEXT, type Stopped, stoppedBy } from "./stopped";
import { commitTrouble, plainTrouble, sendTrouble, shutOut, type Trouble } from "./trouble";

/** What the job needs of the Editor (App.tsx). */
export interface EditorSide {
  workspace(): string;
  folderTaken(): boolean;
  /** The open file has edits that are not on disk. */
  unsaved(path: string): boolean;
  /** Save an open file; false when it could not be saved. */
  save(path: string): Promise<boolean>;
  /** Files changed on disk: read the open ones and the list again. */
  after(): void;
}

export interface PutBack extends KeptWrite { kind: Change["kind"]; paths: string[]; staged: boolean }
export interface Said { text: string; tone: "done" | "note"; trouble?: Trouble; /** A check stopped the commit: kept until the next press, while the person fixes what it said. */ stopped?: Stopped }
/** What git itself answered, for the other features that read it (gitchanges/gitFeed.ts), so it is asked once for all of them. */
export interface GitSaid { status?: GitStatus; /** How the files differ from the last commit, once counted; not when there are more than MOST_FILES. */ diff?: GitDiff; /** Why the last look failed. */ error?: unknown; /** Moves with every entry of the stash, and with little else; not known where git keeps its folder elsewhere. */ refs?: string }
export interface CommitState {
  git: GitSaid;
  /** "unknown" until git has answered once. */
  seen: "unknown" | "repo" | "shut";
  /** Why git can't be asked here. */
  shut: Trouble | null;
  /** The last look failed, so what is shown may be old. */
  stale: Trouble | null;
  repo: string;
  branch: string | null;
  head: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  remote: Remote;
  doing: Doing;
  /** All changed files, however many are shown. */
  total: number;
  changes: Change[];
  /** Every one of them, for the marks in the file list; without line counts. */
  all: Change[];
  /** Staged, but on disk as at the last commit. */
  stagedOnly: string[];
  /** The line counts are in. */
  counted: boolean;
  busy: "saving" | "committing" | "sending" | "putting" | null;
  said: Said | null;
  kept: PutBack[];
}

export interface CommitHost {
  state(): CommitState;
  subscribe(fn: () => void): () => void;
  /** Ask git again soon. `now`: the person did something, so not after a rest. */
  look(now?: boolean): Promise<void>;
  /** The Changes view shows, so the line counts are worth asking for. */
  watchCounts(on: boolean): void;
  /** The review shows (gitchanges/), which needs the line counts too. */
  wantCounts(on: boolean): void;
  /** Another workspace, or the switch went off: nothing of what was known holds. */
  reset(): void;
  /** The message being written, kept while the view is closed and, for the workspace, on this device. */
  message(): string;
  /** Once git was asked and the message kept on this device is read. */
  ready(): Promise<void>;
  setMessage(text: string): void;
  diff(c: Change): Promise<FileDiff>;
  /** `ask`: a last look at exactly the files that go in, once they are saved; false when the person is asked something first. */
  commit(paths: readonly string[], message: string, ask?: (chosen: readonly Change[]) => Promise<boolean>): Promise<boolean>;
  send(): Promise<void>;
  markFixed(c: Change): Promise<void>;
  /** Whether putting `c` back can be undone: its text can be kept. */
  canUndo(c: Change): Promise<boolean>;
  putBack(c: Change, undoable: boolean): Promise<void>;
  undo(id: string): Promise<void>;
  hush(): void;
  /** Something else done to the changes (../setaside): one press at a time with the rest, and its answer is said where theirs is. */
  during(run: () => Promise<Said | null>): Promise<void>;
}

const PUT_KEY = "mini.editor.putback.v1:", MESSAGE_KEY = "mini.editor.commitmessage.v1:";
/** A look asked for by a change on disk waits this many times as long as the last one took, so a huge repository is not read all day. */
const REST = 2;
const MOST_REST_MS = 10_000;
/** How many files are read before and after a commit, to say what a check changed. */
const MOST_MARKS = 60;
/** Where the message and the put-backs are kept: with the workspace, and apart for each project of a folder that holds several (../repos). */
interface Kept { ws: string; key: string }
const store = () => { try { return mini.kv; } catch { return undefined; } };
const isGone = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === "not_found";
const isPutBack = (k: KeptWrite): k is PutBack => { const p = k as Partial<PutBack>; return typeof p.kind === "string" && Array.isArray(p.paths) && p.paths.every((x) => typeof x === "string"); };

export function makeCommitHost(ed: () => EditorSide): CommitHost {
  let state = START, turn = 0, counting = false, wanted = false;
  const fns = new Set<() => void>();
  const tell = (next: Partial<CommitState>) => { state = { ...state, ...next }; for (const fn of fns) fn(); };
  let running: Promise<void> | null = null, again = false, waiting: ReturnType<typeof setTimeout> | undefined, restUntil = 0;
  let config: { mtime: number; remote: Remote } | null = null;
  let message = "", messageTimer: ReturnType<typeof setTimeout> | undefined, wrote = false, loadedFor: Kept | null = null, loading: Promise<unknown> = Promise.resolve();
  /** Whether what began in `at` still counts: the same workspace and switch, and the folder still the Editor's to read. */
  const live = (at: number): boolean => at === turn && !ed().folderTaken();

  // ---------------------------------------------------------------- what git says
  /** What is under way, and where the branch would be sent, from the repository's own folder. Best effort: a linked worktree has none here. */
  const readFolder = async (): Promise<{ doing: Doing; remote: Remote; merge: boolean; refs?: string }> => {
    const entries = await fsx.list(repoHere.git()).catch(() => []);
    const names = entries.map((e) => e.name), file = entries.find((e) => e.name === "config");
    if (file && config?.mtime !== file.mtime) config = { mtime: file.mtime, remote: await fsx.read(repoHere.git("config")).then(remoteOf, () => "none" as const) };
    if (!file) config = null;
    // git writes a lock beside the ref of the stash each time, so the folder that holds it moves with it.
    const refs = entries.filter((e) => e.name === "refs" || e.name === "reftable" || e.name === "packed-refs").map((e) => `${e.name} ${e.mtime}`).join();
    return { doing: doingOf(names), remote: config?.remote ?? "none", merge: names.includes("MERGE_MSG"), ...(refs ? { refs: `${repoHere.dir}\0${refs}` } : {}) };
  };

  const count = async (at: number, repo: string, head: string | null, changes: Change[]) => {
    const same = (diff: GitDiff | undefined): GitSaid => (diff ? { ...state.git, error: undefined, diff } : state.git);
    if (!changes.length) { tell({ counted: true, stagedOnly: [], git: same(head ? { files: [], patch: null, truncated: false, additions: 0, deletions: 0, staged: false, base: "HEAD" } : undefined) }); return; }
    const paths = changes.filter((c) => c.kind !== "repo").flatMap((c) => c.paths);
    try {
      // Before the first commit there is nothing to compare with: what is staged and what is not are counted apart.
      const stats = head ? [await gitHere.diff({ repo, base: "HEAD", stat: true, includeUntracked: true, paths })]
        : await Promise.all([gitHere.diff({ repo, staged: true, stat: true, paths }), gitHere.diff({ repo, stat: true, includeUntracked: true, paths })]);
      if (!live(at)) return;
      const r = withCounts(changes, stats.flatMap((s) => s.files).filter((f) => head || f.untracked || changes.some((c) => c.path === f.path && c.staged === "all")));
      tell({ changes: r.changes, total: state.total - r.stagedOnly.length, stagedOnly: head ? r.stagedOnly : [], counted: true, git: same(head && state.all.length <= MOST_FILES ? stats[0] : undefined) });
    } catch { if (live(at)) tell({ counted: true }); /* the files are listed all the same, without their counts */ }
  };

  const once = async () => {
    const at = turn;
    if (ed().folderTaken()) return;
    loadKept(at);
    let status: Awaited<ReturnType<typeof gitHere.status>>;
    try { status = await gitHere.status(); } catch (e) {
      if (!live(at)) return;
      const shut = shutOut(e);
      tell(shut ? { ...START, kept: state.kept, seen: "shut", shut, git: { error: e } } : { git: { ...state.git, error: e }, stale: plainTrouble(e, "Could not look at the changes in this folder.") });
      return;
    }
    const folder = await readFolder();
    if (!live(at)) return;
    const all = changesOf(status), shown = all.slice(0, MOST_FILES), was = new Map(state.changes.map((c) => [c.path, c]));
    // "Nothing is left to commit" holds until something changes again.
    const old = !state.busy && (state.said?.stopped ? status.head !== state.head || !all.length : state.said?.tone === "done" && (all.length > state.total || shown.some((c) => !was.has(c.path))));
    tell({
      ...(old ? { said: null } : {}), seen: "repo", shut: null, stale: null, repo: status.repo, branch: status.branch, head: status.head, upstream: status.upstream, ahead: status.ahead, behind: status.behind,
      doing: folder.doing, remote: folder.remote, total: all.length, all, counted: false,
      git: { status, ...(folder.refs ? { refs: folder.refs } : {}), ...(state.git.diff && state.git.status?.head === status.head ? { diff: state.git.diff } : {}) },
      // The old counts stay until the new ones are in, so the list does not blink.
      changes: shown.map((c) => { const b = was.get(c.path); return b && c.added === undefined ? { ...c, added: b.added, removed: b.removed, binary: b.binary } : c; }),
    });
    prune();
    if (folder.doing && folder.merge && !message && !wrote) {
      const text = await fsx.read(repoHere.git("MERGE_MSG")).then(suggested, () => "");
      if (live(at) && text && !message && !wrote) { message = text; tell({}); }
    }
    if (counting || wanted) await count(at, status.repo, status.head, shown);
    if (live(at)) await sinceStopped(at);
  };

  // ---------------------------------------------------------------- a check that stopped a commit
  /** How the files read now. A long one, or one that is no text, goes by its size and time. */
  const marksOf = async (paths: readonly string[]): Promise<Marks> => new Map(await Promise.all(paths.slice(0, MOST_MARKS).map(async (path): Promise<[string, string]> => {
    try {
      const st = await fsx.stat(path);
      if (st.exists === false || st.kind !== "file") return [path, ""];
      return [path, st.size > MAX_OPEN_BYTES ? `${st.size} ${st.mtime}` : await fsx.read(path).then(textHash, () => `${st.size} ${st.mtime}`)];
    } catch { return [path, ""]; }
  })));
  const pathsNow = () => state.all.filter((c) => c.kind !== "repo").map((c) => c.path);
  /** When git last wrote a message down (0: never); null in a linked worktree, which has no folder of git's here. */
  const wroteAt = async (): Promise<number | null> => { const l = await fsx.list(repoHere.git()).catch(() => null); return l?.length ? l.find((e) => e.name === "COMMIT_EDITMSG")?.mtime ?? 0 : null; };
  /** Which files were changed when the check had said no, and how they read. */
  let sealed: { marks: Marks; paths: string } = { marks: new Map(), paths: "" };
  const seal = async (): Promise<Marks> => { const marks = await marksOf(pathsNow()); sealed = { marks, paths: pathsNow().join("\n") }; return marks; };
  const sinceStopped = async (at: number) => {
    const said = state.said, stopped = said?.stopped;
    if (!stopped || stopped.since || state.busy) return;
    const now = await marksOf(pathsNow()), moved = pathsNow().join("\n") !== sealed.paths || movedBetween(sealed.marks, now).some((p) => sealed.marks.has(p));
    if (moved && live(at) && state.said === said) tell({ said: { ...said, stopped: { ...stopped, since: true } } });
  };

  const look = (now = false): Promise<void> => {
    if (running) { again = true; return running; }
    const rest = now ? 0 : restUntil - Date.now();
    clearTimeout(waiting);
    if (rest > 0) { waiting = setTimeout(() => { void look(true); }, rest); return Promise.resolve(); }
    const began = Date.now();
    running = (async () => {
      do { again = false; await once(); } while (again);
    })().finally(() => { running = null; restUntil = Date.now() + Math.min(MOST_REST_MS, (Date.now() - began) * REST); });
    return running;
  };
  /** A look that surely began after now. */
  const lookAfter = async () => { if (running) { again = true; await running; } else await look(true); };

  // ---------------------------------------------------------------- kept on this device
  const keptOf = (): Kept => { const ws = ed().workspace(); return { ws, key: repoHere.dir ? `${ws}:${repoHere.dir}` : ws }; };
  const loadKept = (at: number) => {
    const kept = keptOf(), { ws, key } = kept;
    if (loadedFor?.key === key) return;
    loadedFor = kept;
    void store()?.get(PUT_KEY + key, ws).then((v) => {
      const kept = readKept(v, Date.now()).filter(isPutBack), all = (v as { kept?: unknown } | null | undefined)?.kept;
      if (!live(at) || state.kept.length) return;
      if (kept.length) { tell({ kept }); prune(); }
      if (Array.isArray(all) && all.length > kept.length) keep(kept); // a text past its ten minutes does not stay
    }).catch(() => {});
    loading = Promise.resolve(store()?.get(MESSAGE_KEY + key, ws)).then((v) => { if (live(at) && typeof v === "string" && v && !message && !wrote) { message = v; tell({}); } }).catch(() => {});
  };
  /** A put-back whose file was changed again since has nothing left to undo. */
  const prune = () => {
    if (!state.kept.length || state.busy) return;
    const moved = new Set(state.all.map((c) => c.path)), kept = state.kept.filter((k) => !moved.has(k.path));
    if (kept.length < state.kept.length) keep(kept);
  };
  const keep = (kept: PutBack[]) => {
    tell({ kept });
    const { ws, key } = keptOf(), small = kept.filter((k) => keepable(k.before));
    void (small.length ? store()?.set(PUT_KEY + key, { v: 1, kept: small }, ws) : store()?.delete(PUT_KEY + key, ws))?.catch(() => {});
  };
  const putMessage = ({ ws, key }: Kept) => { clearTimeout(messageTimer); void (message.trim() ? store()?.set(MESSAGE_KEY + key, message, ws) : store()?.delete(MESSAGE_KEY + key, ws))?.catch(() => {}); };

  // ---------------------------------------------------------------- the presses
  /** One press at a time, and its end is said only where it began. */
  let pressed: Promise<void> = Promise.resolve();
  const press = (busy: NonNullable<CommitState["busy"]>, run: (at: number) => Promise<Said | null>): Promise<void> => { const p = pressNow(busy, run); if (state.busy) pressed = p; return p; };
  const pressNow = async (busy: NonNullable<CommitState["busy"]>, run: (at: number) => Promise<Said | null>): Promise<void> => {
    if (state.busy || ed().folderTaken()) return;
    const at = turn;
    tell({ busy, said: null });
    const said = await run(at).catch((e): Said => { const t = plainTrouble(e, "That did not work."); return { text: t.text, tone: "note", trouble: t }; });
    if (at !== turn) return;
    tell({ busy: null, said });
    prune();
    if (!counting && said) mini.ui.toast(said.text); // the view was closed meanwhile, so it is said there
  };
  const troubled = (trouble: Trouble): Said => ({ text: trouble.text, tone: "note", trouble });
  const quiet = (p: Promise<unknown>): Promise<unknown> => p.catch(() => {});
  const there = async (path: string): Promise<boolean> => { try { return (await fsx.stat(path)).exists !== false; } catch (e) { if (isGone(e)) return false; throw e; } };
  /** The text of a file, or null when it is not text or too long to keep. */
  const textOf = async (path: string): Promise<string | null> => {
    const st = await fsx.stat(path);
    if (st.exists === false || st.kind !== "file" || st.size > MAX_OPEN_BYTES) return null;
    try { return await fsx.read(path); } catch (e) { if (isNotText(e)) return null; throw e; }
  };

  return {
    state: () => state,
    subscribe: (fn) => { fns.add(fn); return () => { fns.delete(fn); }; },
    look,
    watchCounts: (on) => { counting = on; if (on) void look(true); },
    wantCounts: (on) => { wanted = on; if (on && !state.counted) void look(true); },
    reset() {
      if (loadedFor !== null && messageTimer !== undefined) putMessage(loadedFor);
      turn++; clearTimeout(waiting); again = false; restUntil = 0; config = null; message = ""; wrote = false; loadedFor = null;
      tell(START);
    },
    message: () => message,
    ready: async () => { await look(true); await loading; },
    setMessage(text) {
      message = text; wrote = true;
      const ws = keptOf();
      clearTimeout(messageTimer);
      messageTimer = setTimeout(() => { messageTimer = undefined; putMessage(ws); }, 600);
    },
    async diff(c) {
      if (c.kind === "repo") return { rows: [], note: "It has its own changes and commits." };
      if (c.kind === "new" || !state.head) {
        const text = c.kind === "deleted" ? "" : await textOf(c.path);
        return text === null || text.includes("\0") ? { rows: [], binary: true } : newRows(text);
      }
      const d = await gitHere.diff({ repo: state.repo, base: "HEAD", paths: c.paths });
      return rowsOf(d.patch ?? "", d.truncated);
    },
    async commit(paths, text, ask) {
      const said = tidyMessage(text);
      let made = false;
      if (state.busy === "putting") await pressed; // a file being put back is over in a moment, so the press is not lost
      await press("saving", async (at) => {
        const wanted = new Set(paths);
        for (const path of paths) {
          if (!ed().unsaved(path)) continue;
          const ok = await ed().save(path);
          if (at !== turn) return null;
          if (!ok && ed().unsaved(path)) return { tone: "note", text: `${basename(path)} could not be saved, so nothing was committed. Open it to see why.` };
        }
        // What is about to be committed is looked at once more: a file may have come, gone or been staged since it was shown.
        await lookAfter();
        if (!live(at)) return null;
        const s = state, chosen = s.changes.filter((c) => wanted.has(c.path));
        if (s.shut || s.stale) return troubled((s.shut ?? s.stale) as Trouble);
        if (s.changes.some((c) => c.kind === "conflict")) return { tone: "note", text: "A file is in conflict, so git takes no commit until it is settled." };
        if (!chosen.length && s.doing !== "merge") return { tone: "note", text: "These files read as they did at your last commit, so there was nothing to commit." };
        let plan = planOf(chosen, s.doing);
        // Staged to be no longer followed, with the file still there: naming it would put it back in. Only the staged state can say it.
        const loose: Change[] = [];
        if (!s.doing) for (const c of chosen) if (c.kind === "deleted" && c.staged === "all" && await there(c.path)) loose.push(c);
        if (loose.length) {
          if (s.stagedOnly.length || s.all.some((c) => c.staged !== "no" && (c.staged === "part" || !wanted.has(c.path)))) {
            return { tone: "note", text: `${basename(loose[0]?.path ?? "")} was staged so that git stops following it while the file stays. That goes in only together with everything else that is staged: tick those files too, or commit in Terminal.` };
          }
          plan = planOf(chosen, "merge");
        }
        if (ask && (!await ask(chosen) || !live(at))) return null;
        tell({ busy: "committing" });
        const before = await marksOf(pathsNow()), told = await wroteAt(), known = new Set(pathsNow());
        /** What reads otherwise than before the check ran. */
        const byCheck = async () => movedBetween(before, await seal()).filter((p) => before.has(p) || !known.has(p));
        const fresh = new Set(s.changes.filter((c) => c.staged === "no").flatMap((c) => c.paths)), added = plan.add.filter((p) => fresh.has(p));
        const takeOut = () => (added.length ? quiet(gitHere.unstage({ repo: s.repo, paths: added })) : undefined);
        let short: string;
        try {
          if (plan.add.length) await gitHere.stage({ repo: s.repo, paths: plan.add });
          const commit = await gitHere.commit({ repo: s.repo, message: said, ...(plan.paths.length ? { paths: plan.paths } : {}) });
          short = commit?.short ?? "";
        } catch (e) {
          await takeOut();
          ed().after(); // a hook may have changed files before it said no
          await lookAfter();
          const trouble = commitTrouble(e);
          if (trouble.kind !== "hook") return troubled(trouble);
          const wrote = await wroteAt(), by = stoppedBy(told === null || wrote === null ? null : wrote !== told, trouble.output ?? "");
          const changed = await byCheck();
          return { tone: "note", text: trouble.output || changed.length ? STOPPED_TEXT[by] : trouble.text, trouble, stopped: { by, files: chosen.map((c) => c.path), message: said, changed, since: false } };
        }
        made = true;
        if (at !== turn) return null;
        message = ""; wrote = false; putMessage(keptOf());
        ed().after();
        await lookAfter();
        if (!live(at)) return null;
        const left = state.total, late = left ? (await byCheck()).filter((p) => wanted.has(p)) : [];
        return { tone: "done", text: `${s.doing === "merge" ? "Finished the merge" : `Committed ${filesWord(chosen.length)}${s.branch ? ` to ${s.branch}` : short ? ` as ${short}` : ""}`}. ${left ? `${filesWord(left)} left.` : "Nothing is left to commit."}${late.length ? ` ${filesNamed(late)} changed while a check ran, and that is not in the commit.` : ""}` };
      });
      return made;
    },
    async send() {
      await press("sending", async (at) => {
        const { branch, ahead, upstream } = state;
        await lookAfter();
        if (!live(at)) return null;
        if (state.branch !== branch || !branch) return { tone: "note", text: `The branch changed to ${state.branch ?? "none"} meanwhile, so nothing was sent.` };
        try { await gitHere.push({ repo: state.repo }); } catch (e) { return troubled(sendTrouble(e)); }
        await lookAfter();
        return { tone: "done", text: upstream && ahead ? `Sent ${commitsWord(ahead)} to GitHub.` : `Sent ${branch} to GitHub.` };
      });
    },
    async markFixed(c) {
      await press("putting", async () => {
        const text = await there(c.path) ? await textOf(c.path) : null;
        if (text !== null && /^(?:<{7}|>{7})(?: |$)/m.test(text)) return { tone: "note", text: `${basename(c.path)} still has the lines git put around the two versions (<<<<<<< and >>>>>>>). Take them out first.` };
        if (ed().unsaved(c.path)) return { tone: "note", text: `${basename(c.path)} has edits that are not saved. Save it first.` };
        await gitHere.stage({ repo: state.repo, paths: c.paths });
        await lookAfter();
        return { tone: "done", text: `Marked ${basename(c.path)} as fixed.` };
      });
    },
    canUndo: async (c) => (c.kind === "deleted" ? true : (await textOf(c.path).catch(() => null)) !== null),
    async putBack(c, undoable) {
      await press("putting", async (at) => {
        const repo = state.repo, name = basename(c.path), staged = c.staged !== "no";
        const before = c.kind === "deleted" ? "" : await textOf(c.path);
        if (before === null && undoable) return { tone: "note", text: `${name} changed meanwhile, so it was left as it is.` };
        if (!live(at)) return null;
        // Staged as removed, with the file still there (one git is told to ignore, say): git follows it again, and the file is not touched.
        const loose = c.kind === "deleted" && await there(c.path);
        if (staged) await gitHere.unstage({ repo, paths: c.paths });
        if (loose) { await lookAfter(); return { tone: "done", text: `git follows ${name} again. The file was not touched.` }; }
        if (c.kind === "renamed" && c.from) await gitHere.discard({ repo, paths: [c.from] });
        if (c.kind === "new" || c.kind === "renamed") await mini.fs.remove(toHostPath(c.path));
        else await gitHere.discard({ repo, paths: c.paths });
        ed().after();
        if (before !== null) {
          const now = c.kind === "new" ? "" : await textOf(c.from ?? c.path).catch(() => null) ?? "";
          if (at !== turn) return null;
          const entry: PutBack = { id: Math.random().toString(36).slice(2, 12), path: c.path, before, writtenHash: textHash(now), at: Date.now(), kind: c.kind, paths: c.paths, staged: c.staged === "all" };
          keep(withKept(state.kept, entry) as PutBack[]);
        }
        await lookAfter();
        // One that can be undone is said beside its Undo.
        return before !== null ? null : { tone: "done", text: c.kind === "new" ? `Deleted ${name}.` : `Put ${name} back as it was at your last commit.` };
      });
    },
    async undo(id) {
      const k = state.kept.find((x) => x.id === id);
      if (!k) return;
      await press("putting", async (at) => {
        const name = basename(k.path), from = k.kind === "renamed" ? k.paths[0] : undefined;
        const drop = () => keep(withoutKept(state.kept, id) as PutBack[]);
        const left = (why: string): Said => { drop(); return { tone: "note", text: `${name} ${why}, so it was left as it is.` }; };
        const same = async (path: string) => { const now = await there(path) ? await textOf(path) : null; return now !== null && textHash(now) === k.writtenHash; };
        // Only while the folder still reads as the press left it: a later edit is never written over.
        if (k.kind === "new" || k.kind === "renamed") { if (await there(k.path)) return left("is there again"); }
        else if (!await same(k.path)) return left("changed since");
        if (from && !await same(from)) return left("changed since");
        if (at !== turn) return null;
        if (k.kind === "deleted") await mini.fs.remove(toHostPath(k.path));
        else if (k.kind === "changed") await fsx.write(k.path, k.before);
        else await mini.cap("host.fs", "create", { path: toHostPath(k.path), content: k.before, createDirs: true });
        if (from) await mini.fs.remove(toHostPath(from));
        if (at !== turn) return null;
        drop();
        if (k.staged || from) await quiet(gitHere.stage({ repo: state.repo, paths: k.paths }));
        ed().after();
        await lookAfter();
        return { tone: "done", text: k.kind === "deleted" ? `${name} is deleted again.` : k.kind === "new" ? `${name} is back.` : `${name} has your changes again.` };
      });
    },
    during: (run) => press("putting", run),
    hush: () => { if (!state.said?.stopped) tell({ said: null }); },
  };
}
