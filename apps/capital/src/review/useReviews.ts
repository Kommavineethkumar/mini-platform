// The weekly reviews of the workspace in front, read through Capital's own action and read again when one changes; and what is being
// written in one, kept as it is typed: every pause saves, and words that could not be saved stay until they are.
import { mini } from "@mini/sdk";
import { useUnsaved } from "@mini/kit";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { explain } from "../core";
import { ANSWERS, NO_WORDS, readReview, type Review, type Words } from "./reviewModel";

/** How long typing rests before it is saved. */
const REST_MS = 700;
/** How long to gather changes before the reviews are read again. */
const GATHER_MS = 150;

type Told = Record<string, unknown> & { from: string };

export interface Reviews {
  /** Whether they were read for this workspace. */ loaded: boolean;
  reviews: Review[];
  /** Weeks the person wants no offer for. */ declined: string[];
  /** Why they could not be read; "" when they were. */ error: string;
  read: () => Promise<void>;
}
const NONE: Review[] = [], NO_WEEKS: string[] = [];

export function useReviews(workspace: string | undefined): Reviews {
  const [held, setHeld] = useState<{ workspace: string | undefined; reviews: Review[]; declined: string[] } | null>(null), [error, setError] = useState("");
  const asked = useRef(0);
  const read = useCallback(async () => {
    const mine = ++asked.current;
    try {
      const r = await mini.call<{ reviews?: Told[]; declined?: string[] } | undefined>("capital.review.list.v1", { expectedWorkspace: workspace });
      if (mine !== asked.current) return;
      setHeld({ workspace, reviews: (r?.reviews ?? []).flatMap(one => { const review = readReview({ ...one, id: one.from }); return review ? [review] : []; }), declined: r?.declined ?? [] });
      setError("");
    } catch (e) { if (mine === asked.current) setError(explain(e)); }
  }, [workspace]);
  useEffect(() => {
    setError("");
    void read();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = mini.on("storage.changed", change => {
      if (change.workspace !== workspace || !String(change.key ?? "").startsWith("capital.reviews.")) return;
      clearTimeout(timer);
      timer = setTimeout(() => void read(), GATHER_MS);
    });
    return () => { asked.current++; clearTimeout(timer); off?.(); };
  }, [read]);
  const mine = held && held.workspace === workspace ? held : null;
  return { loaded: mine !== null, reviews: mine?.reviews ?? NONE, declined: mine?.declined ?? NO_WEEKS, error, read };
}

/** Words not saved yet, by workspace and week. App keeps it, so a look at another page loses none. */
export type UnsavedWords = Map<string, Partial<Words>>;
export type Saving = "" | "saving" | "saved" | "failed";

/** What is written about the week from `from`: `flush` saves what waits and answers whether nothing is left unsaved. */
export function useReviewWords(o: { from: string; review: Review | undefined; workspace: string | undefined; unsaved: UnsavedWords; /** Reads the reviews again, for words saved while the page closes. */ read: () => Promise<void> }): {
  words: Words; write: (patch: Partial<Words>) => void; flush: () => Promise<boolean>; saving: Saving; problem: string;
} {
  const { from, review, workspace, unsaved, read } = o, key = `${workspace}|${from}`;
  const [, draw] = useState(0), [saving, setSaving] = useState<Saving>(unsaved.has(key) ? "failed" : ""), [problem, setProblem] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined), live = useRef(true), going = useRef<Promise<boolean> | null>(null);
  // What was saved here and is not in the list yet: the list is read again a moment later, and the boxes must not jump back meanwhile.
  const own = useRef<Partial<Words>>({});
  if (review) for (const a of ANSWERS) if (own.current[a] === review[a]) delete own.current[a];
  const words: Words = { ...NO_WORDS, ...(review ? { well: review.well, blocked: review.blocked, change: review.change } : {}), ...own.current, ...unsaved.get(key) };
  const flush = useCallback(async (): Promise<boolean> => {
    clearTimeout(timer.current);
    if (going.current) await going.current;
    const patch = unsaved.get(key);
    if (!patch) return true;
    if (live.current) setSaving("saving");
    going.current = mini.call("capital.review.save.v1", { from, ...patch, expectedWorkspace: workspace }).then(() => {
      // Letters typed while it was saved are still to be saved.
      const now = unsaved.get(key) ?? {}, left = Object.fromEntries(Object.entries(now).filter(([a, v]) => patch[a as keyof Words] !== v));
      own.current = { ...own.current, ...patch };
      if (Object.keys(left).length) unsaved.set(key, left); else unsaved.delete(key);
      if (live.current) { setSaving(Object.keys(left).length ? "saving" : "saved"); setProblem(""); } else void read();
      return !Object.keys(left).length;
    }, e => { if (live.current) { setSaving("failed"); setProblem(explain(e)); } return false; });
    const done = await going.current;
    going.current = null;
    return done;
  }, [key, read]);
  const write = (patch: Partial<Words>) => {
    unsaved.set(key, { ...unsaved.get(key), ...patch });
    setSaving("saving"); draw(n => n + 1);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), REST_MS);
  };
  useEffect(() => {
    live.current = true;
    // Words that could not be saved when the page was left are tried again now.
    if (unsaved.has(key)) void flush();
    const off = mini.on("visibility", visible => { if (!visible) void flush(); });
    return () => { live.current = false; off?.(); void flush(); };
  }, [flush]);
  useUnsaved(unsaved.has(key));
  return { words, write, flush, saving, problem };
}
