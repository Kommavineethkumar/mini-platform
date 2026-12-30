// About this file (Labs, `labsFileStory`): one row in a file's More menu and a key for the panel, and the line after something that is
// linked to was renamed, moved or put in Trash. With the switch off there is none of it, and nothing is looked for.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { EmptyPanel, formatShortcut } from "@mini/kit";
import { mini } from "@mini/sdk";
import { api, explain } from "../api";
import { labSwitchOn, useLabSwitch } from "../labSwitch";
import type { MoreRow } from "../MoreMenu";
import { parentPath, pathSafety } from "../policy";
import type { Change } from "../undoLast";
import { BrokenLine, type LineState } from "./BrokenLine";
import { lookIo, mendIo, nowAt, openPlace, originsOf } from "./host";
import { createLooker } from "./look";
import { mendAll, unmend, type Wrote } from "./mending";
import { STORY_KEY, type Origin } from "./origin";
import { movesOf, type Moved, type Moves } from "./refs";
import { StoryPanel, type PanelState } from "./StoryPanel";
import { leaf, linesOf, mendedWords, placeWords, verdictOf, type Broken, type Go, type Known, type Shared } from "./words";

export interface StoryNeeds {
  workspace: string | undefined;
  /** The file on screen, or null for none or one left over from another workspace. */
  file: string | null;
  /** The file that was asked for and is not there. */
  lost: string | null;
  holdsDraft: (path: string) => boolean;
  /** Show a file here, at these words where it has them. */
  open: (path: string, words?: string) => void;
  versions: (path: string) => void;
  shared: (path: string) => Promise<Shared[]>;
  openShared: (id: string) => void;
  /** Files here were written, so one that is on screen is read again. */
  wrote: (paths: string[]) => void;
  /** The last change taken back. A job over several has its own Undo under the list. */
  undo: () => void;
  /** Where the keyboard goes when the panel closes. */
  back: () => void;
}
export interface Story {
  rows: (path: string) => MoreRow[];
  /** One change here (undoLast.ts), or that it was taken back. */
  heard: (change: Change, undone?: { from: string; to: string }) => void;
  /** An item a job moved, and that the job is over. */
  follow: (from: string, to: string | null) => void;
  settled: () => void;
  /** The lost file under the name it has now: a task's or an old link's way back to it. */
  found: ComponentChildren;
  panel: ComponentChildren;
  line: ComponentChildren;
}
/** As long as Files offers to undo the change itself. */
const LINE_MS = 10 * 60_000;
/** Coming back to Files is heard more than once. */
const AGAIN_MS = 1500;
const typing = (target: EventTarget | null) => target instanceof Element && !!target.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])");

export function useStory(needs: StoryNeeds): Story {
  const on = useLabSwitch(STORY_KEY), { workspace } = needs;
  const now = useRef(needs);
  now.current = needs;
  const looker = useMemo(() => createLooker(lookIo), [workspace]);
  const [open, setOpen] = useState(false), byHand = useRef(false);
  const file = on && needs.file && !pathSafety(needs.file).blocked ? needs.file : null;

  // ---- the panel
  const [state, setState] = useState<PanelState & { workspace: string | undefined }>();
  // A Lab Off retires the panel, including when On follows before the next paint.
  // Re-enabling the Lab does not make a fresh cross-app look until the person opens About again.
  useEffect(() => mini.on("settings", (settings) => {
    if (!labSwitchOn(STORY_KEY, settings as Record<string, unknown>)) {
      setOpen(false);
      setState(undefined);
    }
  }), []);
  const [turn, setTurn] = useState(0), lastLook = useRef(0);
  const looking = open && !!file;
  useEffect(() => {
    if (!looking || !file) return;
    let live = true;
    const say = (next: Omit<PanelState, "path">) => { if (live) setState({ path: file, workspace, ...next }); };
    setState((was) => (was?.path === file && was.workspace === workspace ? was : { path: file, workspace, lines: [] }));
    const timer = setTimeout(async () => {
      lastLook.current = Date.now();
      const known: Known = { path: file, now: Date.now(), origin: null, uses: [], versions: [], shared: [], copies: [], made: [], there: () => true };
      try {
        // What Files keeps itself is there at once. The rest is looked for meanwhile.
        const [kept, versions, shared] = await Promise.all([
          originsOf(file, workspace).catch(() => ({ origin: null as Origin | null, made: [] })), api.checkpoints(file).then((r) => (r?.checkpoints ?? []).map((c) => c.createdAt).sort((a, b) => b - a), () => []), now.current.shared(file).catch(() => []),
        ]);
        if (!live) return;
        Object.assign(known, kept, { versions, shared });
        const first = linesOf(known);
        setState((was) => (was?.path === file && was.verdict ? was : { path: file, workspace, lines: first }));
        const found = await looker.uses(file, (known.origin?.was ?? []).map((w) => w.path), () => !live);
        const { note } = found;
        const origin = known.origin?.at || !note ? known.origin : { ...known.origin, path: file, at: note.at, url: note.url, title: note.title };
        say({ lines: linesOf({ ...known, ...found, origin, made: known.made.filter((m) => found.there(m.path)) }), verdict: verdictOf(found.uses, found.looked) });
      } catch (error) { say({ lines: linesOf(known), failed: `Files could not look for what uses it. ${explain(error)}` }); }
    }, state?.path === file ? 0 : 120);
    return () => { live = false; clearTimeout(timer); };
  }, [looking, file, workspace, turn, looker]);
  const again = () => { looker.stale(); setTurn((n) => n + 1); };
  // Something may have been written in Notes or on Board meanwhile.
  useEffect(() => {
    if (!looking) return;
    const look = () => { if (Date.now() - lastLook.current > AGAIN_MS) { lastLook.current = Date.now(); again(); } };
    let off = () => {};
    try { off = mini.onActive((active) => { if (active) look(); }); } catch { /* a host that does not say */ }
    window.addEventListener("focus", look);
    return () => { off(); window.removeEventListener("focus", look); };
  }, [looking]);
  const close = () => { setOpen(false); now.current.back(); };
  const toggle = () => { if (open) close(); else { byHand.current = true; setOpen(true); } };
  const pressed = useRef(toggle);
  pressed.current = toggle;
  useEffect(() => {
    if (!file) return;
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.isComposing || e.altKey || e.shiftKey || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "i" || typing(e.target) || document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      pressed.current();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [!!file]);

  // ---- a link with an old name still leads to its file
  const lost = on ? needs.lost : null, [found, setFound] = useState<{ was: string; path: string }>();
  useEffect(() => {
    if (!lost) return;
    let live = true;
    void nowAt(lost, workspace).then((path) => { if (live && path) setFound({ was: lost, path }); }, () => {});
    return () => { live = false; };
  }, [lost, workspace]);

  // ---- the line
  const [line, paintLine] = useState<LineState & { workspace: string | undefined; job: boolean }>();
  const act = useRef(0), moves = useRef<Moves>(movesOf([])), wrote = useRef<Wrote[]>([]);
  const quiet = () => { act.current++; paintLine(undefined); };
  useEffect(() => { quiet(); }, [workspace, on]);
  useEffect(() => { if (!line) return; const timer = setTimeout(() => paintLine(undefined), LINE_MS); return () => clearTimeout(timer); }, [line]);
  useEffect(() => () => { act.current++; }, []);
  const look = (moved: Moved[], job: boolean) => {
    quiet();
    looker.stale();
    if (!on || !moved.length) return;
    const mine = act.current, stopped = () => mine !== act.current;
    // After the list has been read again: that is what the person is waiting for.
    setTimeout(() => {
      if (stopped()) return;
      const all = movesOf(moved);
      void looker.broken(all, stopped).then((broken) => {
        if (stopped()) return;
        if (open) setTurn((n) => n + 1);
        if (!broken.length) return;
        moves.current = all; wrote.current = [];
        paintLine({ kind: "broken", moved, broken, workspace, job });
      }).catch(() => {});
    }, 300);
  };
  const followed = useRef<Moved[]>([]);
  const io = useMemo(() => mendIo((path) => now.current.holdsDraft(path)), []);
  const files = (done: readonly Wrote[]) => done.flatMap(({ what }) => (what.kind === "file" ? [what.path] : []));
  const mendNow = async (state: Extract<LineState, { kind: "broken" }>, job: boolean) => {
    const mine = act.current;
    paintLine({ ...state, working: true, workspace, job });
    const out = await looker.places().then((places) => mendAll(state.broken, places, moves.current, io)).catch((error): Awaited<ReturnType<typeof mendAll>> => ({ done: [], left: state.broken.filter((b) => b.can).map((what) => ({ what, why: explain(error) })) }));
    looker.stale();
    if (files(out.done).length) now.current.wrote(files(out.done));
    if (mine !== act.current) return;
    wrote.current = out.done;
    paintLine({ kind: "mended", words: mendedWords(out.done.map((w) => w.what), out.left, state.broken.filter((b) => !b.can)), undo: out.done.length > 0, rest: [...out.left.map((l) => l.what), ...state.broken.filter((b) => !b.can)], workspace, job });
    setTurn((n) => n + 1);
  };
  const undoMend = async (job: boolean) => {
    const mine = act.current, done = wrote.current;
    paintLine((was) => was && { ...was, working: true });
    const out = await unmend(done, io);
    looker.stale();
    if (files(done).length) now.current.wrote(files(done));
    if (mine !== act.current) return;
    wrote.current = [];
    paintLine({ kind: "mended", words: out.left ? `${out.left === 1 ? "One link" : `${out.left} links`} could not be put back, because the text changed since.` : done.length === 1 ? "The link is as it was." : "The links are as they were.", undo: false, rest: [], workspace, job });
    setTurn((n) => n + 1);
  };
  const openBroken = (b: Broken) => { if (b.kind === "file") now.current.open(b.path); else openPlace(b.kind === "note" ? { kind: "note", id: b.id, ...(b.line ? { line: b.line } : {}) } : { kind: "task", id: b.id }); };
  const go = (to: Go) => {
    const { file: path } = now.current;
    if (to.kind === "file") now.current.open(to.path, to.words);
    else if (to.kind === "versions") { if (path) now.current.versions(path); } else if (to.kind === "shared") now.current.openShared(to.id); else openPlace(to);
  };

  if (!on) return { rows: () => [], heard: () => {}, follow: () => {}, settled: () => {}, found: null, panel: null, line: null };
  const shown = looking && state?.path === file && state.workspace === workspace ? state : undefined, mine = line?.workspace === workspace ? line : undefined;
  return {
    rows: (path) => (path === file ? [{ key: "about", label: "About this file", icon: "info", selected: open, shortcut: formatShortcut("Mod+I"), onSelect: toggle }] : []),
    heard(change, undone) {
      if (undone && change.kind === "trash") { quiet(); again(); return; }
      if (undone) { look([undone], false); return; }
      if (change.kind === "trash") look([{ from: change.from, to: null }], false);
      else if (change.kind === "move" || change.kind === "rename") look([{ from: change.from, to: change.to }], false);
      else { quiet(); again(); }
    },
    follow: (from, to) => { if (from && from !== to) followed.current.push({ from, to }); },
    settled() { const moved = followed.current; followed.current = []; if (moved.length) look(moved.slice(0, 500), true); else looker.stale(); },
    found: lost && found?.was === lost && <EmptyPanel fill icon="file" title={leaf(found.path) === leaf(lost) ? `“${leaf(lost)}” has moved` : `“${leaf(lost)}” has another name now`}
      body={leaf(found.path) === leaf(lost) ? `It is in ${placeWords(parentPath(found.path))} now.` : `It is called “${leaf(found.path)}”${parentPath(found.path) === parentPath(lost) ? "" : ` and is in ${placeWords(parentPath(found.path))}`}.`}
      action={{ label: "Open it", icon: "file", onClick: () => now.current.open(found.path) }} />,
    panel: shown && <StoryPanel key="about" state={shown} takeFocus={byHand.current} onGo={go} onRetry={again} onClose={close} />,
    line: mine && <BrokenLine key={act.current} state={mine} onClose={quiet} onOpen={openBroken} onUndo={() => void undoMend(mine.job)}
      onMend={() => { if (mine.kind === "broken") void mendNow(mine, mine.job); }} onBack={mine.job ? undefined : () => { quiet(); now.current.undo(); }} />,
  };
}
