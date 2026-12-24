// Review and commit (Labs, `labsCommit`): asks git, and does what the person pressed. No component: the status bar, the file
// list's marks and the Changes view all follow the one state kept here. git is asked again when something moved (App.tsx and
// useCommit.ts say when), never on a timer, and one look at a time. Every write names the repository it was shown, so a press
// that lands after a workspace switch is refused by the host instead of reaching another folder.
import { mini } from "@mini/sdk";
import type { GitDiff, GitStatus } from "@mini/types";
import { fsx, isNotText } from "../files";
import { basename, MAX_OPEN_BYTES, toHostPath } from "../paths";
import { keepable, readKept, textHash, withKept, withoutKept, type KeptWrite } from "../undo";
import { reviewPaths } from "../gitchanges/model";
import { draftKey, type Drafts, otherDrafts, readDrafts, withDraft } from "./messages";
import { asChanged, type Change, changesOf, type Doing, doingOf, type FileDiff, filesWord, commitsWord, goingWord, MOST_FILES, newRows, planOf, type Remote, remoteOf, rowsOf, suggested, tidyMessage, urlOf, withCounts } from "./model";
import { makeExactly } from "./exactly";
import { type Part, patchWith, type Picks, withoutPart } from "./parts";
import { PartsRefused, stagedPicks, stageExactly } from "./stageParts";
import { type Marks, movedBetween, filesNamed, STOPPED_TEXT, type Stopped, stoppedBy } from "./stopped";
import { isMain, mainOf, requestPage, requestWord, webPlace } from "./web";
import { commitTrouble, fixTrouble, getTrouble, plainTrouble, reasonOf, sendTrouble, shutOut, splitTrouble, type Trouble } from "./trouble";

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

export interface PutBack extends KeptWrite { kind: Change["kind"]; paths: string[]; staged: boolean; /** Only one change of the file was put back. */ part?: true }
export interface Said { text: string; tone: "done" | "note"; trouble?: Trouble; /** A commit was just made, so it can be taken back here. */ made?: true; /** The file to look at again. */ look?: string; /** A check stopped the commit: kept until the next press, while the person fixes what it said. */ stopped?: Stopped; /** Where this branch can be offered to the others, now that it is there. */ page?: { url: string; word: string } }
/** One file that goes in, whole or only the parts `picks` leaves in. */
export interface Going { path: string; picks?: Picks }
/** The last commit, and whether it may still be changed. The reasons are sentences for the person; null: it can. */
export interface Last { sha: string; subject: string; message: string; amend: string | null; takeBack: string | null }
/** What git itself answered, for the other features that read it (gitchanges/gitFeed.ts), so it is asked once for all of them. */
export interface GitSaid { status?: GitStatus; /** How the files differ from the last commit, once counted; not when there are more than MOST_FILES. */ diff?: GitDiff; /** Why the last look failed. */ error?: unknown }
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
  busy: "saving" | "committing" | "sending" | "getting" | "putting" | null;
  /** Null while it is not known, before the first commit, and where Mini can't change it. */
  last: Last | null;
  /** What is written goes into the last commit instead of a new one. */
  fixing: boolean;
  said: Said | null;
  kept: PutBack[];
}

const START: CommitState = { git: {}, seen: "unknown", shut: null, stale: null, repo: "", branch: null, head: null, upstream: null, ahead: 0, behind: 0, remote: "none", doing: null, total: 0, changes: [], all: [], stagedOnly: [], counted: false, busy: null, last: null, fixing: false, said: null, kept: [] };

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
  /** The message being written, kept while the view is closed and, for the repository and branch, on this device. */
  message(): string;
  setMessage(text: string): void;
  /** Messages to start from, newest first: unused ones of other branches, then those of the last commits. */
  earlier(): Promise<Earlier[]>;
  diff(c: Change): Promise<FileDiff>;
  /** The patch of what goes in, without files that may hold secrets, to be read by the Agent or a model. */
  patchOf(going: readonly Going[]): Promise<string>;
  commit(going: readonly Going[], message: string): Promise<boolean>;
  /** Turn "Add to the last commit" on or off. The message being written for a new commit is kept meanwhile. */
  fix(on: boolean): void;
  takeBack(): Promise<void>;
  send(): Promise<void>;
  /** Bring in what is newer on the other computer. Only ever forward: nothing here is merged or rewritten. */
  get(): Promise<void>;
  /** Ask the other computer what is new there. No file changes. */
  check(): Promise<void>;
  markFixed(c: Change): Promise<void>;
  /** Whether putting `c` back can be undone: its text can be kept. */
  canUndo(c: Change): Promise<boolean>;
  putBack(c: Change, undoable: boolean): Promise<void>;
  /** Put one change of a file back, and keep the rest of them. */
  putBackPart(c: Change, part: Part): Promise<void>;
  undo(id: string): Promise<void>;
  hush(): void;
}

/** `full`: the whole message, when it is longer than its first line. */
export interface Earlier { text: string; full?(): Promise<string> }

const PUT_KEY = "mini.editor.putback.v1:", MESSAGE_KEY = "mini.editor.commitmessage.v1:";
/** Commits whose messages are offered again, and partly staged files whose parts are told apart. */
const EARLIER = 30, MOST_HALVES = 20;
/** A look asked for by a change on disk waits this many times as long as the last one took, so a huge repository is not read all day. */
const REST = 2;
const MOST_REST_MS = 10_000;
/** How many files are read before and after a commit, to say what a check changed. */
const MOST_MARKS = 60;
const store = () => { try { return mini.kv; } catch { return undefined; } };
const isGone = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === "not_found";
const isPutBack = (k: KeptWrite): k is PutBack => { const p = k as Partial<PutBack>; return typeof p.kind === "string" && Array.isArray(p.paths) && p.paths.every((x) => typeof x === "string"); };

export function makeCommitHost(ed: () => EditorSide): CommitHost {
  let state = START, turn = 0, counting = false, wanted = false;
  const fns = new Set<() => void>();
  const tell = (next: Partial<CommitState>) => { state = { ...state, ...next }; for (const fn of fns) fn(); };
  let running: Promise<void> | null = null, again = false, waiting: ReturnType<typeof setTimeout> | undefined, restUntil = 0;
  /** Several commands are changing what git says, and only what they end in is to be seen: no look while this is more than 0. */
  let held = 0, missed = false;
  let config: { mtime: number; remote: Remote; text: string } | null = null;
  const exactly = makeExactly(() => mini.git);
  let message = "", messageTimer: ReturnType<typeof setTimeout> | undefined, wrote = false, loadedFor: string | null = null;
  /** The unused messages, which of them is in the box, and git's own suggestion while it stands there untouched. */
  let drafts: Drafts | null = null, draftAt: string | null = null, offered = "", raw: Promise<unknown> = Promise.resolve();
  /** What the box holds while the last commit is being added to, in the place of `message`. */
  let fixed = "";
  let lastFor = "", earlier: { head: string; list: Promise<Earlier[]> } | null = null, tookBack = "";
  /** Whether what began in `at` still counts: the same workspace and switch, and the folder still the Editor's to read. */
  const live = (at: number): boolean => at === turn && !ed().folderTaken();

  // ---------------------------------------------------------------- what git says
  /** What is under way, and where the branch would be sent, from the repository's own folder. Best effort: a linked worktree has none here. */
  const readFolder = async (): Promise<{ doing: Doing; remote: Remote; merge: boolean }> => {
    const entries = await fsx.list(".git").catch(() => []);
    const names = entries.map((e) => e.name), file = entries.find((e) => e.name === "config");
    if (file && config?.mtime !== file.mtime) { const text = await fsx.read(".git/config").catch(() => ""); config = { mtime: file.mtime, remote: remoteOf(text), text }; }
    if (!file) config = null;
    return { doing: doingOf(names), remote: config?.remote ?? "none", merge: names.includes("MERGE_MSG") };
  };

  const count = async (at: number, repo: string, head: string | null, changes: Change[]) => {
    const same = (diff: GitDiff | undefined): GitSaid => (diff ? { status: state.git.status, diff } : state.git);
    if (!changes.length) { tell({ counted: true, stagedOnly: [], git: same(head ? { files: [], patch: null, truncated: false, additions: 0, deletions: 0, staged: false, base: "HEAD" } : undefined) }); return; }
    const paths = changes.filter((c) => c.kind !== "repo").flatMap((c) => c.paths);
    try {
      // Before the first commit there is nothing to compare with: what is staged and what is not are counted apart.
      const stats = head ? [await mini.git.diff({ repo, base: "HEAD", stat: true, includeUntracked: true, paths })]
        : await Promise.all([mini.git.diff({ repo, staged: true, stat: true, paths }), mini.git.diff({ repo, stat: true, includeUntracked: true, paths })]);
      if (!live(at)) return;
      const r = withCounts(changes, stats.flatMap((s) => s.files).filter((f) => head || f.untracked || changes.some((c) => c.path === f.path && c.staged === "all")));
      tell({ changes: r.changes, total: state.total - r.stagedOnly.length, stagedOnly: head ? r.stagedOnly : [], counted: true, git: same(head && state.all.length <= MOST_FILES ? stats[0] : undefined) });
    } catch { if (live(at)) tell({ counted: true }); /* the files are listed all the same, without their counts */ }
  };

  /** What a partly staged file starts with: the parts that are staged. Few files are ever staged that way, so each is looked at. */
  const halves = async (at: number, repo: string, changes: readonly Change[]) => {
    for (const c of changes.filter((x) => x.staged === "part" && x.kind === "changed" && !x.untracks && !x.binary).slice(0, MOST_HALVES)) {
      const picked = await stagedPicks(mini.git, repo, c.path).catch(() => null);
      if (!live(at)) return;
      if (JSON.stringify(picked ?? undefined) !== JSON.stringify(c.picked)) tell({ changes: state.changes.map((x) => { if (x.path !== c.path) return x; const { picked: _was, ...rest } = x; return picked ? { ...rest, picked } : rest; }) });
    }
  };

  /** The last commit and whether it may still be changed: asked when it, or what was sent, is another one. */
  const readLast = async (at: number, repo: string, head: string | null) => {
    const key = `${head} ${state.upstream} ${state.ahead} ${state.behind} ${state.doing}`;
    if (key === lastFor) return;
    lastFor = key;
    if (!head) { tell({ last: null }); return; }
    const put = (c: { subject: string; message: string }, amend: string | null, takeBack: string | null) => { if (live(at) && state.head === head) tell({ last: { sha: head, subject: c.subject, message: c.message, amend, takeBack } }); };
    try { put((await mini.git.uncommit({ repo, head, dryRun: true })).uncommitted, null, null); } catch (e) {
      const why = fixTrouble(e);
      if (!why) { if (live(at)) { if (reasonOf(e)) lastFor = ""; tell({ last: null }); } return; }
      // A merge can't be taken back, but its message can be changed.
      if (reasonOf(e) === "merge_commit") { await mini.git.amend({ repo, head, dryRun: true }).then((r) => put(r.commit, null, why), () => {}); return; }
      put({ subject: "", message: "" }, why, why);
    }
  };

  const once = async () => {
    const at = turn;
    if (ed().folderTaken()) return;
    loadKept(at);
    let status: Awaited<ReturnType<typeof mini.git.status>>;
    try { status = await mini.git.status(); } catch (e) {
      if (!live(at)) return;
      const shut = shutOut(e);
      tell(shut ? { ...START, kept: state.kept, seen: "shut", shut, git: { error: e } } : { git: { ...state.git, error: e }, stale: plainTrouble(e, "Could not look at the changes in this folder.") });
      return;
    }
    const [folder, kept] = await Promise.all([readFolder(), raw]);
    if (!live(at)) return;
    const all = changesOf(status), shown = all.slice(0, MOST_FILES), was = new Map(state.changes.map((c) => [c.path, c]));
    // "Nothing is left to commit" holds until something changes again.
    const old = !state.busy && (state.said?.stopped ? status.head !== state.head || !all.length : state.said?.tone === "done" && (all.length > state.total || shown.some((c) => !was.has(c.path))));
    // A choice made for another last commit is no choice for this one.
    const other = state.fixing && status.head !== state.head;
    if (other) fixed = "";
    openDraft(draftKey(status.repo, status.branch), kept, status.head === state.head && state.seen === "repo");
    tell({
      ...(old ? { said: null } : {}), ...(other ? { fixing: false } : {}), ...(status.head !== state.head ? { last: null } : {}),
      seen: "repo", shut: null, stale: null, repo: status.repo, branch: status.branch, head: status.head, upstream: status.upstream, ahead: status.ahead, behind: status.behind,
      doing: folder.doing, remote: folder.remote === "none" && status.upstream ? "other" : folder.remote, total: all.length, all, counted: false,
      git: { status, ...(state.git.diff && state.git.status?.head === status.head ? { diff: state.git.diff } : {}) },
      // The old counts stay until the new ones are in, so the list does not blink.
      changes: shown.map((c) => { const b = was.get(c.path); return b && c.added === undefined ? { ...c, added: b.added, removed: b.removed, binary: b.binary, ...(c.staged === "part" && b.picked ? { picked: b.picked } : {}) } : c; }),
    });
    prune();
    if (folder.doing && folder.merge && !message && !wrote) {
      const text = await fsx.read(".git/MERGE_MSG").then(suggested, () => "");
      if (live(at) && text && !message && !wrote) { message = offered = text; tell({}); }
    } else if (!folder.doing && offered) {
      // The merge was cancelled or finished elsewhere: its message is for nothing here.
      if (message === offered && !wrote) { message = ""; tell({}); }
      offered = "";
    }
    if (counting || wanted) await count(at, status.repo, status.head, shown);
    if (live(at) && counting) await Promise.all([halves(at, status.repo, state.changes), readLast(at, status.repo, status.head)]);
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
  const wroteAt = async (): Promise<number | null> => { const l = await fsx.list(".git").catch(() => null); return l?.length ? l.find((e) => e.name === "COMMIT_EDITMSG")?.mtime ?? 0 : null; };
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
    if (held) { missed = true; return Promise.resolve(); }
    if (running) { again = true; return running; }
    const rest = now ? 0 : restUntil - Date.now();
    clearTimeout(waiting);
    if (rest > 0) { waiting = setTimeout(() => { void look(true); }, rest); return Promise.resolve(); }
    const began = Date.now();
    running = (async () => {
      do { again = false; await once(); } while (again && !held);
    })().finally(() => { running = null; restUntil = Date.now() + Math.min(MOST_REST_MS, (Date.now() - began) * REST); });
    return running;
  };
  /** A look that surely began after now. */
  const lookAfter = async () => { if (held) missed = true; else if (running) { again = true; await running; } else await look(true); };
  const hold = () => {
    let mine = true;
    held++;
    return () => { if (!mine) return; mine = false; if (!--held && missed) { missed = false; void look(true); } };
  };

  // ---------------------------------------------------------------- kept on this device
  const loadKept = (at: number) => {
    const ws = ed().workspace();
    if (loadedFor === ws) return;
    loadedFor = ws;
    void store()?.get(PUT_KEY + ws, ws).then((v) => {
      const kept = readKept(v, Date.now()).filter(isPutBack), all = (v as { kept?: unknown } | null | undefined)?.kept;
      if (!live(at) || state.kept.length) return;
      if (kept.length) { tell({ kept }); prune(); }
      if (Array.isArray(all) && all.length > kept.length) keep(kept); // a text past its ten minutes does not stay
    }).catch(() => {});
    raw = Promise.resolve(store()?.get(MESSAGE_KEY + ws, ws)).catch(() => undefined);
  };
  /**
   * Put the message of the branch that is open now into the box. A branch started from here (`moved`: the last commit is the same)
   * takes what is being written along, since it is about the same changes.
   */
  const openDraft = (key: string, kept: unknown, moved: boolean) => {
    if (draftAt === key && drafts) return;
    const first = !drafts, now = Date.now();
    drafts ??= readDrafts(kept, key, now);
    const typed = message.trim() && message !== offered ? message : "", own = drafts.drafts[key]?.text ?? "";
    if (draftAt !== null) drafts = withDraft(drafts, draftAt, moved && !own ? "" : typed, now);
    draftAt = key;
    if (!(first && wrote)) { message = own || (moved ? typed : ""); wrote = false; }
    drafts = withDraft(drafts, key, message, now);
    if (!first) keepDrafts(ed().workspace());
  };
  /** A put-back whose file was changed again since has nothing left to undo. */
  const prune = () => {
    if (!state.kept.length || state.busy) return;
    const moved = new Set(state.all.map((c) => c.path)), kept = state.kept.filter((k) => k.part || !moved.has(k.path)); // of one part the rest is still there, and Undo looks for itself
    if (kept.length < state.kept.length) keep(kept);
  };
  const keep = (kept: PutBack[]) => {
    tell({ kept });
    const ws = ed().workspace(), small = kept.filter((k) => keepable(k.before));
    void (small.length ? store()?.set(PUT_KEY + ws, { v: 1, kept: small }, ws) : store()?.delete(PUT_KEY + ws, ws))?.catch(() => {});
  };
  const keepDrafts = (ws: string) => { if (drafts) void (Object.keys(drafts.drafts).length ? store()?.set(MESSAGE_KEY + ws, drafts, ws) : store()?.delete(MESSAGE_KEY + ws, ws))?.catch(() => {}); };
  const putMessage = (ws: string) => { clearTimeout(messageTimer); messageTimer = undefined; if (drafts && draftAt !== null) { drafts = withDraft(drafts, draftAt, message === offered ? "" : message, Date.now()); keepDrafts(ws); } };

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
  /** What to say when the other side has commits that are not here: the send line above the box has the press, or the way out. */
  const apart = (): Said => (state.ahead ? troubled(splitTrouble(state.ahead, state.behind, state.upstream ?? "the server")) : { tone: "note", text: "Nothing was sent: there are newer commits to get first." });
  const quiet = (p: Promise<unknown>): Promise<unknown> => p.catch(() => {});
  const there = async (path: string): Promise<boolean> => { try { return (await fsx.stat(path)).exists !== false; } catch (e) { if (isGone(e)) return false; throw e; } };
  /** The text of a file, or null when it is not text or too long to keep. */
  const textOf = async (path: string): Promise<string | null> => {
    const st = await fsx.stat(path);
    if (st.exists === false || st.kind !== "file" || st.size > MAX_OPEN_BYTES) return null;
    try { return await fsx.read(path); } catch (e) { if (isNotText(e)) return null; throw e; }
  };

  /** The page that offers a branch that was just sent: not for the main one, nor where the web address is not known. */
  const pageOf = async (sent: { remote: string; branch: string; upstream: string | null }): Promise<Said["page"]> => {
    const at = webPlace(urlOf(config?.text ?? "", sent.remote) ?? "");
    if (!at || !/^[\w.-]+$/.test(sent.remote)) return undefined;
    const main = await fsx.read(`.git/refs/remotes/${sent.remote}/HEAD`).then((t) => mainOf(t, sent.remote), () => null);
    const branch = sent.upstream?.startsWith(`${sent.remote}/`) ? sent.upstream.slice(sent.remote.length + 1) : sent.branch;
    return isMain(branch, main) ? undefined : { url: requestPage(at, branch), word: requestWord(at) };
  };
  /** Where commits go, in words. */
  const place = (): string => (state.remote === "github" ? "GitHub" : state.upstream?.split("/")[0] || "the server");
  /** Saves the edits of the files that go in. A sentence when one could not be saved. */
  const saveFirst = async (at: number, paths: readonly string[], end: string): Promise<Said | null> => {
    for (const path of paths) {
      if (!ed().unsaved(path)) continue;
      const ok = await ed().save(path);
      if (at !== turn) return null;
      if (!ok && ed().unsaved(path)) return { tone: "note", text: `${basename(path)} could not be saved, so ${end}. Open it to see why.` };
    }
    return null;
  };

  return {
    state: () => state,
    subscribe: (fn) => { fns.add(fn); return () => { fns.delete(fn); }; },
    look,
    watchCounts: (on) => { counting = on; if (on) { lastFor = ""; void look(true); } },
    wantCounts: (on) => { wanted = on; if (on && !state.counted) void look(true); },
    reset() {
      if (loadedFor !== null && messageTimer !== undefined) putMessage(loadedFor);
      turn++; clearTimeout(waiting); again = missed = false; restUntil = 0; config = null; message = offered = fixed = lastFor = tookBack = ""; wrote = false; loadedFor = draftAt = drafts = earlier = null; raw = Promise.resolve();
      tell(START);
    },
    message: () => (state.fixing ? fixed : message),
    setMessage(text) {
      if (state.fixing) { fixed = text; return; }
      message = text; wrote = true;
      const ws = ed().workspace();
      clearTimeout(messageTimer);
      messageTimer = setTimeout(() => putMessage(ws), 600);
    },
    async earlier() {
      const { repo, head } = state, now = head ?? "";
      if (earlier?.head !== now) {
        earlier = { head: now, list: !head ? Promise.resolve([]) : mini.git.log({ repo, limit: EARLIER }).then((all) => all.filter((c) => c.parents.length < 2 && c.subject).map((c) => ({
          text: c.subject, full: () => mini.git.commitInfo({ repo, rev: c.sha }).then((i) => (i.body.trim() ? `${i.subject}\n\n${i.body.trim()}` : i.subject)),
        }))) };
        earlier.list.catch(() => { earlier = null; });
      }
      const unused = [tookBack, ...(drafts && draftAt !== null ? otherDrafts(drafts, draftAt) : [])].filter(Boolean), said = await (earlier as { list: Promise<Earlier[]> }).list, seen = new Set<string>();
      return [...unused.map((text) => ({ text })), ...said].filter((e) => { const k = e.text.trim(); if (seen.has(k)) return false; seen.add(k); return true; });
    },
    async diff(c) {
      if (c.kind === "repo") return { rows: [], note: "It has its own changes and commits." };
      if (c.kind === "new" || !state.head) {
        const text = c.kind === "deleted" ? "" : await textOf(c.path);
        return text === null || text.includes("\0") ? { rows: [], binary: true } : newRows(text);
      }
      const d = await mini.git.diff({ repo: state.repo, base: "HEAD", paths: c.paths });
      const own = c.kind === "changed" && !c.untracks && !state.doing && (c.staged !== "part" || !!c.picked);
      return rowsOf(d.patch ?? "", d.truncated, own ? c.path : undefined);
    },
    async patchOf(going) {
      const { repo, head, all } = state, by = new Map(going.map((g) => [g.path, g])), chosen = all.filter((c) => by.has(c.path));
      const paths = reviewPaths(asChanged(chosen));
      if (!paths.length) return "";
      // Before the first commit there is nothing to compare with: what is staged and what is new are asked for apart.
      const whole = head ? [await mini.git.diff({ repo, base: "HEAD", includeUntracked: true, paths })] : [await mini.git.diff({ repo, staged: true, paths }), await mini.git.diff({ repo, includeUntracked: true, paths })];
      let patch = whole.map((d) => d.patch ?? "").join("");
      const half = chosen.flatMap((c) => { const p = by.get(c.path)?.picks; return p ? [{ path: c.path, off: new Set(p.off) }] : []; });
      if (half.length) patch = patch.split(/^(?=diff --git )/m).map((one) => half.reduce((p, h) => patchWith(p, h.path, h.off), one)).map((p) => (p.endsWith("\n") ? p : `${p}\n`)).join("");
      return patch;
    },
    fix(on) {
      if (state.busy) return;
      if (on && state.last?.amend !== null) { tell({ said: { tone: "note", text: `The last commit stays as it is. ${state.last?.amend ?? "Look again in a moment."}` } }); return; }
      fixed = on ? state.last?.message ?? "" : "";
      tell({ fixing: on, said: null });
    },
    async commit(going, text) {
      const said = tidyMessage(text), paths = going.map((g) => g.path), picks = new Map(going.flatMap((g) => (g.picks ? [[g.path, g.picks] as const] : [])));
      let made = false;
      if (state.busy === "putting") await pressed; // a file being put back is over in a moment, so the press is not lost
      await press("saving", async (at) => {
        const wanted = new Set(paths), { fixing, last } = state;
        const unsaved = await saveFirst(at, paths, "nothing was committed");
        if (unsaved || at !== turn) return unsaved;
        // What is about to be committed is looked at once more: a file may have come, gone or been staged since it was shown.
        await lookAfter();
        if (!live(at)) return null;
        const s = state, chosen = s.changes.filter((c) => wanted.has(c.path));
        if (s.shut || s.stale) return troubled((s.shut ?? s.stale) as Trouble);
        if (s.changes.some((c) => c.kind === "conflict")) return { tone: "note", text: "A file is in conflict, so git takes no commit until it is fixed." };
        if (fixing && (!s.fixing || !last || s.head !== last.sha)) return { tone: "note", text: "There is a newer commit by now, so nothing was added to the last one." };
        if (fixing && !chosen.length && said === tidyMessage(last?.message ?? "")) return { tone: "note", text: "There was nothing to add, and the message is the same." };
        if (!chosen.length && s.doing !== "merge" && !fixing) return { tone: "note", text: "These files read as they did at the last commit, so there was nothing to commit." };
        const half = s.doing ? [] : chosen.flatMap((change) => { const p = picks.get(change.path); return p ? [{ change, picks: p }] : []; });
        if (half.length < picks.size) return { tone: "note", text: "The files changed since you picked their parts, so nothing was committed. Look at them again." };
        let plan = planOf(chosen, s.doing);
        // Staged to be no longer followed, with the file still there: naming it would put it back in. Only the staged state can say it.
        const loose: Change[] = [];
        if (!s.doing) for (const c of chosen) if (c.kind === "deleted" && c.staged === "all" && await there(c.path)) loose.push(c);
        tell({ busy: "committing" });
        // Between the commands git says things that are only half done: the view waits for the end.
        const letGo = hold();
        let short: string, lost: string[] = [];
        const make = async (staged: boolean): Promise<string> => {
          const files = staged || !plan.paths.length ? {} : { paths: plan.paths };
          if (!fixing || !last) return (await mini.git.commit({ repo: s.repo, message: said, ...files }))?.short ?? "";
          return (await mini.git.amend({ repo: s.repo, head: last.sha, message: said, ...(staged ? { staged: true } : files) })).commit.short;
        };
        const before = await marksOf(pathsNow()), told = await wroteAt(), known = new Set(pathsNow());
        /** What reads otherwise than before the check ran. */
        const byCheck = async () => movedBetween(before, await seal()).filter((p) => before.has(p) || !known.has(p));
        try {
          const one = s.doing || !chosen.length ? null : await exactly({ repo: s.repo, head: s.head, message: said, amend: fixing, chosen, picks, untrack: new Set(loose.map((c) => c.path)) });
          if (!one && loose.length && !half.length) {
            if (s.stagedOnly.length || s.all.some((c) => c.staged !== "no" && (c.staged === "part" || !wanted.has(c.path)))) {
              throw new PartsRefused(`${basename(loose[0]?.path ?? "")} was staged so that git stops following it while the file stays. That goes in only together with everything else that is staged: tick those files too, or commit in Terminal.`);
            }
            plan = planOf(chosen, "merge");
          }
          if (one) short = one.short;
          else if (half.length) {
            const back = await stageExactly(mini.git, { repo: s.repo, all: s.all, whole: chosen.filter((c) => !picks.has(c.path)), some: half, there });
            let done = false;
            try { short = await make(true); done = true; } finally { lost = await back(done); }
          } else {
            const fresh = new Set(s.changes.filter((c) => c.staged === "no").flatMap((c) => c.paths)), added = plan.add.filter((p) => fresh.has(p));
            try {
              if (plan.add.length) await mini.git.stage({ repo: s.repo, paths: plan.add });
              short = await make(loose.length > 0);
            } catch (e) { if (added.length) await quiet(mini.git.unstage({ repo: s.repo, paths: added })); throw e; }
          }
        } catch (e) {
          letGo();
          ed().after(); // a hook may have changed files before it said no
          await lookAfter();
          if (e instanceof PartsRefused) return { tone: "note", text: e.message, ...(e.path ? { look: e.path } : {}) };
          const why = fixing ? fixTrouble(e) : "";
          if (why) return { tone: "note", text: `The last commit was not changed. ${why}` };
          const trouble = commitTrouble(e);
          if (trouble.kind !== "hook") return troubled(trouble);
          const wrote = await wroteAt(), by = stoppedBy(told === null || wrote === null ? null : wrote !== told, trouble.output ?? "");
          const changed = await byCheck();
          return { tone: "note", text: trouble.output || changed.length ? STOPPED_TEXT[by] : trouble.text, trouble, stopped: { by, files: chosen.map((c) => c.path), message: said, changed, since: false } };
        }
        letGo();
        made = true;
        if (at !== turn) return null;
        if (fixing) fixed = ""; else { message = ""; wrote = false; tookBack = ""; putMessage(ed().workspace()); }
        if (state.fixing) tell({ fixing: false });
        ed().after();
        await lookAfter();
        if (!live(at)) return null;
        const left = state.total, what = goingWord(chosen.length, half.length), late = left ? (await byCheck()).filter((p) => wanted.has(p)) : [];
        const did = s.doing === "merge" ? "Finished the merge" : fixing ? (chosen.length ? `Added ${what} to the last commit` : "Changed the last commit's message") : `Committed ${what}${s.branch ? ` to ${s.branch}` : short ? ` as ${short}` : ""}`;
        return {
          tone: "done", ...(s.doing || fixing ? {} : { made: true as const }),
          text: `${did}. ${left ? `${filesWord(left)} left.` : "Nothing is left to commit."}${late.length ? ` ${filesNamed(late)} changed while a check ran, and that is not in the commit.` : ""}${lost.length ? ` ${lost.map(basename).join(", ")} could not be staged again as before.` : ""}`,
        };
      });
      return made;
    },
    async takeBack() {
      await press("putting", async (at) => {
        const { last, repo } = state;
        if (!last) return null;
        let took: Awaited<ReturnType<typeof mini.git.uncommit>>;
        try { took = await mini.git.uncommit({ repo, head: last.sha }); } catch (e) {
          await lookAfter();
          const why = fixTrouble(e);
          return why ? { tone: "note", text: `The last commit stays. ${why}` } : troubled(plainTrouble(e, "The last commit could not be taken back. It stays as it is."));
        }
        if (at !== turn) return null;
        const text = took.uncommitted.message, empty = !message.trim();
        if (empty) { message = text; wrote = true; putMessage(ed().workspace()); } else tookBack = text;
        await lookAfter();
        return { tone: "done", text: `Took back “${took.uncommitted.subject}”. Its changes are in the list again, and its message is ${empty ? "in the box" : "under the up arrow in an empty box"}.` };
      });
    },
    async send() {
      await press("sending", async (at) => {
        const { branch, ahead, upstream } = state;
        await lookAfter();
        if (!live(at)) return null;
        if (state.branch !== branch || !branch) return { tone: "note", text: `The branch changed to ${state.branch ?? "none"} meanwhile, so nothing was sent.` };
        const { repo } = state;
        let sent: Awaited<ReturnType<typeof mini.git.pushBranch>>;
        try { sent = await mini.git.pushBranch({ repo }); } catch (e) {
          const why = sendTrouble(e, place());
          // How many there are is only known once they are fetched, which changes no file.
          if (why.kind === "ahead") { await quiet(mini.git.fetch({ repo })); await lookAfter(); if (live(at) && state.behind) return apart(); }
          return troubled(why);
        }
        await lookAfter();
        const to = state.remote === "github" ? "GitHub" : sent.remote, page = await pageOf(sent);
        if (!live(at)) return null;
        return { tone: "done", text: sent.upToDate ? `${to} has all of ${branch} already.` : upstream && ahead ? `Sent ${commitsWord(ahead)} to ${to}.` : `Sent ${branch} to ${to}.`, ...(page ? { page } : {}) };
      });
    },
    async get() {
      await press("getting", async (at) => {
        const { repo } = state;
        let got: Awaited<ReturnType<typeof mini.git.pull>>;
        try { got = await mini.git.pull({ repo }); } catch (e) { await lookAfter(); return at === turn ? troubled(getTrouble(e, place(), state.upstream ?? undefined)) : null; }
        ed().after();
        await lookAfter();
        const n = got.pulled.commits;
        return { tone: "done", text: n ? `Got ${commitsWord(n)} from ${place()}.` : "There was nothing newer to get." };
      });
    },
    async check() {
      await press("getting", async (at) => {
        try { await mini.git.fetch({ repo: state.repo }); } catch (e) { await lookAfter(); return at === turn ? troubled(getTrouble(e, place(), state.upstream ?? undefined)) : null; }
        await lookAfter();
        if (!live(at)) return null;
        return state.behind ? null : { tone: "done", text: `There is nothing newer on ${place()}.` };
      });
    },
    async markFixed(c) {
      await press("putting", async () => {
        const text = await there(c.path) ? await textOf(c.path) : null;
        if (text !== null && /^(?:<{7}|>{7})(?: |$)/m.test(text)) return { tone: "note", text: `${basename(c.path)} still has the lines git put around the two versions (<<<<<<< and >>>>>>>). Take them out first.` };
        if (ed().unsaved(c.path)) return { tone: "note", text: `${basename(c.path)} has edits that are not saved. Save it first.` };
        await mini.git.stage({ repo: state.repo, paths: c.paths });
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
        if (staged) await mini.git.unstage({ repo, paths: c.paths });
        if (loose) { await lookAfter(); return { tone: "done", text: `git follows ${name} again. The file was not touched.` }; }
        if (c.kind === "renamed" && c.from) await mini.git.discard({ repo, paths: [c.from] });
        if (c.kind === "new" || c.kind === "renamed") await mini.fs.remove(toHostPath(c.path));
        else await mini.git.discard({ repo, paths: c.paths });
        ed().after();
        if (before !== null) {
          const now = c.kind === "new" ? "" : await textOf(c.from ?? c.path).catch(() => null) ?? "";
          if (at !== turn) return null;
          const entry: PutBack = { id: Math.random().toString(36).slice(2, 12), path: c.path, before, writtenHash: textHash(now), at: Date.now(), kind: c.kind, paths: c.paths, staged: c.staged === "all" };
          keep(withKept(state.kept, entry) as PutBack[]);
        }
        await lookAfter();
        // One that can be undone is said beside its Undo.
        return before !== null ? null : { tone: "done", text: c.kind === "new" ? `Deleted ${name}.` : `Put ${name} back as it was at the last commit.` };
      });
    },
    async putBackPart(c, part) {
      await press("putting", async (at) => {
        const { repo } = state, name = basename(c.path), left = (why: string): Said => ({ tone: "note", text: `${name} ${why}, so it was left as it is.` });
        if (ed().unsaved(c.path)) return left("has edits that are not saved");
        const before = await textOf(c.path), after = before === null ? null : withoutPart(before, part);
        if (before === null || after === null) { await lookAfter(); return left("changed meanwhile"); }
        if (!live(at) || ed().unsaved(c.path)) return null;
        await fsx.write(c.path, after);
        // All of it was staged as it was on disk, and still is.
        if (c.staged === "all") await quiet(mini.git.stage({ repo, paths: c.paths }));
        ed().after();
        if (at !== turn) return null;
        keep(withKept(state.kept, { id: Math.random().toString(36).slice(2, 12), path: c.path, before, writtenHash: textHash(after), at: Date.now(), kind: "changed", paths: c.paths, staged: c.staged === "all", part: true } as PutBack) as PutBack[]);
        await lookAfter();
        return null; // said beside its Undo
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
        if (k.staged || from) await quiet(mini.git.stage({ repo: state.repo, paths: k.paths }));
        ed().after();
        await lookAfter();
        return { tone: "done", text: k.part ? `${name} has that change again.` : k.kind === "deleted" ? `${name} is deleted again.` : k.kind === "new" ? `${name} is back.` : `${name} has your changes again.` };
      });
    },
    hush: () => { if (!state.said?.stopped) tell({ said: null }); },
  };
}
