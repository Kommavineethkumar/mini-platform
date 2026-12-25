// The References side of "Sources in this note": the works the note quotes, the style the person last chose, and which lines of
// a reference list Notes wrote, so an update never takes a line of the person's own. What is kept is the style and a short mark
// of each line, on this device; no words of a note.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { isCiteStyle, type CiteDetails, type CiteStyle } from "@mini/sdk/cite";
import { askReader } from "./askReader";
import type { ListedBook } from "./books";
import type { ListedSource } from "./list";
import { worksOf } from "./references";

export const REFS_KEY = "references";
/** Lines remembered, the newest first. */
const MAX_MARKS = 2000;

/** A line as a short mark (cyrb53): enough to know it again, not to read it. */
export function markOf(line: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < line.length; i++) { const c = line.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

interface Stored { style: CiteStyle; wrote: string[] }
export function readStored(raw: unknown): Stored {
  const r = (raw && typeof raw === "object" ? raw : {}) as { style?: unknown; wrote?: unknown };
  return { style: isCiteStyle(r.style) ? r.style : "apa", wrote: (Array.isArray(r.wrote) ? r.wrote : []).filter((m): m is string => typeof m === "string" && m.length < 20).slice(0, MAX_MARKS) };
}

export interface References {
  works: CiteDetails[];
  style: CiteStyle;
  setStyle(s: CiteStyle): void;
  /** Whether Notes wrote this line, here, some time. */
  wrote(line: string): boolean;
  /** Remember lines as ours. */
  keep(lines: readonly string[]): void;
  /** The works of `sources` with the Reader's answer in: for writing them down, never before it came or its time ran out. */
  settled(sources: readonly ListedSource[], books?: readonly ListedBook[]): Promise<CiteDetails[]>;
}

const pathsOf = (sources: readonly ListedSource[]): string[] => sources.flatMap((s) => (s.open.kind === "document" ? [s.open.path] : []));

const NO_BOOKS: readonly ListedBook[] = [];
/** `on`: the list is being looked at. The Reader is asked then, and again when the person comes back from correcting a PDF there. */
export function useReferences(sources: readonly ListedSource[], on: boolean, books: readonly ListedBook[] = NO_BOOKS): References {
  const [stored, setStored] = useState<Stored>({ style: "apa", wrote: [] });
  const [known, setKnown] = useState<ReadonlyMap<string, CiteDetails>>(new Map());
  const paths = pathsOf(sources).join("\n");

  useEffect(() => {
    let live = true;
    void (async () => { const s = readStored(await mini.kv.get(REFS_KEY)); if (live) setStored(s); })().catch(() => { /* APA, and nothing known as ours */ });
    return () => { live = false; };
  }, []);
  const change = useCallback((fn: (s: Stored) => Stored) => {
    setStored(fn);
    void (async () => { await mini.kv.set(REFS_KEY, fn(readStored(await mini.kv.get(REFS_KEY)))); })().catch(() => { /* it holds while this is open */ });
  }, []);

  const visit = useRef(0);
  const ask = useCallback(async (which: string[]) => {
    const mine = ++visit.current, answer = await askReader(which);
    // Asked again since: that answer is the newer one.
    if (visit.current === mine) setKnown(answer);
    return answer;
  }, []);
  useEffect(() => {
    if (!on || !paths) return;
    const now = () => void ask(paths.split("\n"));
    now();
    window.addEventListener("focus", now);
    return () => { visit.current++; window.removeEventListener("focus", now); };
  }, [on, paths, ask]);

  const works = useMemo(() => worksOf(sources, known, books), [sources, known, books]);
  const marks = useMemo(() => new Set(stored.wrote), [stored.wrote]);
  return {
    works, style: stored.style,
    setStyle: (style) => change((s) => ({ ...s, style })),
    wrote: useCallback((line) => marks.has(markOf(line)), [marks]),
    keep: (lines) => change((s) => ({ ...s, wrote: [...new Set([...lines.map(markOf), ...s.wrote])].slice(0, MAX_MARKS) })),
    settled: async (now, theirs = []) => worksOf(now, await ask(pathsOf(now)), theirs),
  };
}
