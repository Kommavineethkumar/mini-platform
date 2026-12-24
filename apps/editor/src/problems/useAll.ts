// One list of problems, whoever found them (Labs, `labsCheck`): what this Editor sees by itself (./model.ts), what the project's
// checkers say (../checks), and what the last command said, run from here (../run) or typed in Terminal (../runerrors). One count,
// one walk with F8, one list to pick from. Each source still draws its own marks; what two of them say is drawn and counted once.
// It takes over while "Check as I write" is on; without it each source goes on by itself.
import type { RefObject } from "preact";
import { useEffect, useMemo, useRef } from "preact/hooks";
import type { EditorView } from "@codemirror/view";
import type { Checks } from "../checks/useChecks";
import { loadedEditorCore } from "../editorCoreLazy";
import type { Run } from "../run/useRun";
import type { RunErrors } from "../runerrors/useRunErrors";
import type { Problem } from "./list";
import type { Problems } from "./useProblems";

export interface AllHost {
  view: RefObject<EditorView>;
  front: RefObject<string | null>;
  /** The file's text shows, not a preview, a table or a comparison. */
  shows: RefObject<boolean>;
  open(path: string, at: { line: number; column?: number }): Promise<unknown>;
  /** F8 has something else to go to first: the conflicts git left in this file (../conflicts). */
  first(): boolean;
}
/** One problem to go to, as the list shows it. */
export interface Row { path: string; line: number; words: string; /** Where it comes from, to go after "Line 3, ". */ from: string; warning: boolean; go(): void }
interface Stop extends Row { at: number; open: boolean }

export interface AllProblems {
  on: boolean;
  /** The file in front first, then the others by name. */
  rows(): Row[];
  count(): number;
  step(dir: 1 | -1): void;
  subscribe(fn: () => void): () => void;
}

/** How long a file that was just opened may take to show its marks. */
const MARKS_MS = 2_000;
const nextFrame = () => new Promise<void>((r) => { requestAnimationFrame(() => r()); });
const FROM_RUN = "from your last run", foundBy = (who: string): string => `found by ${who}`;

export function useAllProblems(host: AllHost, checks: Checks, problems: Problems, run: Run, runs: RunErrors): AllProblems {
  const now = useRef({ host, checks, problems, run, runs });
  now.current = { host, checks, problems, run, runs };
  const all = useMemo(() => {
    const own = new Set<() => void>();
    let told = 0;
    /** What is marked in the text in front, in its order. */
    const here = (): Stop[] => {
      const { host: h } = now.current, v = h.view.current, core = loadedEditorCore(), path = h.front.current;
      if (!v || !core || !path || !h.shows.current) return [];
      const doc = v.state.doc, line = (at: number) => doc.lineAt(Math.min(at, doc.length)).number;
      const own = core.problemsNow(v.state), ran = core.runNow(v.state), last = core.runErrorsNow(v.state);
      return [
        ...own.list.map((p: Problem): Stop => ({ path, at: p.from, line: line(p.from), words: p.words, from: foundBy(p.source ?? "Mini"), warning: p.warning === true, open: p === own.open, go: () => core.openProblem(v, p) })),
        ...ran.list.map((x): Stop => ({ path, at: x.from, line: line(x.from), words: x.error.message, from: FROM_RUN, warning: x.error.kind === "warning", open: x.error.id === ran.open, go: () => { core.openRunError(v, x.error.id); } })),
        ...last.list.map((x): Stop => ({ path, at: x.from, line: line(x.from), words: x.words, from: FROM_RUN, warning: x.warning, open: x === last.open, go: () => { core.goToRunError(v, x.i); } })),
      ].sort((a, b) => a.at - b.at);
    };
    /** Go to a problem of a file that is not in front: the place first, then the mark on it once it is drawn. */
    const visit = async (path: string, line: number, pick: (stops: Stop[]) => Stop | undefined): Promise<void> => {
      const h = now.current.host;
      try { await h.open(path, { line }); } catch { return; } // the Editor says why
      for (const end = Date.now() + MARKS_MS; h.front.current === path && Date.now() < end; await nextFrame()) { const s = pick(here()); if (s) { s.go(); return; } }
    };
    const elsewhere = (): Row[] => {
      const { host: h, checks: c, run: r, runs: l } = now.current, path = h.shows.current ? h.front.current : null, out: Row[] = [];
      const row = (p: string, line: number, words: string, from: string, warning: boolean) => {
        out.push({ path: p, line, words, from, warning, go: () => { void visit(p, line, (s) => s.find((x) => x.words === words && x.line === line) ?? s.find((x) => x.words === words) ?? s.find((x) => x.line >= line)); } });
      };
      for (const [p, list] of c.others(path)) for (const f of list) row(p, f.line, f.words, foundBy(f.from), f.warning);
      const d = r.desk?.state(), since = d?.startedAt ?? 0;
      for (const f of d?.result?.found.files ?? []) if (f.inside && f.path !== path) for (const e of f.errors) if (!c.covers({ command: d?.what?.command ?? null, since, path: f.path, line: e.line, words: e.message })) row(f.path, e.line, e.message, FROM_RUN, e.kind === "warning");
      if (l.run) for (const e of l.errors) if (e.file !== path && !c.covers({ command: l.run.command, since: l.run.endedAt - l.run.took, path: e.file, line: e.line, words: e.words })) row(e.file, e.line, e.words, FROM_RUN, e.warning);
      return out.sort((a, b) => (a.path === b.path ? a.line - b.line : a.path < b.path ? -1 : 1));
    };
    const step = (dir: 1 | -1): void => {
      const { host: h } = now.current, stops = here(), v = h.view.current, path = h.front.current;
      const head = v?.state.selection.main.head ?? 0, at = stops.findIndex((s) => s.open);
      const next = at >= 0 ? stops[at + dir] : dir > 0 ? stops.find((s) => s.at >= head) : [...stops].reverse().find((s) => s.at <= head);
      if (next) { next.go(); return; }
      // Past the last one here: the next file that has any, round to this one when it is the only one.
      const rest = elsewhere(), files = [...new Set(rest.map((r) => r.path))];
      const to = dir > 0 ? files.find((f) => path === null || f > path) ?? files[0] : [...files].reverse().find((f) => path === null || f < path) ?? files[files.length - 1];
      const ends = (s: Stop[]) => (dir > 0 ? s[0] : s[s.length - 1]);
      if (to === undefined) { ends(stops)?.go(); return; }
      const of = rest.filter((r) => r.path === to), first = dir > 0 ? of[0] : of[of.length - 1];
      if (first) void visit(to, first.line, ends);
    };
    return {
      rows: (): Row[] => [...here(), ...elsewhere()],
      /** The Editor was drawn, and its sources laid out their marks after that. */
      drawn: () => { const n = own.size ? here().length : 0; if (n === told) return; told = n; for (const fn of [...own]) fn(); },
      count: () => here().length + elsewhere().length,
      step,
      subscribe: (fn: () => void) => {
        const offs = [now.current.checks.subscribe(fn), now.current.problems.told.subscribe(fn), now.current.run.desk?.subscribe(fn)];
        own.add(fn);
        return () => { for (const off of offs) off?.(); own.delete(fn); };
      },
    };
  }, []);

  const on = checks.on;
  useEffect(() => { if (on) all.drawn(); });
  useEffect(() => {
    if (!on) return;
    // Before the text's own keys and the other two sources': F8 is one walk.
    const key = (e: KeyboardEvent) => {
      if (e.key !== "F8" || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target instanceof Element && e.target.closest('[role="dialog"]')) return;
      if ((now.current.host.shows.current && now.current.host.first()) || !all.count()) return;
      e.preventDefault(); e.stopImmediatePropagation();
      all.step(e.shiftKey ? -1 : 1);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [on, all]);
  // Who follows this one starts anew once there are runs to follow too.
  return useMemo(() => ({ on, ...all }), [on, all, run.desk]);
}
