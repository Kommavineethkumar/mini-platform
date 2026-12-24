// Settle conflicts, the Editor's half. For everybody the text in front is looked through for git's marks when it opens and a
// moment after an edit, and only a text with a conflict gets the two sides drawn in it (conflictsField.ts loads then); git is not
// asked. With "Finish a merge in the Editor" (Labs, `labsConflicts`) git also says whose the sides are and what each one
// changed, and a bar over the file (ConflictBar.tsx) takes the merge to its end. git is only written to by a press.
import type { RefObject } from "preact";
import { useCallback, useEffect, useMemo, useReducer, useRef } from "preact/hooks";
import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { mini } from "@mini/sdk";
import type { GitConflict, GitMergeState } from "@mini/types";
import { named } from "../branches/model";
import type { Looking } from "../branches/useRepoLook";
import { commitTrouble, plainTrouble, shutOut, type Trouble } from "../commit/trouble";
import { loadedEditorCore } from "../editorCoreLazy";
import { fsx } from "../files";
import { useLabSwitch } from "../labSwitch";
import { basename, toHostPath } from "../paths";
import type { ConflictCalls, Told } from "./conflictsField";
import { findConflicts, linesOf, markSize, type Versions } from "./find";
import { doneWord, type FileFacts, sideNames, type Step, stepOf, underWay } from "./words";

type Field = typeof import("./conflictsField");
export interface ConflictSide {
  view: RefObject<EditorView>;
  active: RefObject<string | null>;
  front: string | null;
  isText: boolean;
  /** What the parts of the Editor that read git say, for the marks alone: the files that clash, and the branch by name. */
  clash: { files: readonly string[]; branch: string | null };
  docOf(path: string): Text | undefined;
  looking: Looking;
  taken: boolean;
  workspace(): string;
  unsaved(): string[];
  save(path: string): Promise<boolean>;
  after(): Promise<void> | void;
  open(path: string): void;
  /** Show the text, where a preview or a table stands in its place. */
  toEdit(): void;
  /** Read these open files from the disk again, without what was typed in them. */
  reread(paths: readonly string[]): Promise<void>;
}
export interface Stopped extends Pick<Trouble, "text" | "commands" | "output" | "details"> { /** Leaving this commit out is a way on. */ skip?: true }
interface Mem {
  st: GitMergeState | null;
  /** What git says of the file at hand. */
  of: { path: string; c: GitConflict; versions: Versions | null; size: number } | null;
  told: Told & { path: string | null };
  /** A file that is not open, or not on disk, and is asked about all the same. */
  target: string | null;
  raw: ReadonlySet<string>;
  settled: ReadonlySet<string>;
  busy: "settling" | "finishing" | "stopping" | null;
  stop: Stopped | null;
  /** Without the lab: the last conflict of this file was just settled. */
  done: Done | null;
}
/** `next`: the file to go on with, undefined until it is known, null when there is none. */
export interface Done { path: string; next?: { path: string; more: number } | null }
/** How long after an edit the text is looked through. */
const QUIET_MS = 400;
/** Files looked through for the next one with conflicts. */
const MOST_FILES = 30;
/** How long "No conflicts left" stays where nothing follows it. */
export const SAID_MS = 8000;
const NONE: Told = { left: 0, same: 0, stray: null, labels: { first: "", second: "" } };
const START: Mem = { st: null, of: null, told: { ...NONE, path: null }, target: null, raw: new Set(), settled: new Set(), busy: null, stop: null, done: null };

export interface Conflicts {
  /** The lab is on. */
  on: boolean;
  done: Done | null;
  /** git's own marks show in the file in front. */
  raw: boolean;
  /** The text in front was edited. */
  edited(): void;
  shown: boolean;
  step: Step | null;
  /** What is under way, in words. */
  way: string;
  st: GitMergeState | null;
  left: number;
  /** Files still to settle, the one in front included. */
  files: number;
  settled: number;
  busy: Mem["busy"];
  stop: Stopped | null;
  hush(): void;
  /** Open the first of these to settle it. */
  start(paths: readonly string[]): void;
  go(dir: 1 | -1): void;
  same(): void;
  marks(show: boolean): void;
  toStray(line: number): void;
  settle(force?: boolean): void;
  either(keep: boolean): void;
  next(): void;
  finish(): void;
  back(): void;
  skip(): void;
  undo(again: boolean): void;
  /** Whether the last choice came from the keyboard, so the bar takes the focus next. Asking uses it up. */
  takeFocus(): boolean;
}

export function useConflicts(side: ConflictSide): Conflicts {
  const on = useLabSwitch("labsConflicts"), { looking: { look }, front, isText, taken } = side;
  const now = useRef(side); now.current = side;
  const [, again] = useReducer((n: number) => n + 1, 0);
  const mem = useRef<Mem>(START), turn = useRef(0), field = useRef<Field | null>(null);
  const tell = useCallback((next: Partial<Mem>) => { mem.current = { ...mem.current, ...next }; again(undefined); }, []);
  const running = on && !taken, runs = useRef(running); runs.current = running;
  /** Go to the first conflict of this file once it is found there. */
  const toFirst = useRef<string | null>(null), keys = useRef(false);
  const m = mem.current, clash = running ? look.state().conflicts : [];

  // ------------------------------------------------------------------ what git says
  useEffect(() => {
    if (!running) return;
    let ended = false, asking = false, more = false;
    const ask = async (): Promise<void> => {
      const s = look.state();
      if (s.seen !== "repo") { if (mem.current.st || mem.current.of) tell({ st: null, of: null }); return; }
      if (!s.conflicts.length && s.busy === false && !mem.current.st?.state) { if (mem.current.st || mem.current.settled.size) tell({ st: null, settled: new Set(), target: null }); return; }
      if (asking) { more = true; return; }
      asking = true;
      const at = turn.current;
      try {
        const st = await mini.git.mergeState({ repo: s.repo });
        if (ended || at !== turn.current) return;
        const over = !st.state && !st.conflicts.length;
        tell({ st: over ? null : st, ...(over ? { settled: new Set(), target: null } : {}) });
      } catch { /* the next look asks again */ } finally { asking = false; if (more && !ended) { more = false; void ask(); } }
    };
    let was = -1;
    const follow = () => { const { looks } = look.state(); if (looks === was) return; was = looks; again(undefined); void ask(); };
    follow();
    const off = look.subscribe(follow);
    return () => { ended = true; off(); turn.current++; toFirst.current = null; tell(START); };
  }, [running, look, tell]);
  const ws = side.workspace(), lastWs = useRef(ws);
  if (lastWs.current !== ws) { lastWs.current = ws; turn.current++; mem.current = START; toFirst.current = null; }

  // The two whole versions of the file at hand, once git says it clashes.
  const path = m.target ?? front, clashes = path !== null && clash.includes(path);
  useEffect(() => {
    if (!running || !path || !clashes) { if (mem.current.of) tell({ of: null }); return; }
    let ended = false;
    void mini.git.conflicts({ repo: look.state().repo, path }).then((c) => {
      if (ended) return;
      const text = (v: GitConflict["ours"]) => (v.kind === "text" ? linesOf(v.text ?? "") : v.kind === "missing" ? [] : null), base = text(c.base), first = text(c.ours), second = text(c.theirs);
      const doc = now.current.active.current === path ? now.current.view.current?.state.doc : undefined, mark = c.markers[0];
      tell({ of: { path, c, versions: base && first && second ? { base, first, second } : null, size: markSize(mark && doc && mark <= doc.lines ? doc.line(mark).text : undefined) } });
    }, () => { /* the sides are named from the marks, and nothing says what changed */ });
    return () => { ended = true; };
  }, [running, path, clashes, m.st?.incoming?.sha, look, tell]);

  // ------------------------------------------------------------------ the text in front
  /** The next file with conflicts in it after this one, round to the first. git goes on listing a file until it is marked as fixed. */
  const findNext = useCallback(async (from: string) => {
    const at = turn.current, { files } = now.current.clash, i = files.indexOf(from), left: string[] = [];
    for (const p of [...files.slice(i + 1), ...files.slice(0, Math.max(0, i))].slice(0, MOST_FILES)) {
      const doc = now.current.docOf(p), lines = doc ? doc.iterLines() : linesOf(await fsx.read(p).catch(() => ""));
      if (at !== turn.current) return;
      if (findConflicts(lines).conflicts.length) left.push(p);
    }
    const { done } = mem.current;
    if (done?.path === from) tell({ done: { path: from, next: left[0] === undefined ? null : { path: left[0], more: left.length - 1 } } });
  }, [tell]);
  const calls = useMemo<ConflictCalls>(() => ({
    onTold: (t, byHand) => {
      const p = now.current.active.current, old = mem.current.told;
      if (!runs.current && byHand && p !== null && old.path === p && old.left > 0 && !t.left) { tell({ done: { path: p } }); void findNext(p); } else if (t.left && mem.current.done) tell({ done: null });
      if (old.path !== p || old.left !== t.left || old.same !== t.same || old.stray !== t.stray || old.labels.second !== t.labels.second) tell({ told: { ...t, path: p }, ...(old.left !== t.left ? { stop: null } : {}) });
    },
    onChosen: (byKeys) => { keys.current = byKeys; },
    onMarks: () => { const p = now.current.active.current; if (p !== null) tell({ raw: new Set([...mem.current.raw, p]) }); },
  }), [tell, findNext]);
  const of = m.of?.path === front ? m.of : null, raw = front !== null && m.raw.has(front), { st } = m, clashFront = front !== null && clash.includes(front);
  const waiting = useRef<ReturnType<typeof setTimeout>>(), cost = useRef(0), branch = side.clash.branch;
  const drawn = useRef<() => void>(() => {});
  drawn.current = () => {
    clearTimeout(waiting.current);
    const core = loadedEditorCore(), v = side.view.current;
    if (!core || !v || !front || !isText || side.active.current !== front) { if (mem.current.told.left || mem.current.told.stray) tell({ told: { ...NONE, path: front } }); return; }
    const has = () => { const x = core.conflictsSlot.get(v.state); return Array.isArray(x) ? x.length > 0 : !!x; };
    const show = (f: Field) => {
      f.tellConflicts(v, { names: (labels) => sideNames(running ? st : null, running && clashFront, labels, branch), versions: of?.versions ?? null, size: of?.size ?? 7, raw, marks: !running });
      calls.onTold(f.conflictsTold(v.state), false);
      if (toFirst.current === front && mem.current.told.left) { toFirst.current = null; f.goToConflict(v, 0); }
    };
    if (field.current && has()) { show(field.current); return; }
    if (!running || !clashFront) {
      const t = performance.now(), any = findConflicts(v.state.doc.iterLines()).conflicts.length > 0;
      cost.current = performance.now() - t;
      if (!any) { calls.onTold(NONE, false); return; }
    }
    void import("./conflictsField").then((f) => {
      field.current = f;
      if (side.view.current !== v || now.current.active.current !== front) return;
      if (!has()) v.dispatch({ effects: core.conflictsSlot.reconfigure(f.conflictsExtension(calls)) });
      drawn.current();
    }, () => { /* the next edit or file tries again */ });
  };
  useEffect(() => { drawn.current(); return () => clearTimeout(waiting.current); }, [running, front, isText, of, raw, st, clashFront, branch, calls]);
  const edited = useCallback(() => {
    if (field.current && now.current.view.current && field.current.conflictsIn(now.current.view.current.state)) return; // it follows its own text
    clearTimeout(waiting.current);
    waiting.current = setTimeout(() => drawn.current(), Math.max(QUIET_MS, cost.current * 20));
  }, []);
  useEffect(() => { if (mem.current.done && mem.current.done.path !== front) tell({ done: null }); }, [front, tell]);
  useEffect(() => {
    if (!m.done || m.done.next !== null) return;
    const t = setTimeout(() => tell({ done: null }), SAID_MS);
    return () => clearTimeout(t);
  }, [m.done, tell]);

  // ------------------------------------------------------------------ the presses
  const press = useCallback(async (busy: NonNullable<Mem["busy"]>, run: (repo: string, live: () => boolean) => Promise<void>, why: (e: unknown) => Stopped): Promise<void> => {
    if (mem.current.busy || !runs.current) return;
    const at = turn.current, live = () => at === turn.current;
    tell({ busy, stop: null });
    let stop: Stopped | null = null;
    try { await run(look.state().repo, live); } catch (e) { stop = why(e); if (live()) { await now.current.after(); await look.now(); } }
    if (live()) tell({ busy: null, stop: stop ?? mem.current.stop });
  }, [look, tell]);
  const plain = (words: string) => (e: unknown): Stopped => plainTrouble(e, words);

  /** The next file to settle: opened, or, when it is not on disk, asked about where the person is. */
  const go = useCallback(async (paths: readonly string[]): Promise<void> => {
    const at = turn.current;
    for (const p of paths) {
      const there = await fsx.stat(p).then((x) => x.exists !== false, () => false);
      if (at !== turn.current) return;
      if (there) { tell({ target: null }); toFirst.current = p; if (now.current.active.current === p) { const v = now.current.view.current; now.current.toEdit(); if (v && field.current && mem.current.told.left) { toFirst.current = null; field.current.goToConflict(v, 0); } } else now.current.open(p); return; }
      if (!runs.current) continue; // what to do with a file that is not there is asked in the bar
      const c = await mini.git.conflicts({ repo: look.state().repo, path: p }).catch(() => null);
      if (at !== turn.current) return;
      // Gone on both sides (it got two new names, say): there is nothing to choose.
      if (c?.conflicted && c.ours.kind === "missing" && c.theirs.kind === "missing") { await mini.git.resolve({ repo: look.state().repo, path: p }).catch(() => {}); if (at !== turn.current) return; await look.now(); continue; }
      tell({ target: p });
      return;
    }
  }, [look, tell]);
  const start = useCallback((paths: readonly string[]) => { void go(paths.length ? paths : look.state().conflicts); }, [go, look]);

  /** A file was settled: on to the next, or say that all are. */
  const onward = async (p: string, live: () => boolean) => {
    const before = mem.current.st;
    tell({ settled: new Set([...mem.current.settled, p]), target: null });
    await look.now();
    if (!live()) return;
    const rest = look.state().conflicts;
    if (rest.length) { mini.ui.toast(`${basename(p)} is settled. ${rest.length === 1 ? "One file is left." : `${rest.length} files are left.`}`); await go(rest); return; }
    if (!before?.state) mini.ui.toast("Every file is settled. Your changes also stay put aside until you throw them away.");
    keys.current = true;
  };
  const savedFirst = async (p: string): Promise<boolean> => {
    if (!now.current.unsaved().includes(p) || await now.current.save(p) || !now.current.unsaved().includes(p)) return true;
    tell({ stop: { text: `${basename(p)} could not be saved, so it was not marked as settled. The line over the file says why.` } });
    return false;
  };
  const settle = (force = false) => {
    if (!path) return;
    void press("settling", async (repo, live) => {
      if (!await savedFirst(path) || !live()) return;
      await mini.git.resolve({ repo, path, ...(force ? { force } : {}) });
      await onward(path, live);
    }, (e) => {
      const d = (e as { detail?: { reason?: string; lines?: unknown } } | null)?.detail, line = Array.isArray(d?.lines) ? d.lines[0] : undefined;
      if (d?.reason === "markers_left") return { text: `Line ${String(line)} of ${basename(path)} on disk still looks like one of git's marks.` };
      if (d?.reason === "not_conflicted") return { text: `${basename(path)} is settled already.` };
      return plainTrouble(e, `${basename(path)} could not be marked as settled.`);
    });
  };
  const either = (keep: boolean) => {
    const known = mem.current.of;
    if (!path || known?.path !== path) return;
    void press("settling", async (repo, live) => {
      if (keep && !await savedFirst(path)) return;
      const there = (await fsx.stat(path).catch(() => ({ exists: false }))).exists !== false;
      if (keep && !there) await mini.fs.write(toHostPath(path), (known.c.ours.kind === "text" ? known.c.ours.text : known.c.theirs.text) ?? "");
      if (!keep && there) await mini.fs.remove(toHostPath(path));
      if (!live()) return;
      await mini.git.resolve({ repo, path });
      await now.current.after();
      await onward(path, live);
    }, plain(`${basename(path)} could not be ${keep ? "kept" : "deleted"}.`));
  };
  const over = async (r: { done: boolean; state: GitMergeState }, words: string, live: () => boolean) => {
    await now.current.after();
    if (!live()) return;
    tell({ settled: new Set(), st: r.done ? null : r.state });
    await look.now();
    if (!live()) return;
    if (r.done) mini.ui.toast(words);
    else { mini.ui.toast(`${underWay(r.state)}. ${r.state.conflicts.length ? `It clashes in ${named(r.state.conflicts)}.` : ""}`.trim()); await go(r.state.conflicts); }
  };
  const finish = () => {
    const was = mem.current.st;
    if (!was?.state) return;
    void press("finishing", async (repo, live) => {
      // A settled file that was changed again since goes in as it reads now.
      for (const p of mem.current.settled) if (!await savedFirst(p)) return;
      const late = (await mini.git.status({ repo })).files.filter((f) => mem.current.settled.has(f.path) && f.unstaged).map((f) => f.path);
      if (late.length) await mini.git.stage({ repo, paths: late });
      if (!live()) return;
      await over(await mini.git.mergeContinue({ repo }), doneWord(was), live);
    }, (e) => {
      const d = (e as { detail?: { reason?: string } } | null)?.detail;
      if (d?.reason === "nothing_to_commit") return { text: "After your choices nothing is left of this commit, so there is nothing to add. Leave it out to go on.", skip: true };
      if (d?.reason === "unresolved") return { text: "A file still has two versions in it. Settle it first." };
      if (d?.reason === "nothing_in_progress") return { text: "It was finished or stopped somewhere else already." };
      return shutOut(e) ?? commitTrouble(e);
    });
  };
  const skip = () => {
    const was = mem.current.st;
    if (was?.state) void press("finishing", async (repo, live) => { const r = await mini.git.mergeSkip({ repo }); await now.current.reread(was.conflicts.filter((p) => now.current.unsaved().includes(p))); await over(r, was.state === "rebase" ? doneWord(was) : "Left it out.", live); }, plain("This commit could not be left out."));
  };
  const back = () => {
    const was = mem.current.st;
    if (!was?.state) return;
    void press("stopping", async (repo, live) => {
      const touched = [...was.conflicts, ...mem.current.settled];
      await mini.git.mergeAbort({ repo });
      await now.current.reread(touched.filter((p) => now.current.unsaved().includes(p)));
      await now.current.after();
      if (!live()) return;
      tell({ st: null, settled: new Set(), target: null });
      await look.now();
      if (live()) mini.ui.toast("Stopped. Your files are as they were before.");
    }, (e) => ((e as { detail?: { reason?: string } } | null)?.detail?.reason === "would_overwrite" ? { text: "Going back would write over changes you made since. Commit them or save copies first.", ...(plainTrouble(e, "").details ? { details: plainTrouble(e, "").details } : {}) } : plainTrouble(e, "It could not be stopped. Nothing was lost.")));
  };

  // ------------------------------------------------------------------ what shows
  const told = m.told.path === front ? m.told : { ...NONE, path: front };
  const known = m.of?.path === path ? m.of.c : null;
  const facts: FileFacts | null = path === null ? null : {
    path, text: m.target ? true : isText, left: m.target ? 0 : told.left, same: told.same, stray: m.target ? null : told.stray, clash: clashes, raw: m.raw.has(path),
    gone: known ? (known.ours.kind === "missing" && known.theirs.kind !== "missing" ? "first" : known.theirs.kind === "missing" && known.ours.kind !== "missing" ? "second" : null) : null,
  };
  const step = running ? stepOf(facts, m.st, clash, facts ? sideNames(m.st, clashes, told.labels) : null) : null;

  const inFront = useCallback(() => !!field.current && mem.current.told.path === now.current.active.current && mem.current.told.left > 0, []);
  const move = useCallback((dir: 1 | -1): boolean => {
    const v = now.current.view.current, f = field.current;
    if (v && f && inFront()) { now.current.toEdit(); return f.stepConflict(v, dir); }
    const rest = look.state().conflicts;
    if (!rest.length) return false;
    void go(rest);
    return true;
  }, [go, look, inFront]);
  // Ahead of the text and of the other places F8 goes to (problems, the last run): most of those are only there because of the marks.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "F8" || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || !inFront() || document.querySelector('[aria-modal="true"]')) return;
      if (move(e.shiftKey ? -1 : 1)) { e.preventDefault(); e.stopPropagation(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [move, inFront]);

  return {
    on: running, done: !running && m.done?.path === front ? m.done : null, raw, edited, shown: running && (step !== null || m.stop !== null), step, way: m.st?.state ? underWay(m.st) : "", st: m.st, left: told.left, files: clash.length, settled: m.settled.size, busy: m.busy, stop: m.stop,
    hush: () => tell({ stop: null }), start, go: (dir) => { move(dir); },
    same: () => { const v = side.view.current; if (v && field.current?.chooseSame(v)) keys.current = true; },
    marks: (show) => { if (front) { const next = new Set(mem.current.raw); if (show) next.add(front); else next.delete(front); tell({ raw: next }); } },
    toStray: (line) => { const v = side.view.current; side.toEdit(); if (v) field.current?.goToLine(v, line); },
    settle, either, next: () => { void go(look.state().conflicts); }, finish, back, skip,
    undo: (more) => { const v = side.view.current; if (v) field.current?.undoIn(v, more); },
    takeFocus: () => { const was = keys.current; keys.current = false; return was; },
  };
}
