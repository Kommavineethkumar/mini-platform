// See how a file got here (Labs, `labsHistory`), the Editor's half: the words after the line the caret rests on, the card about one
// line, which page of the history is open, and an older version put back into the open file. Git is only read. It is asked when the
// caret rests in a file it was not asked about yet, and when somebody opens something: never on a clock, never while typing.
// With the switch off nothing is asked, listened to or shown.
import type { RefObject } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { mini } from "@mini/sdk";
import { blameAt, type GitBlame, type GitBlameCommit } from "@mini/types";
import { formatShortcut, trailAgo } from "@mini/kit";
import { changesBetween } from "../changes/model";
import { shutOut } from "../commit/trouble";
import { type EditorCore, loadedEditorCore } from "../editorCoreLazy";
import { splitLines } from "../diff";
import { explain, fsx } from "../files";
import { useLabSwitch } from "../labSwitch";
import { basename, join, toHostPath } from "../paths";
import { type Asks, Late, makeAsks, type Where } from "./asks";
import { branchFor, compareIn, compareTitle, type Ends, usualFrom } from "./compare";
import { broughtBack, commitIdIn, covers, exactTime, lineBefore, lineWords, type Part, partsFrom, type Span } from "./model";
import { lineAt, type Step, stepAt, type TraceAsk } from "./trace";

export const FILE_KEY = "Shift+Alt+H", LINE_KEY = "Shift+Alt+L";
/** Whether the words show, on this device. */
const WORDS_KEY = "history.words";
/** A file with more lines than this is asked about a stretch at a time, this many lines each way. */
const WHOLE_LINES = 20_000, STRETCH = 400;
/** A line longer than this ends far out of sight. */
const LONG_LINE = 1_500;
/** Text that is not saved is sent along to be asked about, up to this length. */
const SENT_MAX = 1_000_000;
/** git writes several files for one command: look once they have settled. */
const SETTLE_MS = 300;

/** A page of the history. Paths are the workspace's. */
export type Screen =
  | { kind: "file"; id: number; path: string; /** Only these lines, as they are in the open file. */ lines?: Span; /** The commit to begin at. */ at?: string }
  | { kind: "commit"; id: number; repo: string; rev: string; /** Begin at this file, by its name in the repository. */ file?: string }
  | { kind: "commits"; id: number; repo: string }
  | { kind: "compare"; id: number; repo: string; /** A branch or a commit; empty for the usual one. */ from: string; /** Null: the files as they are now. */ to: string | null; file?: string };
type Opened = Screen extends infer S ? (S extends Screen ? Omit<S, "id"> : never) : never;

export interface LineCard { repo: string; name: string; steps: Step[]; index: number; busy: boolean; /** In words, in place of a commit. */ note?: string; x: number; y: number; up: boolean }

export interface HistoryParts {
  view: RefObject<EditorView>;
  active: RefObject<string | null>;
  /** The file in front, when it is a text file of the folder. */
  front: string | null;
  docOf(path: string): Text | undefined;
  /** The open file has edits that are not on disk. */
  unsaved(path: string): boolean;
  crlf(path: string): boolean;
  openFile(path: string, at?: { line?: number }): Promise<string>;
  /** Text as a new tab with no file yet. */
  openDraft(d: { text: string; title: string }): void;
  /** The text itself shows, not its preview or a table. */
  editing(): boolean;
  /** Another view is about to give way to one of these. */
  clearWay(): void;
  back(): void;
  /** The folder was taken back on Mini's map. */
  taken: boolean;
  /** Something else took the Editor's place. */
  covered: boolean;
}

/** What is kept with a text git was asked about. */
interface Told { blame: GitBlame; gen: number; path: string; where: Where; from: number; to: number }

export type History = ReturnType<typeof useHistory>;
export const traceAsk = (asks: Asks, repo: string): TraceAsk => ({
  blame: (rev, path, from, to) => asks.blame(repo, path, { rev, from, to }),
  change: (to, from) => asks.change(repo, to.sha, [to.path, from.path], from.sha),
});

const isKey = (e: KeyboardEvent, letter: string): boolean => e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && (e.code === `Key${letter}` || (!e.code && e.key.toUpperCase() === letter));

export function useHistory(parts: HistoryParts) {
  /** `guest`: another app handed a commit over, at the person's press: its page then also shows while the switch is off, and nothing else does. */
  const lab = useLabSwitch("labsHistory"), [guest, setGuest] = useState(false), on = lab || guest, { front, taken, covered } = parts, live = on && !taken;
  const labRef = useRef(lab); labRef.current = lab;
  const now = useRef(parts); now.current = parts;
  const onRef = useRef(live); onRef.current = live;
  const [screens, setScreens] = useState<Screen[]>([]);
  const [card, paintCard] = useState<LineCard | null>(null);
  /** Counts up when the branch is at another commit. */
  const [gen, setGen] = useState(0);
  /** The repository of what is in front: null while it is not known, or there is none. */
  const [repo, setRepo] = useState<string | null>(null);
  const [words, setWords] = useState(true);
  const s = useRef({ screens, card, gen, repo, words }); s.current = { screens, card, gen, repo, words };

  const me = useMemo(() => {
    const p = () => now.current;
    const asks = makeAsks({ log: (o) => mini.git.log(o), show: (o) => mini.git.show(o), blame: (o) => mini.git.blame(o), commitInfo: (o) => mini.git.commitInfo(o), diff: (o) => mini.git.diff(o), branches: (o) => mini.git.branches(o) }, {
      has: async (path) => { const st = await fsx.stat(path); return st.exists !== false; },
      read: (path) => fsx.read(path),
    });
    let keys = 0, cards = 0, ids = 0, asking: { view: EditorView; path: string; gen: number } | null = null;
    /** Files git would not tell of, so that a caret that moves about in one does not ask again each time. */
    const quiet = new Map<string, number>();
    const heads = new Map<string, string>();
    const setCard = (c: LineCard | null) => { s.current.card = c; paintCard(c); };

    // ---------------------------------------------------------------- the words
    const linesOf = (doc: Text): string[] => doc.toJSON();
    /** Ask who last changed the lines of the text as it stands. */
    const learn = async (view: EditorView, core: EditorCore, path: string, n: number): Promise<void> => {
      const g = s.current.gen, doc = view.state.doc, dirty = p().unsaved(path), whole = doc.lines <= WHOLE_LINES;
      if ((asking?.view === view && asking.path === path && asking.gen === g) || quiet.get(path) === g || (dirty && doc.length > SENT_MAX)) return;
      const mine = { view, path, gen: g }, key = ++keys, from = whole ? 1 : Math.max(1, n - STRETCH), to = whole ? doc.lines : Math.min(doc.lines, n + STRETCH);
      asking = mine;
      core.historyAsked(view, key);
      try {
        const where = await asks.where(path), text = dirty ? doc.toString() : undefined;
        const blame = await asks.blame(where.repo, where.path, { ...(text === undefined ? {} : { text: p().crlf(path) ? text.replaceAll("\n", "\r\n") : text }), ...(whole ? {} : { from, to }) });
        if (blame.state !== "ok") quiet.set(path, g); // the same answer for every line
        // Saved by somebody else in the meantime: the file is read again soon, and then this is asked again.
        else if (whole && !covers(blame, doc.lines, doc.line(doc.lines).length === 0)) return;
        core.historyTold(view, key, { blame, gen: g, path, where, from, to } satisfies Told);
      } catch (e) { if (!(e instanceof Late)) quiet.set(path, g); } finally { if (asking === mine) asking = null; }
      if (p().view.current === view && p().active.current === path && onRef.current && view.hasFocus && view.state.selection.main.empty) say(view, core);
    };
    /** Line `n` of the text now: its commit, null when it is not committed; undefined when that is not known. */
    const whoAt = (view: EditorView, core: EditorCore, n: number): { told: Told; commit: GitBlameCommit; path: string; line: number } | null | undefined => {
      const k = core.historyOf(view, n), told = k?.told as Told | undefined;
      if (!k || !told || told.path !== p().active.current) return undefined;
      if (told.blame.state === "untracked" || k.line === null) return told.blame.state === "ok" || told.blame.state === "untracked" ? null : undefined;
      const at = blameAt(told.blame, k.line);
      if (!at) return undefined;
      return at.commit && at.range.origStart !== undefined ? { told, commit: at.commit, path: at.range.path ?? told.where.path, line: at.range.origStart + k.line - at.range.start } : null;
    };
    const say = (view: EditorView, core: EditorCore): void => {
      const line = view.state.doc.lineAt(view.state.selection.main.head), who = s.current.words && line.length <= LONG_LINE ? whoAt(view, core, line.number) : undefined;
      core.historySays(view, line.number, who === undefined ? null : {
        text: lineWords(who?.commit ?? null, who ? trailAgo(who.commit.at, Date.now()) : ""),
        title: `${who ? `${exactTime(who.commit.at)}\n` : ""}Press to see this change (${formatShortcut(LINE_KEY)})`,
      });
    };
    const rest = (view: EditorView): void => {
      const core = loadedEditorCore(), path = p().front;
      if (!core || !path || !onRef.current || !labRef.current || !s.current.words || p().view.current !== view || p().active.current !== path || !p().editing() || s.current.screens.length) return;
      const n = view.state.doc.lineAt(view.state.selection.main.head).number, told = core.historyOf(view, n)?.told as Told | undefined;
      const fits = !!told && told.path === path && told.gen === s.current.gen, line = fits ? core.historyOf(view, n)?.line : null;
      if (!fits || (line && (line < told.from || line > told.to))) void learn(view, core, path, n);
      say(view, core);
    };
    const again = (): void => { quiet.clear(); const v = p().view.current; if (v?.hasFocus) rest(v); };

    // ---------------------------------------------------------------- the card
    const place = (view: EditorView): Pick<LineCard, "x" | "y" | "up"> => {
      const box = view.scrollDOM.getBoundingClientRect(), head = view.state.doc.lineAt(view.state.selection.main.head);
      const first = view.coordsAtPos(head.from, 1), last = view.coordsAtPos(head.to, -1) ?? first, x = Math.max(8, view.contentDOM.getBoundingClientRect().left);
      const below = Math.min(last?.bottom ?? box.top + 40, box.bottom) + 4, top = Math.max(first?.top ?? box.top, box.top), up = below + 320 > window.innerHeight && top - 4 > window.innerHeight - below;
      return { x, y: up ? top - 4 : below, up };
    };
    const closeCard = (): void => { cards++; setCard(null); };
    const noteOf = (e: unknown): string => shutWords(e) ?? `This could not be looked up. ${explain(e)}`;
    /** The card about the line the caret is on. */
    const openCard = async (): Promise<void> => {
      const view = p().view.current, core = loadedEditorCore(), path = p().front;
      if (!view || !core || !path || !onRef.current || !p().editing()) return;
      const mine = ++cards, n = view.state.doc.lineAt(view.state.selection.main.head).number, at = place(view), name = basename(path), doc = view.state.doc;
      const show = (c: Partial<LineCard>) => { if (mine === cards) setCard({ repo: "", name, steps: [], index: 0, busy: false, ...at, ...(s.current.card ?? {}), ...c }); };
      s.current.card = null;
      const known = core.historyOf(view, n)?.told as Told | undefined, who = known?.gen === s.current.gen ? whoAt(view, core, n) : undefined;
      if (who) show({ repo: who.told.where.repo, steps: [{ commit: who.commit, path: who.path, line: who.line }], busy: true }); else show({ busy: true });
      try {
        const where = await asks.where(path), ask = traceAsk(asks, where.repo);
        let step: Step | null = null;
        if (who) step = await stepAt(ask, who.commit, who.path, who.line);
        else {
          const head = await asks.head(where.repo);
          if (!head) { show({ busy: false, note: "Nothing has been committed here yet, so there is no history to show." }); return; }
          const old = await asks.old(where.repo, head.sha, where.path);
          if (old.kind !== "text") { show({ busy: false, note: old.kind === "missing" ? NOT_IN_GIT : `${name} is too large, or was not text at the last commit, so its lines can't be followed.` }); return; }
          const text = linesOf(doc), from = lineBefore(partsFrom(changesBetween(old.lines, text), old.lines, text), n), before = from.line === undefined ? undefined : { sha: head.sha, path: where.path, line: from.line };
          if (from.part) step = { commit: null, path: where.path, line: n, was: from.part.was, ...(before ? { before } : {}) };
          else {
            // git counts no line after the last line break.
            const found = before && before.line <= old.lines.length - (old.text.endsWith("\n") ? 1 : 0) ? await lineAt(ask, before) : null;
            if (!found) { show({ busy: false, note: "This is the empty end of the file, so there is nothing to look up here." }); return; }
            show({ repo: where.repo, steps: [{ ...found }] });
            step = await stepAt(ask, found.commit, found.path, found.line);
          }
        }
        show({ repo: where.repo, steps: [step], busy: false });
      } catch (e) { if (!(e instanceof Late)) show({ busy: false, steps: [], note: noteOf(e) }); }
    };
    /** The change before the one the card shows, at the line this one came from; or back towards today. */
    const walk = async (dir: 1 | -1): Promise<void> => {
      const c = s.current.card, step = c?.steps[c.index];
      if (!c || c.busy || !step) return;
      if (dir < 0 || c.steps[c.index + 1]) { const index = c.index + dir; if (index >= 0) setCard({ ...c, index }); return; }
      if (!step.before) return;
      const mine = cards;
      setCard({ ...c, busy: true });
      const put = (next: Partial<LineCard>) => { const old = s.current.card; if (mine === cards && old) setCard({ ...old, ...next }); };
      try {
        const ask = traceAsk(asks, c.repo), found = await lineAt(ask, step.before);
        if (!found) { put({ busy: false }); return; }
        put({ busy: false, steps: [...c.steps, await stepAt(ask, found.commit, found.path, found.line)], index: c.index + 1 });
      } catch (e) { if (!(e instanceof Late)) { put({ busy: false }); mini.ui.toastError(noteOf(e)); } }
    };

    // ---------------------------------------------------------------- the pages
    const show = (screen: Opened, o: { over?: boolean } = {}): void => {
      if (!onRef.current) return;
      closeCard();
      p().clearWay();
      const next = { ...screen, id: ++ids } as Screen;
      setScreens((list) => (o.over ? [...list, next] : [next]));
    };
    /** A commit another app names (`show.changes {commit}`), by its id and a folder of the workspace. */
    const showHanded = async (rev: string, folder: string): Promise<void> => {
      const turn = asks.turn();
      let repo = "";
      try { repo = await asks.repoOf(folder); } catch { /* the page says what is wrong */ }
      if (turn !== asks.turn()) return;
      closeCard(); p().clearWay(); setGuest(true);
      setScreens([{ kind: "commit", id: ++ids, repo, rev }]);
    };
    const leave = (): void => setScreens((l) => (l.length ? [] : l));
    const close = (): void => { leave(); p().back(); };
    const goBack = (): void => { if (s.current.screens.length > 1) setScreens((l) => l.slice(0, -1)); else close(); };
    /** The history of the file in front; of the lines that are selected, where that is more than one. Without a file, of everything. */
    const showFile = (): void => {
      const path = p().front, v = p().view.current;
      if (!path) { showCommits(); return; }
      const lines = v && p().editing() ? chosen(v) : null;
      show({ kind: "file", path, ...(lines && lines.to > lines.from ? { lines } : {}) });
    };
    const showCommits = (o: { over?: boolean } = {}): void => show({ kind: "commits", repo: s.current.repo ?? "" }, o);
    const showCommit = (rev: string, o: { repo?: string; file?: string; over?: boolean } = {}): void => show({ kind: "commit", repo: o.repo ?? s.current.repo ?? "", rev, ...(o.file ? { file: o.file } : {}) }, { over: !!o.over });
    const showCompare = (ends: Ends, o: { repo?: string; file?: string; over?: boolean } = {}): void => show({ kind: "compare", repo: o.repo ?? s.current.repo ?? "", ...ends, ...(o.file ? { file: o.file } : {}) }, { over: !!o.over });
    /** What Quick open says of a commit's id, or of two points to compare ("compare main"); null where there is no such thing here. */
    const findCommit = async (typed: string): Promise<{ title: string; sub: string; go(): void } | null> => {
      if (!onRef.current || s.current.repo === null) return null;
      const at = s.current.repo, two = compareIn(typed), id = commitIdIn(typed) ?? typed;
      if (two) try {
        const { branches, current } = await asks.branches(at);
        const point = async (word: string): Promise<string | null> => (/^(?:head|last)$/i.test(word) ? "HEAD" : branchFor(branches, word)?.name ?? (commitIdIn(word) ? (await asks.info(at, word)).sha : null));
        const now = !two.to || /^now$/i.test(two.to), ends = { from: two.from ? await point(two.from) : usualFrom(branches, current), to: now ? null : await point(two.to) };
        if (ends.from === null || (!now && ends.to === null)) return null;
        const { from, to } = ends;
        return { title: compareTitle({ from, to }), sub: "The files that differ", go: () => showCompare({ from, to }, { repo: at }) };
      } catch { return null; }
      try { const c = await asks.info(at, id); return { title: c.subject || c.short, sub: `${c.author}, ${trailAgo(c.at, Date.now()).toLowerCase()}`, go: () => showCommit(c.sha, { repo: at }) }; } catch { return null; }
    };

    // ---------------------------------------------------------------- lines brought back
    /** Give the file other lines, in its tab, as one Undo step. Nothing is written: the person saves. */
    const change = async (path: string, make: (now: string[]) => string[] | string, done: string): Promise<void> => {
      const turn = asks.turn();
      try { await p().openFile(path); } catch { return; } // the Editor has said why
      const v = p().view.current, core = loadedEditorCore();
      if (turn !== asks.turn() || !onRef.current || !v || !core || p().active.current !== path || !p().docOf(path)) return;
      const next = make(linesOf(v.state.doc));
      if (typeof next === "string") { mini.ui.toast(next); return; }
      leave();
      const did = core.putLines(v, next);
      v.focus();
      mini.ui.toast(did ? `${done} Undo takes it back.` : `${basename(path)} reads like that already.`);
    };
    const bringBack = (path: string, lines: readonly string[], when: string): Promise<void> => change(path, () => [...lines], `${basename(path)} reads as it did ${when}.`);
    /** The lines of one part of a change, as they were in `then`. */
    const bringPart = (path: string, then: readonly string[], part: Pick<Part, "a" | "an" | "now">): Promise<void> => change(path, (text) => {
      const back = broughtBack(then, text, part);
      if (back === "there") return "Those lines are in the file already.";
      if (back === "unsure") return "The lines around them have changed too much since to know where these belong. Open that version and copy them instead.";
      return [...text.slice(0, back.from - 1), ...back.text, ...text.slice(back.to)];
    }, `Brought back ${part.an === 1 ? "1 line" : `${part.an.toLocaleString("en-US")} lines`}.`);

    // ---------------------------------------------------------------- the branch moves
    /** Which commit the repository of what is in front is at. Anything new counts `gen` up. */
    let looking = false, lookAgain = false;
    const look = async (): Promise<void> => {
      if (looking) { lookAgain = true; return; }
      looking = true;
      try {
        const path = p().front, at = path ? (await asks.where(path)).repo : "", head = (await asks.head(at))?.sha ?? "";
        if (!onRef.current) return;
        s.current.repo = at; setRepo(at);
        const had = heads.get(at);
        heads.set(at, head);
        if (had !== undefined && had !== head) { s.current.gen++; setGen(s.current.gen); again(); }
      } catch (e) { if (!(e instanceof Late) && shutOut(e)) { s.current.repo = null; setRepo(null); } } finally {
        looking = false;
        if (lookAgain) { lookAgain = false; if (onRef.current) void look(); }
      }
    };
    const clear = (): void => { asks.clear(); cards++; asking = null; quiet.clear(); heads.clear(); s.current.gen++; setGen(s.current.gen); setCard(null); setScreens([]); setRepo(null); };
    const setShown = (yes: boolean): void => {
      s.current.words = yes; setWords(yes);
      const v = p().view.current, core = loadedEditorCore();
      if (v && core && !yes) core.historySays(v, 1, null);
      void Promise.resolve(mini.kv?.set(WORDS_KEY, yes)).catch(() => { /* it holds while the Editor is open */ });
    };
    /** The lines of a file as they are now, edits that are not saved included; null when it is not there. */
    const nowOf = async (path: string): Promise<string[] | null> => {
      const doc = p().docOf(path);
      if (doc) return linesOf(doc);
      const st = await fsx.stat(path).catch(() => null);
      return st && st.exists !== false && st.kind === "file" ? fsx.read(path).then(splitLines, () => null) : null;
    };
    const ofSelection = (): void => { const v = p().view.current, sel = v && chosen(v); if (sel && sel.to > sel.from) showFile(); else void openCard(); };
    return { asks, nowOf, unsaved: (path: string): boolean => p().unsaved(path), rest, again, look, clear, openCard, closeCard, walk, showFile, showCommits, showCommit, showCompare, showHanded, findCommit, ofSelection, leave, close, goBack, bringBack, bringPart, setShown, show, openDraft: (d: { text: string; title: string }) => { leave(); p().openDraft(d); }, openAt: async (path: string, line?: number) => { leave(); await p().openFile(path, line ? { line } : undefined).catch(() => {}); p().view.current?.focus(); } };
  }, []);

  // Into the buffer in front while the switch is on, and out of it when it is not. Looked at after every draw, which is next to
  // nothing: a file read again from disk comes with a buffer of its own, under the same name.
  useEffect(() => {
    const v = now.current.view.current, core = loadedEditorCore();
    if (v && core) core.historyIn(v, lab && live && front ? { onRest: me.rest, onPress: () => void me.openCard() } : null);
  });
  useEffect(() => { me.closeCard(); }, [front, me]);

  useEffect(() => { if (on) return () => me.clear(); }, [on, me]);
  useEffect(() => { if (guest && !screens.length) setGuest(false); }, [guest, screens]);
  useEffect(() => {
    if (!lab) return;
    void Promise.resolve(mini.kv?.get(WORDS_KEY)).then((v) => { if (v === false) { s.current.words = false; setWords(false); } }, () => {});
    const key = (e: KeyboardEvent) => {
      const file = isKey(e, "H");
      if (e.defaultPrevented || !onRef.current || !(file || isKey(e, "L")) || document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      if (e.repeat) return;
      if (!file) void me.openCard(); else if (s.current.screens.length) me.close(); else me.showFile();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [lab, me]);

  // Where the folder is in time: asked on the way in and when somebody comes back, and told by git's own folder in between.
  useEffect(() => { if (live) void me.look(); }, [live, front, me]);
  useEffect(() => {
    if (!live) { me.closeCard(); return; }
    let hidden = false;
    const back = () => { if (!hidden) void me.look(); };
    const offs = [
      mini.on("visibility", (v) => { hidden = !v; if (v) back(); }),
      mini.on("access", () => { me.again(); back(); }),
      mini.on("context", () => { me.clear(); queueMicrotask(back); }),
    ];
    window.addEventListener("focus", back);
    return () => { for (const off of offs) off(); window.removeEventListener("focus", back); };
  }, [live, me]);
  useEffect(() => {
    if (!live || repo === null) return;
    let ended = false, off: (() => void) | undefined, timer: ReturnType<typeof setTimeout> | undefined;
    // A folder that is a copy of a repository's (a worktree) has only a file there: then coming back to the Editor looks.
    void (async () => mini.fs.watch(toHostPath(join(repo, ".git")), () => { clearTimeout(timer); timer = setTimeout(() => void me.look(), SETTLE_MS); }))().then((stop) => { if (ended) stop(); else off = stop; }, () => {});
    return () => { ended = true; clearTimeout(timer); off?.(); };
  }, [live, repo, me]);

  useEffect(() => { if (covered) { me.closeCard(); me.leave(); } }, [covered, me]);

  const picked = useCallback((): boolean => on && !!now.current.front, [on]);
  return { ...me, on: lab, live: lab && live, gen, repo: lab && live ? repo : null, words, picked, taken, front, screens: on ? screens : NONE, card: live ? card : null };
}
const NONE: Screen[] = [];
export const NOT_IN_GIT = "This file is not in a commit under this name yet, so it has no history. It begins with the first commit that has it.";

/** Why git can't be asked here at all, in this feature's words; null when it is one thing that failed. */
export function shutWords(e: unknown): string | null {
  const why = shutOut(e);
  if (!why) return null;
  return why.kind === "no-repo" ? "This folder is not kept in git, so it has no history. To start one, run git init in Terminal."
    : why.kind === "outside" ? "This folder is part of a bigger repository. Open the repository's own folder as your workspace to see its history." : why.text;
}

/** The lines that are selected, or the caret's. A line the selection only just reaches the start of is not one of them. */
function chosen(v: EditorView): Span {
  const { from, to } = v.state.selection.main, a = v.state.doc.lineAt(from), b = v.state.doc.lineAt(to);
  return { from: a.number, to: b.number > a.number && to === b.from ? b.number - 1 : b.number };
}
