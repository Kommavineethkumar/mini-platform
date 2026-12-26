// The marks of errors named by something outside the Editor (the last run in Terminal, the page being built), in the file in front,
// and going from one to the next, also across files. What named them is `known`; the buffers' own half is ./errorField.
import type { RefObject } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { loadedEditorCore } from "../editorCoreLazy";
import { lineNow } from "../gitchanges/files";
import type { ErrorField, RunCallbacks, RunMark } from "./errorField";
import { counted, nextError, type RunError } from "./model";

interface OpenFile { path: string; mtime: number; kind: string; draft?: boolean; dirty?: boolean; external?: boolean; unavailable?: boolean }
export interface ErrorMarksDeps {
  view: RefObject<EditorView>;
  active: RefObject<string | null>;
  front: string | null;
  files: readonly OpenFile[];
  /** The text of an open file as it is on disk, as far as the Editor knows. */
  saved(path: string): Text | undefined;
  /** Open a file at a place, or go there in the one that is open. */
  open(path: string, at: { line: number; column?: number }): Promise<unknown>;
}
/** `id`: another one when any of it changed. `read`: unix ms, when the files were read by what names the errors. */
export interface KnownErrors { id: string; errors: readonly RunError[]; read: number }

const NONE: ReadonlySet<number> = new Set();
/** Host times come in seconds or milliseconds. */
export const hostMs = (t: number): number => (t > 0 && t < 1e11 ? t * 1000 : t);
type Core = NonNullable<ReturnType<typeof loadedEditorCore>>;

export interface ErrorMarks {
  /** Whose lines were edited since. */
  gone: ReadonlySet<number>;
  /** What is being said at the caret, for a screen reader. */
  said: string | null;
  step(dir: 1 | -1): boolean;
  goTo(i: number): void;
  /** Start again at the first one. */
  restart(): void;
}

/** `field`: which marks of the lazy editor chunk are this source's. The same function at every render. */
export function useErrorMarks(d: ErrorMarksDeps, on: boolean, known: KnownErrors | null, field: (core: Core) => ErrorField): ErrorMarks {
  const [gone, setGone] = useState<{ run: string; which: ReadonlySet<number> }>({ run: "", which: NONE });
  const [said, setSaid] = useState<string | null>(null);
  const last = useRef(-1);
  /** The one being gone to, until its file is in front with its marks. */
  const going = useRef<number | null>(null);
  const now = useRef({ d, known, on });
  now.current = { d, known, on };
  const goneNow = useRef(gone);
  goneNow.current = gone;
  const restart = useCallback(() => { last.current = -1; going.current = null; }, []);
  useEffect(() => { if (!on) setSaid(null); }, [on]);

  const drop = useCallback((run: string, which: readonly number[]) => {
    if (!which.length) return;
    const g = goneNow.current, next = { run, which: new Set([...(g.run === run ? g.which : []), ...which]) };
    goneNow.current = next;
    setGone(next);
  }, []);
  /** Their lines are there after all. */
  const back = useCallback((which: readonly number[]) => {
    const g = goneNow.current;
    if (!which.some((i) => g.which.has(i))) return;
    const next = { run: g.run, which: new Set([...g.which].filter((i) => !which.includes(i))) };
    goneNow.current = next;
    setGone(next);
  }, []);
  /** Files in which not every place was there, and when they were written. */
  const late = useRef(new Map<string, { id: string; mtime: number }>());
  const step = useRef<(dir: 1 | -1) => boolean>(() => false);
  const calls = useMemo<RunCallbacks>(() => ({ onStep: (dir) => step.current(dir), onGone: drop, onShow: setSaid }), [drop]);

  /** Bring the marks of the file in front up to the run. A buffer keeps its own marks through edits and saves, so one run is put in once. */
  const place = useCallback(() => {
    const { d, known, on } = now.current, v = d.view.current, core = loadedEditorCore(), path = d.active.current;
    if (!v || !core || !path) return;
    const f = field(core);
    const file = d.files.find((f) => f.path === path), mine = (known?.errors ?? []).flatMap((e, i) => (e.file === path ? [{ e, i }] : []));
    if (!on || !known || !file || file.kind !== "text" || file.draft || !mine.length) { f.show(v, null, calls); return; }
    // Named before the Editor had read the file as it is now (another tool wrote it): looked at once more when it has.
    const was = late.current.get(path);
    if (f.shown(v) === known.id && !(was?.id === known.id && was.mtime !== file.mtime)) return;
    const disk = d.saved(path), doc = v.state.doc, marks: RunMark[] = [], changed: number[] = [];
    // Written since the run began: the run read another text, and which of its lines are still there is not known.
    const sure = !!disk && !file.external && !file.unavailable && hostMs(file.mtime) <= known.read;
    const before = disk && !disk.eq(doc) ? disk.toString() : null, after = before === null ? "" : doc.toString();
    for (const { e, i } of mine) {
      const line = before === null || !sure ? e.line : lineNow(before, after, e.line);
      if (!sure || !disk || e.line > disk.lines || line > doc.lines || disk.line(e.line).text !== doc.line(line).text) { changed.push(i); continue; }
      marks.push({ i, line, ...(e.column ? { column: e.column } : {}), words: e.words, warning: e.warning });
    }
    f.show(v, { id: known.id, marks }, calls);
    if (changed.length) late.current.set(path, { id: known.id, mtime: file.mtime }); else late.current.delete(path);
    if (was?.id === known.id) back(marks.map((m) => m.i));
    drop(known.id, changed);
  }, [calls, drop, back, field]);
  const stamp = d.files.map((f) => `${f.path}\0${f.mtime}`).join("\n");
  const arrive = useCallback(() => {
    place();
    const { d, known } = now.current, i = going.current, v = d.view.current, core = loadedEditorCore();
    if (i === null || !v || !core || known?.errors[i]?.file !== d.active.current || field(core).shown(v) !== known?.id) return;
    going.current = null;
    field(core).goTo(v, i);
  }, [place, field]);
  useEffect(arrive, [arrive, on, known, d.front, stamp]);

  // ---- going there
  const goTo = useCallback((i: number) => {
    const { d, known } = now.current, e = known?.errors[i];
    if (!e) return;
    last.current = i;
    const at = { line: e.line, ...(e.column ? { column: e.column } : {}) };
    going.current = null;
    // Opened first also when it is in front: its preview or its changes may be showing instead of the text.
    void d.open(e.file, at).then(() => { if (last.current === i) { going.current = i; arrive(); } }, () => { /* the Editor said why it could not be opened */ });
  }, [arrive]);
  step.current = (dir) => {
    const { d, known } = now.current, errors = known?.errors ?? [], g = goneNow.current, which = g.run === known?.id ? g.which : NONE;
    if (!errors.length) return false;
    const v = d.view.current, core = loadedEditorCore(), here = d.active.current;
    const p = v && core && errors.some((e) => e.file === here) ? field(core).place(v) : null;
    let at = last.current;
    if (p && p.open === null) {
      const i = dir > 0 ? p.after : p.before;
      if (i !== null && counted(errors, i)) { goTo(i); return true; }
      // Past the last one of this file: on to the next file.
      const mine = errors.flatMap((e, k) => (e.file === here ? [k] : []));
      at = i ?? (dir > 0 ? mine.at(-1) : mine[0]) ?? at;
    } else if (p) at = p.open ?? at;
    if (at < 0 && dir < 0) at = 0;
    const i = nextError(errors, which, at, dir);
    if (i !== null) goTo(i);
    return i !== null;
  };

  // F8 outside the text too (the file list, an empty Editor). In the text the editor hears it first, and so do a file's own problems.
  const any = !!known?.errors.length;
  useEffect(() => {
    if (!any) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "F8" || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (step.current(e.shiftKey ? -1 : 1)) e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [any]);

  const stepNow = useCallback((dir: 1 | -1) => step.current(dir), []);
  return { gone: gone.run === known?.id ? gone.which : NONE, said, step: stepNow, goTo, restart };
}
