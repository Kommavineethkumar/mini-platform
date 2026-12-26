// Looking through every recording: its name, what is said in it and the notes on its highlights. Pure.
import type { Mark } from "./model";
import { type Said, textOf } from "./timing";

/** Lower case, without accents or marks, so "resume" finds "Résumé,". */
const plain = (s: string): string => s.normalize("NFKD").toLowerCase().replace(/\p{M}+/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export interface Hit { /** Words from and to, the last not in it. */ from: number; to: number; at: number }
/** Every place these words are said one after another. The last one may be only begun, as it is while somebody types. */
export function hitsIn(words: readonly Said[], query: string, most = 500): Hit[] {
  const q = plain(query).split(" ").filter(Boolean), out: Hit[] = [];
  if (!q.length) return out;
  // One word may hold two ("follow-up"), so what is compared is the pieces, each with the word it is from.
  const pieces = words.flatMap((w, i) => plain(w.text).split(" ").filter(Boolean).map((t) => ({ t, i })));
  for (let k = 0; k + q.length <= pieces.length && out.length < most; k++) {
    // The first may be the end of a longer one only in writing without spaces, where a "word" is a guess.
    if (!q.every((x, j) => { const t = pieces[k + j]?.t ?? ""; return j === q.length - 1 ? (t.startsWith(x) || (x.length > 2 && q.length === 1 && t.includes(x))) : t === x; })) continue;
    const from = pieces[k]?.i ?? 0, to = (pieces[k + q.length - 1]?.i ?? from) + 1;
    out.push({ from, to, at: words[from]?.start ?? 0 });
    k += q.length - 1;
  }
  return out;
}
export const has = (text: string, query: string): boolean => { const q = plain(query); return q !== "" && ` ${plain(text)}`.includes(` ${q}`); };

/** The words around a hit, in three pieces, the middle one to be marked. */
export function around(words: readonly Said[], h: Pick<Hit, "from" | "to">, room = 9): [string, string, string] {
  const a = Math.max(0, h.from - Math.ceil(room / 2)), b = Math.min(words.length, h.to + room);
  return [`${a > 0 ? "… " : ""}${textOf(words, a, h.from)}`, textOf(words, h.from, h.to), `${textOf(words, h.to, b)}${b < words.length ? " …" : ""}`];
}

export interface Found { id: string; /** The name has it. */ name: boolean; hits: Hit[]; marks: Mark[] }
export function findIn(list: readonly { id: string; name: string; words: readonly Said[]; marks: readonly Mark[] }[], query: string): Found[] {
  if (!plain(query)) return [];
  return list.map((r) => ({ id: r.id, name: has(r.name, query), hits: hitsIn(r.words, query), marks: r.marks.filter((m) => has(m.note, query)) })).filter((f) => f.name || f.hits.length > 0 || f.marks.length > 0);
}
