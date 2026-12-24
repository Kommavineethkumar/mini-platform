// Run and fix (Labs, `labsRun`): one test, group or command run from its own line. This looks at the file in front for what can be run
// (find.ts), works out the command for each (plan.ts), shows a mark there (marksField.ts) and keeps how each went for as long as
// the Editor is open. It runs nothing itself: a press hands exactly the command that was shown to the desk (desk.ts), and one that
// was not on screen yet is shown in the list first.
import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { extname } from "../paths";
import type { Desk } from "./desk";
import { findTargets, type Tree } from "./find";
import { type RunKind, runKind } from "./kind";
import { type How, markHere, type RunMark, showMarks } from "./marksField";
import { isGoing, runKey, type Runnable, took } from "./model";
import { type Look, planFor } from "./plan";

export interface MarksHost {
  /** The file in front whose text is in the view, or null when that is no file of this workspace. */
  front(): { path: string; view: EditorView } | null;
  /** An open file's text as it is on disk. */
  saved(path: string): Text | null;
  look: Look;
  windows: boolean;
  key: string;
  run(what: Runnable): void;
  /** Show it in the list to pick from, on top. */
  pickAt(what: Runnable): void;
  /** What was run here before. */
  before(): Promise<readonly Runnable[]>;
  onSay(words: string | null): void;
  toast(text: string): void;
  now(): number;
}

/** Longer than this it was made by a program. */
const TEXT_MAX = 1_000_000;
const EDIT_MS = 400;
/** How long what was read of the project's files is good for. */
const PROJECT_MS = 10_000;

async function parserFor(path: string, kind: RunKind): Promise<((text: string) => Tree) | undefined> {
  if (kind === "js") { const js = await import("@codemirror/lang-javascript"), ext = extname(path); return (t) => (ext === "tsx" ? js.tsxLanguage : /^[cm]?ts$/.test(ext) ? js.typescriptLanguage : js.jsxLanguage).parser.parse(t); }
  if (kind === "rust") { const { rustLanguage } = await import("@codemirror/lang-rust"); return (t) => rustLanguage.parser.parse(t); }
  if (kind === "npm") { const { jsonLanguage } = await import("@codemirror/lang-json"); return (t) => jsonLanguage.parser.parse(t); }
  return undefined;
}

/** `look`, asked once for each file. */
function once(look: Look): Look {
  const read = new Map<string, Promise<string | null>>(), there = new Map<string, Promise<boolean>>();
  const keep = <T,>(m: Map<string, Promise<T>>, k: string, get: () => Promise<T>): Promise<T> => { let p = m.get(k); if (!p) { p = get(); m.set(k, p); } return p; };
  return { read: (p) => keep(read, p, () => look.read(p)), exists: (p) => keep(there, p, () => look.exists(p)) };
}

export type Marks = ReturnType<typeof makeMarks>;
export function makeMarks(h: MarksHost) {
  let turn = 0, closed = false, timer: ReturnType<typeof setTimeout> | undefined;
  let project: { at: number; look: Look } | null = null;
  /** What was found, and in which text. */
  let found: { path: string; doc: Text; list: readonly RunMark[] } | null = null;
  /** How runs went, by their command, with the text that ran: a mark says it only while its text is still that. */
  const went = new Map<string, { how: How; words: string; body: string }>();
  /** Commands that were on screen before. */
  const seen = new Set<string>();
  /** The file each command was found in. */
  const where = new Map<string, string>();
  let going: { key: string; body: Promise<string | null> } | null = null;

  const listOf = async (path: string, kind: RunKind, text: string): Promise<RunMark[]> => {
    if (!project || h.now() - project.at > PROJECT_MS) project = { at: h.now(), look: once(h.look) };
    const { look } = project, targets = findTargets(path, kind, text, await parserFor(path, kind));
    const runs = await Promise.all(targets.map((t) => planFor(look, path, kind, text, t, h.windows)));
    return targets.flatMap((t, i): RunMark[] => { const run = runs[i]; return run ? [{ id: t.id, what: t.what, run, from: t.from, to: t.to, how: null, words: "" }] : []; });
  };

  const callbacks = {
    key: h.key, onSay: h.onSay,
    onPress: (id: string, shown: boolean) => { void press(id, shown); },
    onEdited: () => { clearTimeout(timer); timer = setTimeout(() => void refresh(), EDIT_MS); },
  };
  const draw = () => {
    const f = h.front();
    if (!f || !found || found.path !== f.path || found.doc !== f.view.state.doc) return;
    const { doc } = found;
    showMarks(f.view, found.list.map((m): RunMark => {
      const key = runKey(m.run), w = went.get(key);
      if (going?.key === key) return { ...m, how: "running", words: "Running" };
      return w && doc.sliceString(m.from, m.to) === w.body ? { ...m, how: w.how, words: w.words } : m;
    }), callbacks);
  };

  /** Look at the file in front again. */
  const refresh = async (): Promise<void> => {
    const mine = ++turn, f = h.front(), kind = f && runKind(f.path);
    clearTimeout(timer);
    if (!f || !kind || closed) { found = null; return; }
    const { path, view } = f, doc = view.state.doc;
    if (found?.path !== path || found.doc !== doc) {
      if (found?.path !== path) showMarks(view, [], callbacks); // from here on its edits are heard
      const list = doc.length > TEXT_MAX ? [] : await listOf(path, kind, doc.toString()).catch(() => []);
      const now = h.front();
      if (mine !== turn || closed || now?.path !== path || now.view.state.doc !== doc) return; // an edit asks again by itself
      found = { path, doc, list };
      for (const m of list) where.set(runKey(m.run), path);
    }
    draw();
  };
  const fresh = async () => { const f = h.front(); if (f && (found?.path !== f.path || found.doc !== f.view.state.doc)) await refresh(); };
  const here = async (): Promise<RunMark | null> => { await fresh(); const f = h.front(); return (f && found?.path === f.path && markHere(f.view.state)) || null; };

  const go = (m: RunMark, shown: boolean) => { if (shown || seen.has(runKey(m.run))) h.run(m.run); else h.pickAt(m.run); };
  const press = async (id: string, shown: boolean): Promise<void> => {
    const was = found?.list.find((m) => m.id === id);
    await fresh();
    const m = found?.list.find((x) => x.id === id);
    if (!m) { h.toast("This can't be run by itself any more"); return; }
    // The text moved on under the card: only the very command it showed counts as shown.
    go(m, shown && !!was && runKey(was.run) === runKey(m.run));
  };

  /** The text of what `key` runs, as it is on disk when it starts. */
  const bodyOf = async (key: string): Promise<string | null> => {
    const path = where.get(key), kind = path && runKind(path), text = path ? h.saved(path)?.toString() : undefined;
    if (!path || !kind || text === undefined || text.length > TEXT_MAX) return null;
    const m = (await listOf(path, kind, text).catch(() => [])).find((x) => runKey(x.run) === key);
    return m ? text.slice(m.from, m.to) : null;
  };

  /** A group runs the tests in it too, so how those went alone is no longer the last word. */
  const within = (key: string) => {
    const group = found?.list.find((m) => runKey(m.run) === key && m.what === "group");
    if (group) for (const m of found?.list ?? []) if (m.from >= group.from && m.to <= group.to) went.delete(runKey(m.run));
  };

  const forget = () => { went.clear(); seen.clear(); where.clear(); going = null; project = null; };
  return {
    refresh, here,
    /** From the keyboard: run what the caret is in. */
    runHere: async (): Promise<void> => {
      const [m, before] = await Promise.all([here(), h.before().catch(() => [])]);
      if (!m) { h.toast("Put the cursor in a test to run it"); return; }
      go(m, before.some((r) => runKey(r) === runKey(m.run)));
    },
    /** Another folder: nothing of the one that was left counts here. */
    leave: () => { forget(); found = null; },
    /** Follow the runs of `desk`. */
    follow: (desk: Desk): (() => void) => {
      let last = desk.state();
      return desk.subscribe(() => {
        const s = desk.state(), was = last;
        last = s;
        if (s.phase === was.phase && s.what === was.what) return;
        if (!s.what) { forget(); draw(); return; }
        const key = runKey(s.what);
        if (s.phase === "starting") { seen.add(key); went.delete(key); within(key); going = { key, body: bodyOf(key) }; }
        else if (!isGoing(s.phase) && going?.key === key) {
          const { body } = going;
          going = null;
          // A command the shell did not find says nothing about the test.
          if (s.phase === "passed" || (s.phase === "failed" && s.exit !== 126 && s.exit !== 127)) {
            const how = s.phase, words = `${how === "passed" ? "Passed" : "Failed"}, ${took(s.ms)}`;
            void body.then((text) => { if (text !== null && !closed && going?.key !== key) { went.set(key, { how, words, body: text }); draw(); } });
          }
        }
        draw();
      });
    },
    close: () => { closed = true; turn++; clearTimeout(timer); forget(); found = null; },
  };
}
