// The copies of a note's web pages while the sources panel is open: which there are, keeping one or all, and looking for the quotes
// again. Opening the panel asks Articles what it has and nothing else; a site is only asked on a press, one page after another, and
// "Stop" ends it after the page in hand.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { checkOne, copiesOf, isWebPdf, keepOne, pageOf, type Checked, type Copy, type Stop } from "./copies";
import type { ListedSource } from "./list";

export interface Working { what: "keep" | "check"; done: number; of: number; /** The source in hand. */ key: string }
export interface Copies {
  /** Articles is here, so copies can be kept. */
  here: boolean;
  copies: ReadonlyMap<string, Copy>;
  /** Why a page was not kept, by source key. */
  stops: ReadonlyMap<string, Stop>;
  checked: ReadonlyMap<string, Checked>;
  working: Working | null;
  /** Pages that can have a copy, and of those the ones without one. */
  pages: ListedSource[]; left: ListedSource[];
  /** Resolves to how many were kept and how many not; null when something is under way already. */
  keep: (list: readonly ListedSource[], newer?: boolean) => Promise<{ kept: number; not: number; stopped: boolean } | null>;
  check: () => Promise<{ results: Checked[]; stopped: boolean } | null>;
  stop: () => void;
}
const none = <V,>(): ReadonlyMap<string, V> => new Map();
const put = <V,>(m: ReadonlyMap<string, V>, key: string, v: V | null): ReadonlyMap<string, V> => { const next = new Map(m); if (v === null) next.delete(key); else next.set(key, v); return next; };

export function useCopies(sources: readonly ListedSource[]): Copies {
  const [copies, setCopies] = useState<ReadonlyMap<string, Copy> | null>(null);
  const [stops, setStops] = useState<ReadonlyMap<string, Stop>>(none);
  const [checked, setChecked] = useState<ReadonlyMap<string, Checked>>(none);
  const [working, setWorking] = useState<Working | null>(null);
  const run = useRef<AbortController | null>(null), now = useRef(sources), live = useRef(true);
  now.current = sources;
  const pages = sources.filter((s) => pageOf(s) && !isWebPdf(s, stops.get(s.key)));
  const asked = pages.map((s) => `${s.key} ${s.quotes.length}`).join("\n");

  const look = useCallback(async () => {
    if (run.current) return;
    const had = await copiesOf(now.current);
    if (live.current && !run.current) setCopies(had);
  }, []);
  // Also when the person comes back from another app: Read later in the Browser may have kept one, or Articles let one go.
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked again when the note's pages change, not at each key.
  useEffect(() => {
    void look();
    const back = () => { void look(); };
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, [look, asked]);
  useEffect(() => { live.current = true; return () => { live.current = false; run.current?.abort(); }; }, []);

  /** One after another, so that no site is asked for everything at once. */
  const each = async (what: Working["what"], list: readonly ListedSource[], act: (s: ListedSource, signal: AbortSignal) => Promise<void>): Promise<boolean> => {
    const mine = new AbortController();
    run.current = mine;
    try {
      for (const [done, s] of list.entries()) {
        setWorking({ what, done, of: list.length, key: s.key });
        await act(s, mine.signal);
        if (mine.signal.aborted) break;
      }
      return mine.signal.aborted;
    } finally { run.current = null; if (live.current) setWorking(null); }
  };
  return {
    here: copies !== null, copies: copies ?? none<Copy>(), stops, checked, working, pages, left: pages.filter((s) => !copies?.has(s.key)),
    keep: async (list, newer = false) => {
      if (run.current || !list.length) return null;
      let kept = 0, not = 0;
      const stopped = await each("keep", list, async (s, signal) => {
        const r = await keepOne(s, newer, signal);
        // Stopped while it was being asked: the page may be there or not, and `look` says which.
        if (signal.aborted) return;
        if ("copy" in r) { kept++; setCopies((m) => put(m ?? none<Copy>(), s.key, r.copy)); setStops((m) => put(m, s.key, null)); setChecked((m) => put(m, s.key, null)); }
        else { not++; setStops((m) => put(m, s.key, r.stop)); }
      });
      if (stopped) void look();
      return { kept, not, stopped };
    },
    check: async () => {
      const list = pages.filter((s) => s.quotes.length);
      if (run.current || !list.length) return null;
      const results: Checked[] = [];
      setChecked(none());
      const stopped = await each("check", list, async (s, signal) => {
        const r = await checkOne(s, signal);
        if (signal.aborted) return;
        results.push(r);
        setChecked((m) => put(m, s.key, r));
      });
      return { results, stopped };
    },
    stop: () => run.current?.abort(),
  };
}
