// What is looked for in a log: words as they are written, or a pattern between slashes. Capitals make no difference in either.
import type { Source } from "./file";

export interface Query { words: string; /** For the words: they are looked for in a whole piece at once. */ plain: boolean; /** Finds the next one from `lastIndex`. */ find: RegExp }
export type Asked = { query: Query } | { problem: string } | null;

const literal = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A repeated group with a repeat inside it can take longer than a person waits, on one unlucky line: `(a+)+`. */
const SLOW = /\((?:[^()\\]|\\.)*(?:[+*]|\{\d+,\d*\})(?:[^()\\]|\\.)*\)(?:[+*]|\{\d+,)|(?:\.\*.*){4,}/;
const LONGEST = 20_000;

export function readQuery(typed: string): Asked {
  const text = typed.trim();
  if (!text) return null;
  const pattern = /^\/(.+)\/i?$/.exec(text)?.[1];
  if (pattern === undefined) return { query: { words: text, plain: true, find: new RegExp(literal(text), "gi") } };
  if (SLOW.test(pattern)) return { problem: "This pattern could take very long to look for. Try a simpler one." };
  try {
    const find = new RegExp(pattern, "gi");
    if (find.test("")) return { problem: "This pattern matches every line." };
    return { query: { words: text, plain: false, find } };
  } catch { return { problem: "This pattern is not finished. Check its brackets." }; }
}

/** Where a query is in a text, for marking. */
export function placesIn(query: Query | null, text: string, limit = 50): [number, number][] {
  const out: [number, number][] = [];
  if (!query) return out;
  query.find.lastIndex = 0;
  for (let m = query.find.exec(text); m && out.length < limit; m = query.find.exec(text)) { if (!m[0]) { query.find.lastIndex++; continue; } out.push([m.index, m.index + m[0].length]); }
  return out;
}

/** The entries from `a` up to `b` that hold it, in order. `at` tells where an entry starts in `bytes`. */
export async function matches(query: Query, bytes: Uint8Array, a: number, b: number, at: (id: number) => number, clock: Pick<Source, "now" | "pause">, live: () => boolean): Promise<number[]> {
  const out: number[] = [], text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes), re = query.find;
  // One byte for each character: a place in the text is a place in the file.
  if (text.length === bytes.length && query.plain) {
    let id = a;
    re.lastIndex = 0;
    for (let m = re.exec(text); m && id < b; m = re.exec(text)) {
      let hi = b - 1;
      while (id < hi) { const mid = Math.ceil((id + hi) / 2); if (at(mid) <= m.index) id = mid; else hi = mid - 1; }
      out.push(id++);
      if (id < b) re.lastIndex = at(id);
    }
    return out;
  }
  const plain = text.length === bytes.length, decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  let since = clock.now();
  for (let id = a; id < b; id++) {
    const from = at(id), to = Math.min(id + 1 < b ? at(id + 1) : bytes.length, from + LONGEST);
    re.lastIndex = 0;
    if (re.test(plain ? text.slice(from, to) : decoder.decode(bytes.subarray(from, to)))) out.push(id);
    if ((id & 127) === 0 && clock.now() - since > 8) { await clock.pause(); if (!live()) return out; since = clock.now(); }
  }
  re.lastIndex = 0;
  return out;
}
