// What keeps an app's screen right while it is looked at (CONTRACT § 5 "Launcher screens"): which question the rows answer, one
// answer made of its pages, and asking again every so often. Place.tsx asks and draws.
import { useEffect, useRef } from "preact/hooks";
import type { LauncherListScreen, LauncherScreen } from "@mini/types/launcher";

/** What an app is asked for: the words typed (when it does the search) and the choice of its filter, null until the person made one. */
export interface Question { query: string; filter: string | null }
export const sameQuestion = (a: Question | null, b: Question | null): boolean => !!a && !!b && a.query === b.query && a.filter === b.filter;

/** The next page after what is there. It only adds rows: what the first answer said about the screen stays. */
export function paged(a: LauncherListScreen, b: LauncherListScreen): LauncherListScreen {
  const { next: _, ...rest } = a;
  return { ...rest, sections: joined(a, b), ...(b.next ? { next: b.next } : {}) };
}

/** A section that goes on is one section, and a row that comes again is shown once. */
function joined(a: LauncherListScreen, b: LauncherListScreen): LauncherListScreen["sections"] {
  const have = new Set(a.sections.flatMap((s) => s.items.map((i) => i.id)));
  const out = a.sections.map((s) => ({ ...s }));
  for (const s of b.sections) {
    const items = s.items.filter((i) => !have.has(i.id));
    const last = out[out.length - 1];
    if (last && last.title === s.title) last.items = [...last.items, ...items];
    else if (items.length) out.push({ ...s, items });
  }
  return out;
}

/** The rows of a screen by their ids, in order. */
export const idsOf = (s: LauncherScreen | null): string => (s?.screen === "list" ? JSON.stringify(s.sections.flatMap((x) => x.items.map((i) => i.id))) : "");

/**
 * Calls `again` every `every` seconds after the last answer, while `on` and the window is visible. Coming back to a screen that
 * is due asks at once. Answers what says that an answer just came, so the wait starts over.
 */
export function useStaysCurrent(every: number | undefined, on: boolean, again: () => Promise<void> | undefined): () => void {
  const ask = useRef(again);
  ask.current = again;
  const last = useRef(0);
  useEffect(() => {
    if (!every || !on) return;
    let timer: ReturnType<typeof setTimeout> | undefined, live = true;
    const next = () => {
      clearTimeout(timer);
      if (!live || document.visibilityState === "hidden") return;
      timer = setTimeout(() => {
        const due = last.current + every * 1000 - Date.now();
        if (due > 0) { next(); return; }
        // Counted from now while it is out, and from its end after it.
        last.current = Date.now();
        void Promise.resolve(ask.current()).then(() => { last.current = Date.now(); next(); });
      }, Math.max(0, last.current + every * 1000 - Date.now()));
    };
    next();
    document.addEventListener("visibilitychange", next);
    return () => { live = false; clearTimeout(timer); document.removeEventListener("visibilitychange", next); };
  }, [every, on]);
  return () => { last.current = Date.now(); };
}
