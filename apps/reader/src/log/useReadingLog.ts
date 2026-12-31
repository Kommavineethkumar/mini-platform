// The reading log, the half that watches a PDF being read (track.ts says what counts) and writes it down, twice a minute at most and
// whenever the view is left. Nothing is counted for a PDF from the computer, which has no path to keep it under, while presenting, or
// with the log turned off. The screen that shows the log is Log.tsx.
import { useEffect, useMemo, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import { localDay } from "@mini/sdk/days";
import { loadHome, movedTo, type Home } from "../home/home";
import { kvNow, workspaceNow } from "../library/store";
import type { PlacesKv } from "../place";
import type { DocState } from "../session";
import { finished, readEnough, totals, withDone, withReading, type Log, type Resolve } from "./model";
import { changeMonth, loadLog, loadLogSettings } from "./store";
import { Tracker } from "./track";

const FLUSH_MS = 30_000, SIGN_MS = 1_000;
const SIGNS = ["pointermove", "pointerdown", "keydown", "wheel", "touchmove", "scroll"] as const;

export interface Watched {
  s: Pick<DocState, "status" | "path" | "page" | "pages" | "title" | "name" | "generation">;
  /** It is a PDF of this workspace. */
  here: boolean;
  /** Pages in front: two when they stand side by side. */
  shown: readonly number[];
  /** Words on each page, once they are counted. */
  words: readonly number[] | null;
  /** Presenting, or a sheet over the whole page: not reading. */
  away: boolean;
}

export function useReadingLog(w: Watched): void {
  const now = useRef(w);
  now.current = w;
  const tracker = useMemo(() => new Tracker(), []);
  const path = w.s.status === "ready" && w.here ? w.s.path : "";
  const words = w.words && path ? w.shown.reduce((n, p) => n + (w.words?.[p - 1] ?? 0), 0) : null;
  const seen = w.shown.join(",");
  const watching = useRef(false);

  // One PDF, from the moment it is ready until it is closed.
  useEffect(() => {
    const kv = kvNow(), workspace = workspaceNow();
    if (!path || !kv || !workspace) return;
    let live = true, before: Log | null = null, ended = false;
    const { title, name, pages } = now.current.s, t = title || name;
    /** Pages read since it was opened, as ranges. */
    const so: number[] = [];
    /** The names PDFs had before: what was read of this one under another is read of it. */
    let home: Home | null = null;
    const names = () => loadHome(kv as unknown as PlacesKv, workspace).then((h) => { home = h; }, () => { /* only what was read under this name */ });
    const resolve: Resolve = (p) => (home && p !== path ? movedTo(home, p) : undefined) ?? p;
    const flush = () => {
      if (!watching.current) return;
      const got = tracker.take(Date.now());
      if (!got) return;
      const at = Date.now(), day = localDay(at);
      const mine = before && totals(before, resolve).find((d) => d.path === path)?.r;
      // The last page was read, and enough of the rest by now: it is finished, once.
      const end = !ended && !!before && got.r.includes(pages) && readEnough([...(mine ?? []), ...so, ...got.r], pages) && !finished(before, resolve).some((d) => d.p === path);
      so.push(...got.r);
      if (end) ended = true;
      void changeMonth(kv, workspace, day.slice(0, 7), (m) => { const next = withReading(m, day, { p: path, t, n: pages, ms: got.ms, r: got.r }); return end ? withDone(next, { p: path, t, n: pages, at }) : next; })
        .catch(() => { /* a stretch of reading that was not written down is no reason to interrupt it */ });
    };
    void Promise.all([loadLog(kv, workspace), loadLogSettings(kv, workspace), names()]).then(([log, set]) => {
      if (!live || set.off) return;
      before = log;
      watching.current = true;
      const n = now.current;
      if (!n.away && !document.hidden) tracker.show(n.shown, countOf(n), Date.now());
    }, () => { /* storage did not answer: this PDF is read without a log */ });
    let last = 0;
    const sign = () => { const t = Date.now(); if (watching.current && t - last >= SIGN_MS) { last = t; tracker.touch(t); } };
    const seenOrNot = () => { if (!watching.current) return; if (document.hidden) { tracker.pause(Date.now()); flush(); } else if (!now.current.away) tracker.resume(Date.now()); };
    const leave = () => { tracker.pause(Date.now()); flush(); };
    for (const e of SIGNS) window.addEventListener(e, sign, { capture: true, passive: true });
    document.addEventListener("visibilitychange", seenOrNot);
    window.addEventListener("pagehide", leave);
    // The pane went behind another, though the window is still in sight.
    const off = [mini.on("visibility", (visible: unknown) => { if (!watching.current) return; if (visible === false) leave(); else if (!document.hidden && !now.current.away) tracker.resume(Date.now()); })];
    // Asked once more a little later: that the file is one known by another name is found out while it is open (home/useHome.ts).
    let asked = false;
    const every = setInterval(() => { flush(); if (!asked) { asked = true; void names(); } }, FLUSH_MS);
    return () => {
      live = false;
      clearInterval(every);
      for (const e of SIGNS) window.removeEventListener(e, sign, { capture: true });
      document.removeEventListener("visibilitychange", seenOrNot);
      window.removeEventListener("pagehide", leave);
      for (const o of off) o?.();
      leave();
      watching.current = false;
      tracker.reset();
    };
  }, [path, w.s.generation]);

  useEffect(() => {
    if (!watching.current) return;
    const t = Date.now();
    if (w.away || document.hidden) tracker.pause(t); else tracker.show(now.current.shown, words, t);
  }, [seen, words, w.away, path]);
}
const countOf = (w: Watched): number | null => (w.words ? w.shown.reduce((n, p) => n + (w.words?.[p - 1] ?? 0), 0) : null);

/** Words on each page from how many are left from each page on; null for a PDF without any (a scan), or before they are counted. */
export const wordsOn = (left: readonly number[] | null): number[] | null => (left?.length && (left[0] ?? 0) > 0 ? left.map((n, i) => Math.max(0, n - (left[i + 1] ?? 0))) : null);
/** The pages in front of the person at `page`: the pair it belongs to when pages stand side by side. */
export function pagesShown(page: number, pages: number, spread: "none" | "two" | "cover"): number[] {
  if (spread === "none" || (spread === "cover" && page === 1)) return [page];
  const first = spread === "two" ? page - ((page - 1) % 2) : page - (page % 2);
  return first < pages ? [first, first + 1] : [first];
}
