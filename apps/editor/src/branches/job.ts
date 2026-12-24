// Switch branches from the Editor (Labs, `labsBranches`): the list, and what each press does. No component. Git is only
// written to, and the server only talked to, by a press. Every call names the repository it was shown, so a press that lands
// after a workspace switch is refused by the host instead of reaching another folder.
import { mini } from "@mini/sdk";
import type { GitBranch, GitDiffFile, GitStash } from "@mini/types";
import type { FileDiff } from "../commit/model";
import { newRows, rowsOf as rowsOfPatch } from "../commit/model";
import type { RepoLook } from "./repo";
import { ASIDE_BEFORE, asideTitle, type BranchRow, commits, files, named, readRecent, rowsOf, withRecent } from "./model";
import { type Doing, type Stop, stopOf, unsavedStop, type Way } from "./trouble";

/** What this needs of the Editor (App.tsx). */
export interface EditorSide {
  workspace(): string;
  folderTaken(): boolean;
  /** Open files with edits that are not on disk; drafts that never were a file are not among them. */
  unsaved(): string[];
  /** Save an open file; false when it could not be saved. */
  save(path: string): Promise<boolean>;
  /** Files changed on disk: read the open ones and the list again. */
  after(): Promise<void> | void;
  /** Open the first file that clashes. */
  settle(paths: readonly string[]): void;
  /** Whether a merge that stopped can be finished here: with the bar over the file, or in Changes. */
  canFinish(): boolean;
}

export interface Busy { doing: Doing; branch: string }
export interface BranchState {
  rows: BranchRow[];
  /** The list has been read once in this workspace. */
  listed: boolean;
  /** Put aside, newest first; `null` until read. */
  aside: GitStash[] | null;
  busy: Busy | null;
  /** What the last press could not do, and the press itself, for "put aside, then". */
  stop: (Stop & { doing: Doing; row?: BranchRow; name?: string }) | null;
  /** What the last press did, when the menu stays open. */
  said: string | null;
}
const START: BranchState = { rows: [], listed: false, aside: null, busy: null, stop: null, said: null };

export interface AsideFile extends GitDiffFile { /** The commit that has it: new files are kept apart from the changed ones. */ rev: string }

export interface BranchHost {
  state(): BranchState;
  subscribe(fn: () => void): () => void;
  /** Read the list, and what is aside, again. */
  read(): Promise<void>;
  readAside(): Promise<void>;
  /** The branch that is open changed, whoever did it. */
  opened(branch: string | null): void;
  /** Each answers whether it was done. */
  switchTo(row: BranchRow): Promise<boolean>;
  start(name: string): Promise<boolean>;
  bring(row: BranchRow): Promise<boolean>;
  /** Fetch, and move the open branch forward when it follows one on the server. */
  get(): Promise<boolean>;
  send(to?: string): Promise<boolean>;
  putAside(): Promise<boolean>;
  bringBack(s: GitStash): Promise<boolean>;
  throwAway(s: GitStash): Promise<boolean>;
  remove(row: BranchRow): Promise<boolean>;
  /** Take a way out of the last refusal. */
  way(w: Way): Promise<boolean>;
  asideFiles(s: GitStash): Promise<AsideFile[]>;
  asideDiff(f: AsideFile): Promise<FileDiff>;
  hush(): void;
  /** Whether the menu shows: what is done after it was closed is said in a line at the edge instead. */
  watch(on: boolean): void;
  reset(): void;
}

const RECENT_KEY = "mini.editor.branches.v1:";
const store = () => { try { return mini.kv; } catch { return undefined; } };
/** `path` for a pathspec: a name that begins like an option gets its folder in front. */
const spec = (path: string): string => (/^[-:]/.test(path) ? `./${path}` : path);

export function makeBranchHost(ed: () => EditorSide, look: RepoLook): BranchHost {
  let state = START, turn = 0, seen = false, recent: string[] = [], recentOf: string | null = null, branches: GitBranch[] = [];
  const fns = new Set<() => void>();
  const tell = (next: Partial<BranchState>) => { state = { ...state, ...next }; for (const fn of fns) fn(); };
  const live = (at: number): boolean => at === turn && !ed().folderTaken();
  const draw = () => { const now = look.state(); tell({ rows: rowsOf(branches.map((b) => (b.remote ? b : { ...b, current: b.name === now.branch, ...(b.name === now.branch && b.ahead !== undefined ? { ahead: now.ahead, behind: now.behind } : {}) })), recent) }); };

  const loadRecent = async (at: number) => {
    const ws = ed().workspace();
    if (recentOf === ws) return;
    recentOf = ws;
    const had = readRecent(await store()?.get(RECENT_KEY + ws, ws).catch(() => null));
    if (live(at)) recent = [...recent, ...had.filter((x) => !recent.includes(x))];
  };
  let reading = 0;
  const read = async (): Promise<void> => {
    const at = turn, mine = ++reading, fresh = () => live(at) && mine === reading;
    void readAside();
    await loadRecent(at);
    const repo = look.state().repo || undefined;
    try {
      // The names first: what is to send and to get takes git a while in a repository with many branches.
      if (!state.listed) { const quick = await mini.git.branches({ repo, remote: true }); if (!fresh()) return; branches = quick.branches; draw(); tell({ listed: true }); }
      const all = await mini.git.branches({ repo, remote: true, details: true });
      if (!fresh()) return;
      branches = all.branches;
      draw();
      tell({ listed: true });
    } catch (e) { if (fresh() && !state.listed) tell({ listed: true, stop: { ...stopOf(e, "switch", { branch: "", open: null }), text: "The branches could not be read.", doing: "switch" } }); }
  };
  const readAside = async (): Promise<void> => {
    const at = turn;
    try { const aside = await mini.git.stashList({ repo: look.state().repo || undefined }); if (live(at)) tell({ aside }); } catch { /* what is known stays */ }
  };

  /** One press at a time. A press that ends in another workspace says nothing. */
  const press = async (doing: Doing, branch: string, run: (at: number, repo: string) => Promise<string | null | false>, again?: { row?: BranchRow; name?: string }): Promise<boolean> => {
    if (state.busy || ed().folderTaken()) return false;
    const at = turn, { repo, branch: open } = look.state();
    tell({ busy: { doing, branch }, stop: null, said: null });
    let said: string | null | false = false, stop: BranchState["stop"] = null;
    try { said = await run(at, repo); if (said === false) stop = state.stop; }
    catch (e) {
      stop = { ...stopOf(e, doing, { branch, open }), doing, ...again };
      if (at === turn) { await ed().after(); await look.now(); if (doing !== "aside") void read(); } // a check of the person's own may have changed files before it said no
    }
    if (at !== turn) return false;
    tell({ busy: null, stop, said: said || null });
    if (!seen && (stop || said)) mini.ui.toast(stop ? stop.text : said || "");
    return !stop && said !== false;
  };
  /** Everything a press may have moved is looked at again. */
  const settled = async (at: number) => { await ed().after(); await look.now(); if (at === turn) void read(); };

  /** Open files with unsaved edits that `ref` has another version of. When git can't say, all of them count. */
  const atRisk = async (repo: string, ref: string): Promise<string[]> => {
    const open = ed().unsaved();
    if (!open.length) return [];
    try { const d = await mini.git.diff({ repo, base: "HEAD", to: ref, stat: true }), moved = new Set(d.files.flatMap((f) => [f.path, ...(f.oldPath ? [f.oldPath] : [])])); return d.truncated ? open : open.filter((p) => moved.has(p)); } catch { return open; }
  };
  const notSaved = (path: string): Stop => ({ text: `${named([path])} could not be saved, so nothing was put aside. Open it to see why.`, ways: [] });
  const saveAll = async (): Promise<string | null> => {
    for (const path of ed().unsaved()) if (!await ed().save(path) && ed().unsaved().includes(path)) return path;
    return null;
  };
  /**
   * Put all changes aside, run, and bring them back: also when it was not done, so nothing is left lying aside after a
   * refusal. With `hold` they stay aside, and it says until when.
   */
  const asideThen = async (at: number, repo: string, message: string, run: () => Promise<{ said: string | false; hold?: string }>): Promise<string | null | false> => {
    const failed = await saveAll();
    if (at !== turn) return null;
    if (failed) { tell({ stop: { ...notSaved(failed), doing: state.busy?.doing ?? "aside" } }); return false; }
    const kept = (await mini.git.stashSave({ repo, message: `${ASIDE_BEFORE}${message}` })).stash;
    const back = async () => (kept ? (await mini.git.stashRestore({ repo, ref: kept.sha })).restored.conflicts : []);
    let r: Awaited<ReturnType<typeof run>>;
    try { r = await run(); } catch (e) { await back().catch(() => {}); throw e; }
    if (r.said === false) { await back().catch(() => {}); return false; }
    if (!kept) return r.said;
    if (r.hold) return `${r.said} ${r.hold}`;
    try {
      const clash = await back();
      if (!clash.length) return `${r.said} Your changes are back.`;
      await ed().after();
      ed().settle(clash);
      return `${r.said} Your changes clash with it in ${named(clash)}, so both versions are in the text.`;
    } catch { return `${r.said} Your changes are still put aside: bring them back from the branch menu.`; }
  };

  const goTo = async (repo: string, row: BranchRow): Promise<string> => {
    await (row.place === "server" ? mini.git.switchBranch({ repo, branch: row.name, create: true, from: row.ref }) : mini.git.switchBranch({ repo, branch: row.name }));
    return `You are on ${row.name} now.`;
  };
  const bringIn = async (repo: string, row: BranchRow): Promise<string | false> => {
    const open = look.state().branch ?? "";
    let clash: string[];
    try {
      const r = await mini.git.merge({ repo, branch: row.ref, keepConflicts: true, ...(row.place === "server" ? { remote: true } : {}) });
      if (r.upToDate) return `${row.name} has nothing that ${open} does not have already.`;
      clash = r.conflicts ?? [];
    } catch (e) {
      // A Mini from before conflicts could be kept has undone the merge already.
      const old = (e as { detail?: { conflicts?: unknown; reason?: unknown } } | null)?.detail;
      if (!Array.isArray(old?.conflicts) || old.reason) throw e;
      tell({ stop: { text: `${row.name} and ${open} clash, so nothing was changed. Update Mini to settle this here.`, files: old.conflicts.map(String), ways: [], doing: "bring", row } });
      return false;
    }
    if (!clash.length) return `${row.name} is in ${open} now.`;
    await ed().after();
    if (ed().canFinish()) { ed().settle(clash); return `${row.name} and ${open} clash in ${named(clash)}. Choose what stays, then finish.`; }
    await mini.git.mergeAbort({ repo });
    tell({ stop: { text: `${row.name} and ${open} clash, so nothing was changed. To settle it here, turn on “Finish a merge in the Editor” in Settings, Labs.`, files: clash, ways: [], doing: "bring", row } });
    return false;
  };
  const pull = async (repo: string): Promise<string> => {
    const { upstream } = look.state();
    if (!upstream) { const f = await mini.git.fetch({ repo, prune: true }); return f.fetched.count ? `Looked at the server: ${f.fetched.count === 1 ? "one thing is" : `${f.fetched.count.toLocaleString("en-US")} things are`} new there.` : "Looked at the server: nothing is new there."; }
    const n = (await mini.git.pull({ repo })).pulled.commits;
    return n ? `Got ${commits(n)}.` : "You have the newest already.";
  };
  const guarded = async (doing: "switch" | "bring", repo: string, row: BranchRow, run: () => Promise<string | false>): Promise<string | false> => {
    const risk = await atRisk(repo, row.ref);
    if (!risk.length) return run();
    tell({ stop: { ...unsavedStop(doing, row.name, risk), doing, row } });
    return false;
  };

  const host: BranchHost = {
    state: () => state,
    subscribe: (fn) => { fns.add(fn); return () => { fns.delete(fn); }; },
    read, readAside,
    opened(branch) {
      if (!branch) { draw(); return; }
      const at = turn, ws = ed().workspace();
      void loadRecent(at).then(() => { if (!live(at)) return; recent = withRecent(recent, branch); draw(); void store()?.set(RECENT_KEY + ws, recent, ws)?.catch(() => {}); });
    },
    switchTo: (row) => press("switch", row.name, async (at, repo) => { const r = await guarded("switch", repo, row, () => goTo(repo, row)); if (r) await settled(at); return r; }, { row }),
    start: (name) => press("new", name, async (at, repo) => { await mini.git.switchBranch({ repo, branch: name, create: true }); await settled(at); return `Started ${name}. You are on it now.`; }, { name }),
    bring: (row) => press("bring", row.name, async (at, repo) => { const r = await guarded("bring", repo, row, () => bringIn(repo, row)); await settled(at); return r; }, { row }),
    get: () => press("get", look.state().branch ?? "", async (at, repo) => { const r = await pull(repo); await settled(at); return r; }),
    send: (to) => press("send", look.state().branch ?? "", async (at, repo) => {
      const { branch, ahead, upstream } = look.state(), r = await mini.git.pushBranch({ repo, ...(branch ? { branch } : {}), ...(to ? { remote: to } : {}) });
      await settled(at);
      return r.upToDate ? "The server has everything already." : r.created ? `${r.branch} is on the server now.` : upstream && ahead ? `Sent ${commits(ahead)}.` : `Sent ${r.branch}.`;
    }),
    putAside: () => press("aside", "", async (at, repo) => {
      const failed = await saveAll();
      if (at !== turn) return null;
      if (failed) { tell({ stop: { ...notSaved(failed), doing: "aside" } }); return false; }
      const count = look.state().changed, r = await mini.git.stashSave({ repo });
      await settled(at);
      return r.stash ? `Put ${count ? files(count) : "your changes"} aside. Everything reads as it did at the last commit.` : "There was nothing to put aside.";
    }),
    bringBack: (s) => press("back", s.branch ?? "", async (at, repo) => {
      const r = await mini.git.stashRestore({ repo, ref: s.sha });
      await settled(at);
      if (!r.restored.conflicts.length) return "Your changes are back.";
      ed().settle(r.restored.conflicts);
      return `Your changes are back, and clash in ${named(r.restored.conflicts)}. They also stay in this list until you throw them away.`;
    }),
    throwAway: (s) => press("drop", "", async (at, repo) => { const r = await mini.git.stashDrop({ repo, ref: s.sha }); if (at === turn) tell({ aside: r.stashes }); return `Threw “${asideTitle(s)}” away.`; }),
    remove: (row) => press("delete", row.name, async (_at, repo) => { const r = await mini.git.branchDelete({ repo, branch: row.name }); void read(); return `Deleted ${r.deleted}. Its commits are in ${r.in}.`; }),
    async way(w) {
      const s = state.stop;
      if (!s) return false;
      if (w.do === "get") return host.get();
      if (w.do === "send") return host.send();
      if (w.do === "sendTo") return host.send(w.to);
      if (w.do === "settle") { const { conflicts } = look.state(); tell({ stop: null }); ed().settle(conflicts); return true; }
      if (w.do === "bringTheirs") {
        const up = look.state().upstream;
        if (!up) return false;
        return host.bring({ name: up, ref: up, place: "server", subject: "", at: 0 });
      }
      if (w.do !== "aside") return false;
      const { row } = s;
      if (s.doing === "get") return press("get", look.state().branch ?? "", async (at, repo) => { const r = await asideThen(at, repo, "getting new commits", async () => ({ said: await pull(repo) })); await settled(at); return r; });
      if (!row) return false;
      if (s.doing === "bring") return press("bring", row.name, async (at, repo) => {
        const r = await asideThen(at, repo, `bringing in ${row.name}`, async () => {
          const said = await bringIn(repo, row), st = said === false ? null : await mini.git.status({ repo });
          return { said, ...(st?.files.some((f) => f.conflicted) ? { hold: "Your own changes are put aside until then." } : {}) };
        });
        await settled(at);
        return r;
      }, { row });
      return press("switch", row.name, async (at, repo) => { const r = await asideThen(at, repo, `switching to ${row.name}`, async () => ({ said: await goTo(repo, row), hold: "Your changes are put aside for when you come back." })); await settled(at); return r; }, { row });
    },
    async asideFiles(s) {
      const repo = look.state().repo || undefined;
      // What was changed is in the entry itself, and files that were new in a commit of their own beside it.
      const [a, b] = await Promise.all([mini.git.diff({ repo, commit: s.sha, stat: true }), mini.git.diff({ repo, commit: `${s.sha}^3`, stat: true }).catch(() => null)]);
      return [...a.files.map((f) => ({ ...f, rev: s.sha })), ...(b?.files ?? []).map((f) => ({ ...f, untracked: true, rev: `${s.sha}^3` }))];
    },
    async asideDiff(f) {
      if (f.binary) return { rows: [], binary: true };
      const d = await mini.git.diff({ repo: look.state().repo || undefined, commit: f.rev, paths: [f.path, ...(f.oldPath ? [f.oldPath] : [])].map(spec) }), got = rowsOfPatch(d.patch ?? "", d.truncated);
      return got.rows.length || got.note ? got : newRows("");
    },
    hush: () => { if (state.stop || state.said) tell({ stop: null, said: null }); },
    watch: (on) => { seen = on; },
    reset() { turn++; reading++; recent = []; recentOf = null; branches = []; state = START; for (const fn of fns) fn(); },
  };
  return host;
}
