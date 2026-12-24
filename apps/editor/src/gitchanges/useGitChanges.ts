// Changes since your last commit (Labs, `labsGitChanges`), the Editor's half: what git says of the folder, the last commit's
// text of the file in front for the marks in the margin (../changes), the panel, and the hand-off to the Agent. Git is only
// read, and nothing at all is asked while the switch is off. It is asked again when an open file was saved or read again, when
// the person comes back to the window, and when the Editor's own folder watch hears something: never on a clock. With Review and
// commit (`labsCommit`) on too, all of that is asked by it alone (gitFeed.ts), and its list takes the place of the panel here.
import type { RefObject } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Text } from "@codemirror/state";
import { mini } from "@mini/sdk";
import { type DiffRow, collapse, diffLines, splitLines } from "../diff";
import { loadedEditorCore } from "../editorCoreLazy";
import { explain, fsx } from "../files";
import { useLabSwitch } from "../labSwitch";
import { gitHere, repoHere } from "../repos/here";
import type { GitSaid } from "../commit/job";
import { changesOf } from "../commit/model";
import type { CommitView } from "../commit/useCommit";
import { inListOrder, type Look, lookOf } from "./gitFeed";
import { committed, patchFor, textIn } from "./gitRead";
import { type ChangedFile, changedFiles, NO_COMMIT, reviewAsk, reviewPaths, type Why, whyNot } from "./model";
import { textBefore, breaksChanged, firstLine, type PathPatch, rowsOf } from "./patch";
import type { AskedRun } from "./putBack";
import { readMark, useReview } from "./useReview";

/** One file against the last commit, for the Diff view: rows, or in words why there are none. `mark`: which change it was (looked.ts). */
export interface Compared { rows: DiffRow[]; note?: string; title?: string; mark: string }
/** `key`: the commit, and the name the file had in it. `text`: null when there is none to compare with, for the reason in `says`. */
interface Base { key: string; text: Text | null; says?: string; again?: boolean }

const NOT_IN = "This file is not in your last commit, so it has no lines to compare with", NOT_KNOWN = "What changed in this file since your last commit can't be worked out line by line";

const TAKEN: Why = { kind: "access", words: "The Editor's access to your folder was taken back, so it can't read what changed. You can put it back on the Editor's page in the Library." };

/** A change as rows, or in words why there are none. */
async function inWords(path: string, p: PathPatch, name?: string): Promise<Omit<Compared, "mark">> {
  const part = p.now ?? p.gone;
  if (!part) return (await committed(path)) ? { rows: [], title: "No changes since your last commit" } : { rows: [], title: "Not in your last commit", note: "Git leaves this file out, so there is nothing to compare it with." };
  if (part.binary) return { rows: [], title: "Its lines can't be compared", note: "It is not text now, or was not in the last commit." };
  if ((p.now && p.gone) || (p.now && breaksChanged(p.now))) {
    const text = await fsx.read(path), old = textBefore(text, p);
    if (old !== null && old !== "new") {
      const rows = collapse(diffLines(old, text));
      return rows.length ? { rows } : { rows, title: "Only the line breaks changed", note: "Every line reads as it did in the last commit." };
    }
  }
  const rows = rowsOf(part);
  if (part.cut) return { rows, note: "This change is very long, so only its first part is shown." };
  if (rows.length) return { rows };
  return part.renamed ? { rows, title: "Only its name changed", ...(name ? { note: `It was ${name}.` } : {}) }
    : part.mode ? { rows, title: "Only its permissions changed" }
    : { rows, title: part.deleted ? "The file was empty" : "The file is new and empty" };
}

/** `front`: the file in front, when it is a text file of the folder. `files`: the open ones with the time they were last read or saved. `commit`: Review and commit. */
export function useGitChanges({ front, files: open, taken, other, commit, onShow }: { commit: RefObject<CommitView>; front: string | null; files: readonly { path: string; mtime: number }[]; taken: boolean; other: boolean; onShow(): void }) {
  const lab = useLabSwitch("labsGitChanges"), fed = useLabSwitch("labsCommit");
  /** Both switches: one list, the one the commit is made from, and one place that asks git. */
  const one = lab && fed, oneRef = useRef(one), fedRef = useRef(fed);
  oneRef.current = one; fedRef.current = fed;
  /** That list is on screen. */
  const [along, setAlong] = useState(false);
  /** Another app asked for the changes (`show.changes`), at the person's press: the list then also shows while the switch is off. */
  const [asked, setAsked] = useState<{ paths: ReadonlySet<string>; title?: string; run?: AskedRun } | null>(null);
  const [guest, setGuest] = useState(false);
  const asks = (lab || guest) && !taken;
  const [look, setLook] = useState<Look>({});
  const [shown, setShown] = useState(false);
  const [version, setVersion] = useState(0);
  const bases = useRef(new Map<string, Base>());
  const labRef = useRef(lab); labRef.current = lab;
  /** Counts up when what is on the way no longer counts: another workspace, the switch off, the folder taken back. */
  const turn = useRef(0), began = useRef(false), busy = useRef(false), again = useRef(false), was = useRef(shown);
  const asksRef = useRef(asks); asksRef.current = asks;

  const refresh = useCallback(async (): Promise<void> => {
    if (!asksRef.current) return;
    if (fedRef.current) { await commit.current?.host.look(true); return; }
    if (busy.current) { again.current = true; return; }
    busy.current = true;
    const mine = turn.current, late = () => mine !== turn.current;
    try {
      const status = await gitHere.status();
      if (late()) return;
      if (!status.head) { setLook({ why: NO_COMMIT }); return; }
      setLook((l) => ({ status, ...(l.diff && l.status?.head === status.head ? { diff: l.diff } : {}) }));
      if (!was.current) return;
      const diff = await gitHere.diff({ base: "HEAD", includeUntracked: true, stat: true });
      if (!late()) setLook({ status, diff });
    } catch (e) {
      const why = whyNot(e);
      // One look that failed takes nothing away; that there is no access or no commit does.
      if (!late()) setLook((l) => (why.kind === "failed" ? { ...l, why } : { why }));
    } finally {
      busy.current = false;
      if (again.current) { again.current = false; void refresh(); }
    }
  }, []);

  const said = useRef<GitSaid | null>(null), dropReview = useRef(() => {});
  const forget = useCallback(() => { turn.current++; said.current = null; dropReview.current(); bases.current.clear(); setLook({}); setShown(false); setAsked(null); setGuest(false); setVersion((v) => v + 1); }, []);
  /** Another project of the folder came to the front (../repos): what is known is of the one before, and the list stays where it is. */
  const moved = useCallback(() => { turn.current++; said.current = null; bases.current.clear(); setLook({}); setVersion((v) => v + 1); }, []);
  useEffect(() => {
    if (!asks) { if (began.current) forget(); return; }
    began.current = true;
    const host = fed ? commit.current?.host : undefined;
    if (host) {
      const take = () => { const now = host.state().git; if (now !== said.current) { said.current = now; setLook(lookOf(now)); } };
      take();
      const offs = [host.subscribe(take), mini.on("context", forget), repoHere.subscribe(moved)];
      return () => { said.current = null; for (const off of offs) off(); };
    }
    void refresh();
    const back = () => void refresh();
    window.addEventListener("focus", back);
    const offs = [
      mini.on("visibility", (v) => { if (v) void refresh(); }),
      mini.on("access", back),
      mini.on("context", () => { forget(); void refresh(); }),
      repoHere.subscribe(() => { moved(); void refresh(); }),
    ];
    return () => { window.removeEventListener("focus", back); for (const off of offs) off(); };
  }, [asks, fed, forget, moved, refresh]);

  // An open file was saved, or read again from disk: its time moved.
  const times = useRef(new Map<string, number>());
  const stamp = open.map((f) => `${f.path}\0${f.mtime}`).join("\n");
  useEffect(() => {
    const last = times.current;
    times.current = new Map(open.map((f) => [f.path, f.mtime]));
    for (const path of bases.current.keys()) if (!times.current.has(path)) bases.current.delete(path);
    if (open.some((f) => { const t = last.get(f.path); return t !== undefined && t !== f.mtime; }) && !fedRef.current) void refresh(); // the commit side hears of a save by itself
  }, [stamp, refresh]);

  const { status, diff } = look;
  const ready = asks && lab && !!status;
  const files = useMemo(() => (status ? changedFiles(status, diff) : []), [status, diff]);
  const queue = useMemo(() => (one && status ? inListOrder(files, changesOf(status)) : files), [one, status, files]);
  const head = status?.head ?? "", from = front === null ? undefined : files.find((f) => f.path === front)?.from;

  const review = useReview({ files: queue, known: asks && !!status, watching: (shown || along) && asks, scope: asked?.paths.size ? asked.paths : null });
  const reviewing = asks && review.on;
  const counts = (shown || reviewing) && asks;
  was.current = shown || reviewing;
  useEffect(() => { if (reviewing && !fedRef.current) void refresh(); }, [reviewing, refresh]);
  useEffect(() => { const host = fed && counts ? commit.current?.host : undefined; host?.wantCounts(true); return () => host?.wantCounts(false); }, [fed, counts]);
  dropReview.current = review.forget;
  // Asked for with the switch off: once the list is closed and no review is waiting to be gone on with, nothing is asked any more.
  const idle = !shown && !along && !review.on && review.paused === null && !review.notes.length;
  useEffect(() => { if (idle) { setGuest(false); setAsked(null); } }, [idle]);

  // The last commit's text of the file in front. It stays right until there is another commit, whatever is typed or saved.
  useEffect(() => {
    if (!ready || front === null) return;
    const path = front, key = `${head}\0${from ?? ""}`, had = bases.current.get(path);
    if (had?.key === key && !had.again) return;
    const mine = turn.current;
    let here = true;
    const keep = (next: Base) => {
      if (!here || mine !== turn.current) return;
      const old = bases.current.get(path)?.text;
      const text = old && next.text && old.eq(next.text) ? old : next.text;
      bases.current.set(path, { ...next, text });
      if (text !== old) setVersion((v) => v + 1);
    };
    void (async () => {
      const got = await textIn(path, "HEAD", from), core = loadedEditorCore();
      if (!got) keep({ key, text: null, says: NOT_KNOWN, again: true });
      else if (got.absent || (!got.patch.now && !got.patch.gone && !(await committed(path)))) keep({ key, text: null, says: NOT_IN });
      else if (got.text === null || !core) keep({ key, text: null, says: NOT_KNOWN });
      else keep({ key, text: core.Text.of(splitLines(got.text)) });
    })().catch(() => keep({ key, text: null, says: NOT_KNOWN, again: true }));
    return () => { here = false; };
  }, [ready, front, head, from, status]);

  /** One file against the last commit, as it is on disk. */
  const compare = useCallback(async (path: string, name?: string): Promise<Compared> => {
    const p = await patchFor(path, name);
    return { mark: await readMark(path, p), ...(await inWords(path, p, name)) };
  }, []);

  /** Where the first change of `f` is, or undefined: then the file opens where the person last was. */
  const placeOf = useCallback(async (f: ChangedFile): Promise<number | undefined> => {
    if (f.noLines || f.kind === "new") return undefined;
    try { const p = await patchFor(f.path, f.from); return firstLine(p.now); } catch { return undefined; }
  }, []);

  const [handing, setHanding] = useState(false);
  /** The question and the patch go to the Agent's own box, where the person reads and sends them. */
  const reviewWithAgent = useCallback(async (): Promise<void> => {
    const mine = turn.current;
    setHanding(true);
    try {
      const d = await gitHere.diff({ base: "HEAD", includeUntracked: true, paths: reviewPaths(files) });
      if (mine !== turn.current) return;
      const ask = reviewAsk(d.patch ?? "", files);
      if (!ask) { mini.ui.toast("There is nothing left to review"); void refresh(); return; }
      setShown(false);
      await mini.intents.send(ask); // what went wrong there, Mini has said itself
    } catch (e) {
      if (mine === turn.current) mini.ui.toastError(`Could not hand the changes to the Agent. ${explain(e)}`);
    } finally { setHanding(false); }
  }, [files, refresh]);

  const frontRef = useRef(front); frontRef.current = files.some((f) => f.path === front) ? front : null;
  const clear = useRef(onShow); clear.current = onShow;
  const { leave, narrow } = review;
  /** The list: the panel here, or with both switches on the one the commit is made from. */
  const list = useCallback((write = false, at?: string | null) => {
    if (!oneRef.current) { was.current = true; setShown(true); if (!fedRef.current) void refresh(); return; }
    setAlong(true);
    const side = commit.current;
    if (side && at) side.memory.at = at;
    if (write) side?.write(); else side?.show();
  }, [refresh]);
  const show = useCallback(() => { if (!asksRef.current) return; clear.current(); leave(); list(false, frontRef.current); }, [list, leave]);
  const close = useCallback(() => { setShown(false); setAsked(null); }, []);
  /** `show.changes`: these files first, under `title`. `run`: the Agent can put them back to before it (putBack.tsx). */
  const showAsked = useCallback((paths: ReadonlySet<string>, title?: string, run?: AskedRun) => {
    clear.current(); leave(); narrow();
    setAsked({ paths, ...(title ? { title } : {}), ...(run ? { run } : {}) }); setGuest(!labRef.current);
    list();
  }, [list, leave, narrow]);
  useEffect(() => { if (other) { setShown(false); leave(); } }, [other, leave]);
  useEffect(() => {
    if (!asks || !lab) return;
    // By the key's place, since Option changes the letter it types on a Mac (as Format document does).
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey || !(e.code === "KeyG" || (!e.code && e.key.toLowerCase() === "g"))) return;
      e.preventDefault();
      if (!e.repeat) show();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [asks, lab, show]);

  return {
    /** The switch is on, the folder can be read and there is a last commit. */
    ready,
    /** Whether More offers the list: also where only the person's yes is missing. */
    offered: lab && asks && look.why?.kind !== "never",
    shown: shown && !one && (asks || (taken && !!asked)), show, showAsked, asked, close, refresh,
    /** Put the panel away for the commit's list, which keeps what was asked for. */
    hide: () => setShown(false),
    /** Both switches are on, so the list is the one the commit is made from (../commit/ChangesView.tsx). */
    one,
    /** That list came on screen, or left it. */
    alongside: (on: boolean) => setAlong(on && one),
    /** The list is known: git answered, and there is a last commit. */
    listed: asks && !!status,
    /** One file after another, in place of the text (ReviewPane.tsx). */
    look: { ...review, on: reviewing },
    startReview: (path?: string) => { if (one) commit.current?.leave(); review.start(path); setShown(false); },
    toList: () => { leave(); if (one) list(false, review.file?.path); else setShown(true); },
    /** On to the commit, with the keyboard in the message. */
    toCommit: () => { leave(); setShown(false); if (one) list(true); else commit.current?.write(); },
    branch: status?.branch ?? null, head, files, counted: !!diff, why: asks ? look.why : taken ? TAKEN : undefined,
    compare, placeOf, review: reviewWithAgent, handing,
    /** The last commit's text of an open file: undefined until it is known, null when there is none. */
    bases: { on: ready, version, get: (path: string): Text | null | undefined => bases.current.get(path)?.text, says: (path: string): string | undefined => bases.current.get(path)?.says },
  };
}
export type GitChanges = ReturnType<typeof useGitChanges>;
