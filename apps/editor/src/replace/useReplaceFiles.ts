// Replace in every file (Labs, `labsReplaceFiles`), the Editor's half: runs the job one file at a time and keeps what is
// needed to undo it. A file on disk is read again and written only while it still holds the text that was searched. An open
// file changes in its own CodeMirror document, as one Undo step, and is saved only when it had no edits of its own.
import type { RefObject } from "preact";
import { useMemo, useRef } from "preact/hooks";
import type { EditorState, Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { loadedEditorCore } from "../editorCoreLazy";
import { explain, fsx } from "../files";
import { keepLineEndings } from "../grid/eol";
import { useLabSwitch } from "../labSwitch";
import { applyEdits, endLine, type Match, type Outcome, plainBreaks, swapOf } from "./model";

interface OpenTab { path: string; name: string; dirty: boolean; kind: string; draft?: boolean; external?: boolean; unavailable?: boolean }
/** What the job needs of the Editor: its open files and how it keeps and saves them (App.tsx). */
export interface EditorParts {
  view: RefObject<EditorView>;
  front: RefObject<string | null>;
  tabs: RefObject<OpenTab[]>;
  states: RefObject<Map<string, EditorState>>;
  saved: RefObject<Map<string, Text>>;
  saves: RefObject<Map<string, Promise<boolean>>>;
  seq: RefObject<number>;
  folderTaken(): boolean;
  patchTab(path: string, patch: { dirty?: boolean; mtime?: number; external?: boolean; restored?: undefined }): void;
  /** Keep the edits of `path` as its draft; or let the draft go, once the file holds them. */
  keepDraft(path: string): void;
  dropDraft(path: string): void;
  /** The files being saved changed, so a tab cannot be closed under a write. */
  saving(): void;
  /** Files changed: what is drawn from them is drawn again. */
  after(paths: string[]): void;
}

export interface ReplaceJob { path: string; text: string; matches: readonly Match[] }
export interface ReplaceState {
  busy: { undo: boolean; done: number; total: number } | null;
  end: { line: string; files: Outcome[]; undo: boolean; canUndo: boolean } | null;
}
export interface ReplaceHost {
  state(): ReplaceState;
  subscribe(fn: () => void): () => void;
  /** Whether the panel's replace part is open, and what was typed there; remembered while the Editor is. */
  memory: { open: boolean; text: string };
  nameOf(path: string): string | undefined;
  /** The file is open with edits that are not saved. */
  unsaved(path: string): boolean;
  /** `did.renamed`: said of it afterwards; each match then has its own words (`next`). `turn`: what becomes of a file's text, when that is more than each match's own words. */
  run(jobs: ReplaceJob[], replacement: string, did?: { renamed?: boolean; turn?(path: string, text: string): string }): Promise<void>;
  undo(): Promise<void>;
  stop(): void;
}

interface Kept { path: string; name: string; n: number; before: string; after: string }
const base = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
const isGone = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === "not_found";

/** `replace` is undefined while the switch is off. `rename` is the same job for a new name across files (names/), with an Undo of its own, and `lines` for whole lines that go (seevalue/). */
export function useReplaceFiles(parts: EditorParts): { replace: ReplaceHost | undefined; rename: ReplaceHost; lines: ReplaceHost } {
  const on = useLabSwitch("labsReplaceFiles");
  const now = useRef(parts);
  now.current = parts;
  const [replace, rename, lines] = useMemo(() => [makeReplaceHost(() => now.current), makeReplaceHost(() => now.current), makeReplaceHost(() => now.current)], []);
  return { replace: on ? replace : undefined, rename, lines };
}

export function makeReplaceHost(ed: () => EditorParts): ReplaceHost {
  let state: ReplaceState = { busy: null, end: null }, kept: Kept[] = [], keptSeq = -1, stopping = false;
  const fns = new Set<() => void>();
  const tell = (next: Partial<ReplaceState>) => { state = { ...state, ...next }; for (const fn of fns) fn(); };
  const tabOf = (path: string) => ed().tabs.current?.find((t) => t.path === path && t.kind === "text");
  const stateOf = (path: string): EditorState | undefined => { const v = ed().view.current; return v && ed().front.current === path ? v.state : ed().states.current?.get(path); };

  /** Put the changes into the open document of `path` as one Undo step of their own. */
  const change = (path: string, changes: { from: number; to: number; insert: string }[]): Text | null => {
    const st = stateOf(path), core = loadedEditorCore(), v = ed().view.current;
    if (!st || !core) return null;
    const spec = { changes, annotations: core.isolateHistory.of("full"), userEvent: "input.replace.all" };
    if (v && ed().front.current === path) { v.dispatch(spec); return v.state.doc; }
    const next = st.update(spec).state;
    ed().states.current?.set(path, next);
    return next.doc;
  };

  /**
   * One file from `was` to the text `turn` makes of it. `was` is compared without its line endings (a document does not hold
   * them), and `turn` is given the text as it is on disk, so the endings stay.
   */
  const one = async (path: string, n: number, was: string, turn: (text: string) => string, seq: number): Promise<{ out: Outcome; before?: string; after?: string }> => {
    const name = tabOf(path)?.name ?? base(path), want = plainBreaks(was);
    const end = (s: Outcome["state"], why?: string) => ({ out: { path, name, n, state: s, ...(why ? { why } : {}) } });
    const left = () => ed().seq.current !== seq || ed().folderTaken();
    await ed().saves.current?.get(path)?.catch(() => false);
    if (left()) return end("untouched");
    const tab = tabOf(path), doc = stateOf(path)?.doc;
    if (tab && !doc) return end("untouched");
    /** Only the lines that differ go into the document. */
    const put = (): Text | null => {
      const st = stateOf(path);
      if (!st || st.doc.toString() !== want) return null;
      const next = turn(want), a = want.split("\n"), b = next.split("\n");
      if (a.length !== b.length) { const s = swapOf(want, next); return s ? change(path, [s]) : st.doc; }
      const changes = a.flatMap((line, i) => { const s = swapOf(line, b[i] ?? ""), at = st.doc.line(i + 1).from; return s ? [{ from: at + s.from, to: at + s.to, insert: s.insert }] : []; });
      return changes.length ? change(path, changes) : st.doc;
    };
    const edited = () => { const st = stateOf(path), b = ed().saved.current?.get(path); return !st || !b || !st.doc.eq(b); };
    if (tab && (tab.draft || tab.external || tab.unavailable || edited())) {
      if (!put()) return end("changed");
      ed().patchTab(path, { dirty: true });
      ed().keepDraft(path);
      return { ...end("unsaved"), before: want, after: turn(want) };
    }
    let disk: string;
    try { disk = await fsx.read(path); } catch (e) { return isGone(e) ? end("gone") : end("failed", explain(e)); }
    if (left()) return end("untouched");
    if (plainBreaks(disk) !== want) return end("changed");
    const next = turn(disk);
    // The file was opened, closed or edited while it was being read: what is open now decides.
    if (!!tabOf(path) !== !!tab || (tab && edited())) return end("changed");
    if (!tab) {
      try { await fsx.write(path, next); } catch (e) { return isGone(e) ? end("gone") : end("failed", explain(e)); }
      return { ...end("done"), before: disk, after: next };
    }
    const written = put();
    if (!written) return end("changed");
    // The same turn a Save takes (App.tsx): a Save asked for meanwhile waits for this one.
    const job = (async (): Promise<boolean> => {
      try {
        await fsx.write(path, next);
      } catch { return false; }
      if (ed().seq.current !== seq || !tabOf(path)) return true;
      ed().saved.current?.set(path, written);
      const st = await fsx.stat(path).catch(() => null);
      if (ed().seq.current !== seq || !tabOf(path)) return true;
      const clean = stateOf(path)?.doc.eq(written) ?? false;
      if (clean) ed().dropDraft(path); else ed().keepDraft(path);
      ed().patchTab(path, { dirty: !clean, external: false, restored: undefined, ...(st ? { mtime: st.mtime } : {}) });
      return true;
    })();
    ed().saves.current?.set(path, job);
    ed().saving();
    const ok = await job;
    if (ed().saves.current?.get(path) === job) ed().saves.current?.delete(path);
    ed().saving();
    if (ok) return { ...end("done"), before: disk, after: next };
    if (ed().seq.current === seq) { ed().patchTab(path, { dirty: true }); ed().keepDraft(path); }
    return end("failed", "Its text is changed in its tab and not saved.");
  };

  /** Every item in turn, saying how far it is, until the end or Stop. */
  const all = async <T extends { path: string }>(undo: boolean, items: T[], n: (item: T) => number, step: (item: T, seq: number) => ReturnType<typeof one>) => {
    const seq = ed().seq.current ?? 0;
    stopping = false;
    tell({ busy: { undo, done: 0, total: items.length } });
    const files: Outcome[] = [], done: Kept[] = [];
    for (const item of items) {
      const skip = stopping || ed().seq.current !== seq || ed().folderTaken();
      const r = skip ? { out: { path: item.path, name: tabOf(item.path)?.name ?? base(item.path), n: n(item), state: "untouched" as const } }
        : await step(item, seq).catch((e) => ({ out: { path: item.path, name: base(item.path), n: n(item), state: "failed" as const, why: explain(e) } }));
      files.push(r.out);
      if ("before" in r && r.before !== undefined && r.after !== undefined) done.push({ path: item.path, name: r.out.name, n: r.out.n, before: r.before, after: r.after });
      if (!skip) tell({ busy: { undo, done: files.length, total: items.length } });
    }
    if (ed().seq.current === seq) ed().after(files.filter((f) => f.state === "done" || f.state === "unsaved").map((f) => f.path));
    return { files, done, seq, stopped: stopping };
  };

  return {
    state: () => (state.end && keptSeq !== ed().seq.current ? { ...state, end: null } : state), // of a workspace that was left
    subscribe: (fn) => { fns.add(fn); return () => { fns.delete(fn); }; },
    memory: { open: false, text: "" },
    nameOf: (path) => tabOf(path)?.name,
    unsaved: (path) => { const t = tabOf(path), b = ed().saved.current?.get(path), st = stateOf(path); return !!t && !!st && (!b || !st.doc.eq(b)); },
    async run(jobs, replacement, did = {}) {
      if (state.busy || !jobs.length || ed().folderTaken()) return;
      const r = await all(false, jobs, (j) => j.matches.length, (j, seq) => one(j.path, j.matches.length, j.text, (text) => did.turn?.(j.path, text) ?? applyEdits(text, j.matches, replacement), seq));
      kept = r.done; keptSeq = r.seq;
      tell({ busy: null, end: { line: endLine(r.files, { ...did, removed: !replacement, stopped: r.stopped }), files: r.files, undo: false, canUndo: kept.length > 0 } });
    },
    async undo() {
      if (state.busy || !kept.length || keptSeq !== ed().seq.current) return;
      // One that was only changed in its tab was kept without its line endings: saved since, it goes back with the ones on disk.
      const items = kept, before = new Map(items.map((k) => [k.path, k]));
      const r = await all(true, items, (k) => k.n, (k, seq) => one(k.path, k.n, k.after, (text) => (text === k.after ? k.before : keepLineEndings(text, plainBreaks(k.before), false)), seq));
      // What could not be put back yet can be tried again; what was changed since is the person's now.
      kept = r.files.flatMap((f) => { const k = before.get(f.path); return k && (f.state === "failed" || f.state === "untouched") ? [k] : []; });
      tell({ busy: null, end: { line: endLine(r.files, { undo: true, stopped: r.stopped }), files: r.files, undo: true, canUndo: kept.length > 0 } });
    },
    stop: () => { stopping = true; },
  };
}
