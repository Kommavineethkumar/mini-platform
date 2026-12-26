// The word check: where a request leaves the Agent to guess, with the words marked and the reason beside them, as a spelling
// check does. A fixed rule: free, at once, and the same each time. It knows English; for any other text it says nothing.
// It never holds a message back. Pure.
import type { Fill, WorkSpec } from "./types";

export type MarkKind = "how_much" | "how_good" | "which" | "when" | "unsure" | "all";
export interface RequestMark { from: number; to: number; words: string; kind: MarkKind; why: string }
export interface RequestCheck {
  value: "clear" | "some" | "vague";
  marks: RequestMark[];
}

const MAX_TEXT = 6000, MAX_MARKS = 8;
const WHY: Readonly<Record<MarkKind, string>> = {
  how_much: "How many, or which ones?",
  how_good: "By how much, or how will you tell?",
  which: "What does this point to?",
  when: "By which day or time?",
  unsure: "Is this wanted, or may the Agent decide?",
  all: "All of it, or the part that matters most?",
};
const RULES: readonly { kind: MarkKind; re: RegExp }[] = [
  { kind: "how_much", re: /\b(?:some|several|a few|many|a lot of|lots of|various|certain|a bit|a couple of|etc\.?|and so on|and stuff|things like that)\b/gi },
  { kind: "how_good", re: /\b(?:better|faster|quicker|slow|slower|nicer?|cleaner|smoother|good|proper(?:ly)?|efficient(?:ly)?|optimi[sz]ed?|improved?|user[- ]friendly|modern|robust|scalable|as (?:fast|good|small|cheap|simple) as possible|performant)\b/gi },
  { kind: "when", re: /\b(?:soon|asap|as soon as possible|later|quickly|when(?:ever)? you can|at some point|sometime)\b/gi },
  { kind: "unsure", re: /\b(?:maybe|perhaps|possibly|probably|something like|sort of|kind of|if possible|or something|or whatever|ideally)\b/gi },
  { kind: "all", re: /\b(?:everything|everywhere|all of it|the whole (?:thing|app|site|project|system))\b/gi },
];
/** A number, a unit or a comparison in the same sentence says how much. */
const MEASURED = /\d|\bhalf\b|\btwice\b|\bthan\s+(?:the|our|my|last|before)\b/i;
const POINTS = /^(?:(?:please|can you|could you|now|ok(?:ay)?|hey|hi)[\s,]+)*(?:fix|change|do|make|check|update|improve|look at|finish|redo|remove|delete|continue)\s+(it|this|that|these|those|them)\b(?!\s+(?:[a-z]+\s+)?(?:app|page|file|note|list|chat|task|project|function|test|button|screen|table|query|report|bug|error|text|code))/i;
/** Quoted text, code and addresses are somebody else's words, or exact on purpose. */
const LEAVE = /```[\s\S]*?(?:```|$)|`[^`\n]*`|"[^"\n]{1,200}"|“[^”\n]{1,200}”|https?:\/\/\S+|^>.*$/gm;

/** Enough common English words to be sure of the language: the rules are English, and a wrong mark is worse than none. */
const ENGLISH = /\b(?:the|and|for|with|that|this|from|when|what|make|please|is|are|to|of|in|it|my|our|should|can|not|about|have|you|your|how|which|their|they|there|into|would|could|by|at)\b/gi;
export function isEnglish(text: string): boolean {
  const letters = text.match(/\p{L}+/gu) ?? [];
  if (letters.length < 3) return false;
  const latin = letters.filter((w) => /^[a-z']+$/i.test(w)).length;
  return latin / letters.length > 0.9 && (text.match(ENGLISH)?.length ?? 0) / letters.length >= 0.12;
}

export function checkRequest(raw: string, attached = false): RequestCheck | undefined {
  const text = raw.slice(0, MAX_TEXT);
  if (!isEnglish(text)) return undefined;
  const scan = text.replace(LEAVE, (m) => " ".repeat(m.length)), marks: RequestMark[] = [];
  const add = (from: number, words: string, kind: MarkKind) => { if (!marks.some((m) => from < m.to && from + words.length > m.from)) marks.push({ from, to: from + words.length, words, kind, why: WHY[kind] }); };
  const p = POINTS.exec(scan);
  if (p && !attached) add(p.index + p[0].lastIndexOf(p[1]!), p[1]!, "which");
  // Sentence by sentence: a number in it says how much, so "faster, under 200 ms" is clear.
  for (const s of scan.matchAll(/[^.!?\n]+[.!?\n]*/g)) {
    const measured = MEASURED.test(s[0]);
    for (const { kind, re } of RULES) {
      if (measured && (kind === "how_good" || kind === "how_much")) continue;
      for (const m of s[0].matchAll(re)) add(s.index + m.index, m[0], kind);
    }
  }
  marks.sort((a, b) => a.from - b.from);
  // Marks for the length: two in a line are vague, two in a page are not.
  const n = marks.length, sentences = Math.max(1, (scan.match(/[.!?\n]+(?=\s|$)/g) ?? []).length);
  return { value: n === 0 ? "clear" : n >= 3 && n / sentences > 0.6 ? "vague" : "some", marks: marks.slice(0, MAX_MARKS) };
}

/** The parts a good result rests on that are still empty. */
export const missingParts = (spec: Pick<WorkSpec, "fill">, fill: Readonly<Record<string, string>>): Fill[] => spec.fill.filter((f) => f.need && !fill[f.id]?.trim());
