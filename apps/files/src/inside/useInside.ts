// Names from what is inside (Labs): the suggestions behind the rename sheet's list, with what the person changed or left out.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { PickedItem } from "../pick/names";
import { lookInside, MOST_FILES, type Looked } from "./read";
import { suggest, type Suggestion } from "./style";

export interface Inside {
  /** How far reading is, or nothing once there is an answer. */
  reading?: { done: number; total: number };
  stop: () => void;
  /** Files with a suggestion, then those that keep their name, each in the order given. */
  offered: Suggestion[];
  staying: Suggestion[];
  /** A name of the folder the suggestions are written like. */
  like?: string;
  linked: Looked["linked"];
  /** Files left for another time, because there are too many for one. */
  beyond: number;
  /** The names to give, ending and all, by path: only the ones the person kept. */
  names: ReadonlyMap<string, string>;
  text: (row: Suggestion) => string;
  changed: (path: string) => boolean;
  out: (path: string) => boolean;
  type: (path: string, stem: string | undefined) => void;
  leave: (paths: readonly string[], leaveOut: boolean) => void;
}

const NONE: readonly PickedItem[] = [];

/** `on` turns true when the person asks for it: nothing is read before that. */
export function useInside(on: boolean, all: readonly PickedItem[], inFolder: ReadonlyMap<string, readonly string[]> | undefined): Inside {
  const items = useMemo(() => on ? all.slice(0, MOST_FILES) : NONE, [on, all]);
  const [looked, setLooked] = useState<{ items: readonly PickedItem[]; answer: Looked }>();
  const [done, setDone] = useState(0);
  const stopped = useRef(false);
  const [typed, setTyped] = useState<ReadonlyMap<string, string>>(new Map());
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const answer = looked?.items === items ? looked.answer : undefined;
  useEffect(() => {
    if (!items.length || !inFolder || answer) return;
    let live = true;
    const workspace = mini.context?.workspace;
    stopped.current = false; setDone(0);
    void lookInside(items, inFolder, { go: () => live && !stopped.current && mini.context?.workspace === workspace, progress: (n) => { if (live) setDone(n); } }).then((found) => {
      if (!live) return;
      setLeft((before) => new Set([...before, ...found.linked.keys()]));
      setLooked({ items, answer: found });
    });
    return () => { live = false; };
  }, [items, inFolder]);

  const { all: rows, like } = useMemo(() => answer && inFolder ? suggest(items, answer.found, inFolder) : { all: [], like: undefined }, [items, answer, inFolder]);
  const offered = useMemo(() => rows.filter((row) => row.stem !== undefined), [rows]), staying = useMemo(() => rows.filter((row) => row.stem === undefined), [rows]);
  const names = useMemo(() => new Map(offered.filter((row) => !left.has(row.path)).map((row) => [row.path, (typed.get(row.path) ?? row.stem ?? "").trim() + row.ending])), [offered, left, typed]);
  return {
    ...(on && items.length && !answer ? { reading: { done, total: items.length } } : {}), stop: () => { stopped.current = true; },
    offered, staying, ...(like ? { like } : {}), linked: answer?.linked ?? new Map(), beyond: on ? all.length - items.length : 0, names,
    text: (row) => typed.get(row.path) ?? row.stem ?? "",
    changed: (path) => typed.has(path),
    out: (path) => left.has(path),
    type: (path, stem) => setTyped((before) => { const next = new Map(before); if (stem === undefined) next.delete(path); else next.set(path, stem); return next; }),
    leave: (paths, leaveOut) => setLeft((before) => { const next = new Set(before); for (const path of paths) if (leaveOut) next.add(path); else next.delete(path); return next; }),
  };
}
