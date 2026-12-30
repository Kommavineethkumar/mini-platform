// "Move and split parts of a note" (labs): folding a heading in Preview. The folds of each note are kept on this device
// (`mini.kv`, folds.ts). A search in the note shows everything while it is on and leaves open what it found; going to a line
// (the outline, a to-do, a kept place) opens what hides it. With the switch off, or in Write and Split, nothing is hidden.
import { mini } from "@mini/sdk";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { REACH, scrollToTopLine, topLine, type TopLine } from "../placeView";
import type { Mode, Ref } from "../ui/types";
import { FOLDS_KEY, foldBook, foldsOf, hiding, holding, holdsWords, withFolds, type FoldView } from "./folds";

const NONE: ReadonlySet<string> = new Set();

export interface Folds { view?: FoldView; /** Headings folded now, in Preview. */ count: number; openAll: () => void }

export function useFolds({ on, noteId, workspace, text, mode, looking, previewRef }: {
  on: boolean; noteId: string | null; workspace: string | undefined;
  text: string; mode: Mode;
  /** A search that is on in this note: which one it is, and its words as they are when they are asked for. */
  looking: { key: string; words: () => readonly string[] } | null;
  previewRef: Ref<HTMLDivElement | null>;
}): Folds {
  const place = on && noteId ? `${workspace}\u0001${noteId}` : null;
  const owner = useRef({ place });
  if (owner.current.place !== place) owner.current = { place };
  const visit = owner.current;
  const [kept, setKept] = useState<{ visit: typeof visit; closed: ReadonlySet<string> } | null>(null);
  const closed = kept && kept.visit === visit ? kept.closed : NONE;
  const shown = on && mode === "preview";
  const folds = useMemo(() => (shown ? foldsOf(text) : []), [shown, text]);
  // A search shows everything, until the person folds a part again while it is on.
  const asked = looking?.key ?? null, [over, setOver] = useState<string | null>(null);
  const open = asked !== null && asked !== over;
  const hidden = open || !shown ? NONE : closed;

  /** Kept in the order they are made, each on top of what storage holds then: another pane may have written it. */
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const pending = useRef(new Map<string, Promise<unknown>>());

  useEffect(() => {
    if (!place || !noteId) return;
    let live = true;
    const current = () => live && owner.current === visit;
    // If we just changed these folds, read after that write, but do not wait for another note's writes.
    void (pending.current.get(place) ?? Promise.resolve()).then(async () => {
      if (!current()) return;
      const keys = foldBook(await mini.kv?.get(FOLDS_KEY, workspace))[noteId]?.keys ?? [];
      if (current()) setKept((k) => (!current() || k?.visit === visit ? k : { visit, closed: new Set(keys) }));
    }).catch(() => { /* there are no confirmed folds for this visit yet */ });
    return () => { live = false; };
  }, [visit]);

  const keep = (next: ReadonlySet<string>) => {
    if (!place || !noteId || owner.current !== visit) return;
    setKept({ visit, closed: next });
    // A heading that is gone takes its fold with it.
    const there = new Set(folds.map((f) => f.key)), keys = [...next].filter((k) => there.has(k));
    const write = chain.current.then(async () => mini.kv?.set(FOLDS_KEY, withFolds(foldBook(await mini.kv.get(FOLDS_KEY, workspace)), noteId, keys, Date.now()), workspace)).catch(() => { /* folded here for now */ });
    chain.current = write;
    pending.current.set(place, write);
    void write.then(() => { if (pending.current.get(place) === write) pending.current.delete(place); });
  };
  const without = (gone: readonly { key: string }[]) => { const next = new Set(closed); for (const f of gone) next.delete(f.key); return next; };
  const live = useRef({ folds, closed, hidden, open, asked, keep, without, found: () => closed });
  live.current = { ...live.current, folds, closed, hidden, open, asked, keep, without };

  // A search that ends: the parts it looked in stay open, the rest fold back.
  const looked = useRef(looking);
  const found = (words: readonly string[]) => without(holding(text, folds, closed, words));
  useEffect(() => {
    const was = looked.current;
    looked.current = looking;
    if (looking) return;
    setOver(null);
    if (!was || !shown || over !== null) return;
    const next = found(was.words());
    if (next.size !== closed.size) keep(next);
  }, [asked]);
  live.current.found = () => found(looking?.words() ?? []);

  // Everything opening or folding at once keeps the line that is at the top. It is read while the old page is still drawn.
  const drawn = useRef<{ place: string | null; hidden: ReadonlySet<string> }>({ place, hidden });
  const top = useRef<TopLine>(0), still = useRef(false), reach = useRef<number | null>(null);
  if (drawn.current.hidden !== hidden || drawn.current.place !== place) {
    top.current = drawn.current.place === place && !still.current ? topLine(null, previewRef.current) : 0;
    still.current = false;
    drawn.current = { place, hidden };
  }
  useLayoutEffect(() => {
    const to = reach.current ?? top.current;
    reach.current = null; top.current = 0;
    if (to) scrollToTopLine(to, null, previewRef.current);
  }, [hidden]);

  useEffect(() => {
    const el = previewRef.current;
    if (!shown || !el) return;
    const onReach = (e: Event) => {
      const line = (e as CustomEvent<number>).detail, { folds: all, hidden: now, keep: put, without: open } = live.current;
      const over = hiding(all, now, line);
      if (!over.length) return;
      reach.current = line;
      put(open(over));
    };
    el.addEventListener(REACH, onReach);
    return () => el.removeEventListener(REACH, onReach);
  }, [shown, previewRef]);

  const view = useMemo((): FoldView | undefined => {
    if (!folds.length) return undefined;
    const by = new Map(folds.map((f) => [f.line, f]));
    return {
      at: (line) => { const f = by.get(line); return f && { title: f.title, end: f.end, folded: hidden.has(f.key), holds: hidden.has(f.key) ? holdsWords(text, f) : "" }; },
      toggle: (line) => {
        const f = by.get(line), { closed: now, keep: put, open: searching, found: left, asked: words } = live.current;
        if (!f || owner.current !== visit) return;
        const next = new Set(searching ? left() : now);
        if (searching) { next.delete(f.key); setOver(words); }
        if (!next.delete(f.key)) next.add(f.key);
        still.current = true;
        put(next);
      },
    };
  }, [folds, hidden, text, visit]);
  return { view, count: folds.filter((f) => hidden.has(f.key)).length, openAll: () => keep(NONE) };
}
