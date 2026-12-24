// A team's own words, and what they mean (docs/design/project-starters.md, "The words you use"): what an entry may hold, how words are
// found, and how a list that somebody has elsewhere is read. Pure. The shell reads and writes them in
// state/teamWordsStore.ts, an agent's tools in apps/platform/src/teamKnows.ts.
//
// Each word is an entry of its own in the workspace's core room `words`, so two people can add words at once. One without a meaning is
// a question: somebody met it and nobody has explained it yet. Any teammate's Mini can write the room, so each part is checked and cut.
import type { CoreEntry } from "./coreRoom";
import { shortHash } from "./itemDiscussion";
import { cleanLines } from "./teamStatus";

export const WORD_MAX = 60;
export const MEANS_MAX = 400;
/** More than anybody reads; it keeps the command bar quick. */
export const WORDS_MAX = 500;
/** What the Portal takes in one go. */
export const AT_ONCE = 50;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const line = (v: unknown, max: number): string => (typeof v === "string" ? [...v.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim()].slice(0, max).join("").trim() : "");
const ID = /^[A-Za-z0-9_.-]{1,128}$/;
type Person = { id: string; name: string };

export interface TeamWord {
  id: string; word: string;
  /** Missing: somebody asked, and it waits for an answer. */
  means?: string;
  /** Who asked what it means, when somebody did. */
  asked?: Person;
  /** Who wrote it last, as the Portal knows it. */
  by: Person; /** The agent that wrote it for them. */ via?: string; at: number; seq: number; value: unknown;
}
export const PREFIX = "word:";
export function parseWord(e: CoreEntry): TeamWord | null {
  const v = e.value;
  if (!e.id.startsWith(PREFIX) || !isObj(v) || v.v !== 1) return null;
  const word = line(v.word, WORD_MAX), means = cleanLines(v.means, MEANS_MAX), a = isObj(v.asked) ? v.asked : null;
  const asked = a && typeof a.id === "string" && ID.test(a.id) ? { id: a.id, name: line(a.name, 60) || "A teammate" } : undefined;
  // One that says nothing and that nobody asked about is no use to anybody.
  if (!word || (!means && !asked)) return null;
  const via = line(v.via, 60);
  return { id: e.id, word, ...(via ? { via } : {}), ...(means ? { means } : {}), ...(asked ? { asked } : {}), by: { id: e.by, name: line(v.byName, 60) || "A teammate" }, at: e.at, seq: e.seq, value: v };
}
export function wordValue(w: { word: string; means?: string; asked?: Person; via?: string }, byName: string): Record<string, unknown> {
  const means = cleanLines(w.means, MEANS_MAX);
  return { v: 1, word: line(w.word, WORD_MAX), ...(means ? { means } : {}), ...(w.asked ? { asked: w.asked } : {}), byName, ...(w.via ? { via: w.via } : {}) };
}

const fold = (s: string): string => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const parts = (s: string): string[] => fold(s).split(/[^\p{L}\p{M}\p{N}+#]+/u).filter(Boolean);
/** "npi" is "NPI". */
export const sameWord = (a: string, b: string): boolean => fold(a) === fold(b);
/** The word somebody is about to add, when it is here already. */
export const already = (all: readonly TeamWord[], word: string, but?: string): TeamWord | undefined => all.find((w) => w.id !== but && sameWord(w.word, word));

/** Where a new word goes. It follows from the word, so when two people add the same one at once, the Portal takes the first and refuses the
 *  other. Another word may stand there, when it was changed since: then `other`, which nobody has. */
export function wordId(all: readonly TeamWord[], word: string, other: () => string): string {
  const id = PREFIX + shortHash(fold(word));
  return all.some((w) => w.id === id) ? PREFIX + other() : id;
}

const byName = (a: { word: string }, b: { word: string }): number => a.word.localeCompare(b.word, undefined, { sensitivity: "base", numeric: true });
/** Those with a meaning, as in a dictionary. */
export const explained = (all: readonly TeamWord[]): TeamWord[] => all.filter((w) => w.means).sort(byName);
/** Those somebody asked about, who has waited longest first. */
export const waiting = (all: readonly TeamWord[]): TeamWord[] => all.filter((w) => !w.means).sort((a, b) => a.at - b.at || byName(a, b));
/** What is looked for: the word itself, then words that begin so, then meanings in which everything asked for begins a word. */
export function findWords(all: readonly TeamWord[], q: string): TeamWord[] {
  const f = fold(q), asked = parts(q);
  if (!f) return [...all];
  const rank = (w: TeamWord): number => {
    const word = fold(w.word);
    if (word === f) return 0;
    if (word.startsWith(f)) return 1;
    const has = parts(`${w.word} ${w.means ?? ""}`);
    return asked.length && asked.every((a) => has.some((h) => h.startsWith(a))) ? 2 : 3;
  };
  return all.map((w) => ({ w, r: rank(w) })).filter((x) => x.r < 3).sort((a, b) => a.r - b.r).map((x) => x.w);
}

// ------------------------------------------------------------------ a list from somewhere else

export interface Pasted { words: { word: string; means: string }[]; /** Lines that hold no word and meaning. */ odd: string[] }
/** Between a word and its meaning: a tab, the bar of a table, a colon, an equals sign, or a dash with room around it. */
const BETWEEN = /\t+|\s*\|\s*|\s*[:=]\s+|\s+[-\u2013\u2014]\s+/u;
/** One word to a line, "NPI: New product introduction". Bullets, numbers, bold marks and the bars of a table are left out. */
export function readPasted(text: string): Pasted {
  const words: Pasted["words"] = [], odd: string[] = [];
  for (const raw of text.split(/\r\n?|\n/)) {
    const l = raw.trim().replace(/^\|\s*/, "").replace(/\s*\|$/, "").replace(/^(?:[-*\u2022]|\d{1,3}[.)])\s+/, "").replace(/\*\*|__|`/g, "").trim();
    if (!l || /^[-:|\s=]+$/.test(l) || /^#+\s/.test(l)) continue;
    const m = BETWEEN.exec(l), word = m ? line(l.slice(0, m.index), WORD_MAX + 1) : "", means = m ? cleanLines(l.slice(m.index + m[0].length).replace(/\s*\|\s*/g, ", "), MEANS_MAX) : "";
    if (!word || !means || [...word].length > WORD_MAX) { odd.push(line(l, 80)); continue; }
    const twice = words.findIndex((w) => sameWord(w.word, word));
    if (twice >= 0) words[twice] = { word, means }; else words.push({ word, means });
  }
  return { words, odd };
}
/** What of it is new here, what answers a question, and what the team has already: those stay as they are. */
export function sortPasted(p: Pasted, all: readonly TeamWord[]): { add: Pasted["words"]; answer: { to: TeamWord; means: string }[]; have: string[] } {
  const add: Pasted["words"] = [], answer: { to: TeamWord; means: string }[] = [], have: string[] = [];
  for (const w of p.words) { const is = already(all, w.word); if (!is) add.push(w); else if (is.means) have.push(is.word); else answer.push({ to: is, means: w.means }); }
  return { add, answer, have };
}

// ------------------------------------------------------------------ words

/** "Cal asks what “NPI” means". */
export const askedWords = (w: TeamWord): string => `${w.asked?.name ?? w.by.name} asks what “${w.word}” means`;
export const countWords = (n: number): string => (n === 1 ? "1 word" : `${n} words`);
