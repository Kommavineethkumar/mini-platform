// Undo and redo of what was done in this window, for an app that keeps a history (@mini/sdk/history, developer/version-history.md).
//
//   const steps = useSteps({ ns: "countdowns", onDone: (said) => { void reload(); say(said); }, onError: failed });
//   steps.did(answer.version);                    // after a change; a list of versions goes back as one step
//   <StepButtons steps={steps} />                 // Ctrl+Z and Shift+Ctrl+Z work without them too
//
// A step is the versions one press made. Undo asks the app to take exactly those back, all or none, and only where nothing newer was
// written in the same field; that answer's own versions are what Redo takes back. A step of more than the app takes at once goes back in
// parts, and what could not go stays a step. Nothing is remembered beyond this window: what was
// done earlier, or by somebody else, is in the history of the item.
import { mini } from "@mini/sdk";
import type { RestoreAnswer } from "@mini/sdk/history";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";

/** The steps that can go back. */
const STEPS = 100;
/** Changes that an app takes back at once (HISTORY_LIMITS.group). */
const AT_ONCE = 100;
export type Call = <T>(action: string, input: unknown) => Promise<T>;
export interface Steps {
  canUndo: boolean; canRedo: boolean; busy: boolean;
  /** Something was done: these versions are one step. What was undone before it can no longer be redone. */
  did(versions: string | undefined | readonly (string | undefined)[]): void;
  undo(): Promise<void>; redo(): Promise<void>;
  /** Undo in a message about one step: that step goes back, whatever came after it. */
  takeBack(versions: string | undefined | readonly (string | undefined)[]): Promise<void>;
}
const listed = (v: string | undefined | readonly (string | undefined)[]): string[] => (typeof v === "string" ? [v] : v ?? []).filter((x): x is string => !!x);
const typing = (t: EventTarget | null): boolean => t instanceof HTMLElement && (t.isContentEditable || !!t.closest("input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, select"));

export function useSteps({ ns, onDone, onError, call = (a, i) => mini.call(a, i as never) as never, place }: {
  /** The app's action namespace: "countdowns". */
  ns: string;
  onDone: (said: string, way: "undo" | "redo") => unknown;
  onError: (e: unknown) => void;
  call?: Call;
  /** What the steps belong to (a workspace): with another one they are forgotten. */
  place?: string;
}): Steps {
  const [state, set] = useState<{ back: string[][]; forth: string[][] }>({ back: [], forth: [] }), [busy, setBusy] = useState(false);
  const now = useRef(state), running = useRef(false), on = useRef({ onDone, onError, call });
  on.current = { onDone, onError, call };
  const put = useCallback((s: typeof state) => { now.current = s; set(s); }, []);
  useEffect(() => put({ back: [], forth: [] }), [place]);
  const go = useCallback(async (way: "undo" | "redo", which?: string[]) => {
    const from = way === "undo" ? now.current.back : now.current.forth, step = which ?? from.at(-1);
    if (!step?.length || running.current) return;
    running.current = true; setBusy(true);
    try {
      const next: string[] = [], without = (all: string[][]) => all.filter((x) => x !== step && x.join() !== step.join());
      let text = "", left = step, failed: unknown;
      while (left.length) {
        try {
          const done = await on.current.call<RestoreAnswer>(`${ns}.history.restore.v1`, { undo: left.slice(0, AT_ONCE) });
          text = done.text; next.unshift(...done.undo.input.undo); left = left.slice(AT_ONCE);
        } catch (e) { if (!next.length) throw e; failed = e; break; }
      }
      const to = (all: string[][]) => [...without(all), ...(left.length ? [left] : [])];
      put(way === "undo" ? { back: to(now.current.back), forth: [...now.current.forth, next] } : { back: [...now.current.back, next], forth: to(now.current.forth) });
      if (step.length > AT_ONCE) text = `Undone: ${next.length} changes`;
      await on.current.onDone(way === "undo" ? text : text.replace(/^Undone/, "Redone"), way);
      if (failed) on.current.onError(failed);
    } catch (e) {
      // One that is no longer possible would stand in the way of the ones before it.
      const code = (e as { code?: string } | null)?.code;
      if (code === "conflict" || code === "not_found") put({ back: now.current.back.filter((x) => x !== step), forth: now.current.forth.filter((x) => x !== step) });
      on.current.onError(e);
    } finally { running.current = false; setBusy(false); }
  }, [ns, put]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || !(e.ctrlKey || e.metaKey) || e.isComposing || typing(e.target) || document.querySelector("[role=dialog], [role=menu]")) return;
      const key = e.key.toLowerCase(), way = key === "z" ? (e.shiftKey ? "redo" : "undo") : key === "y" && e.ctrlKey && !e.shiftKey ? "redo" : null;
      if (!way || !(way === "undo" ? now.current.back : now.current.forth).length) return;
      e.preventDefault();
      if (!e.repeat) void go(way);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go]);
  return useMemo(() => ({
    canUndo: state.back.length > 0, canRedo: state.forth.length > 0, busy,
    did: (v) => { const step = listed(v); if (step.length) put({ back: [...now.current.back, step].slice(-STEPS), forth: [] }); },
    undo: () => go("undo"), redo: () => go("redo"),
    takeBack: (v) => go("undo", listed(v)),
  }), [state, busy, go, put]);
}
