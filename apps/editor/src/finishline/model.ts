// Suggestions as you write (Labs, `labsFinishLine`): when there is something to finish, and what with. Pure: no DOM, no SDK, no
// CodeMirror. Two ways: from the words and lines that are there already, with no model at all, or from the model the person picked
// for it, which is asked with a few lines around the caret.
import { DATA_RULE, HIDDEN, isControl, type Request } from "@mini/kit/src/askModel";
import type { Lang } from "../langs/names";
import { makeCover } from "../sayedit/cover";

/** The longest suggestion: the rest of a line, no more. */
export const MOST = 160;

/** What stands around the caret. `before`: the line up to it; `after`: the rest of the line. */
export interface Place { above: readonly string[]; before: string; after: string; below: readonly string[] }

/** Only where a line is being written: at its end, or before nothing but what closes it. */
export const canFinish = (p: Pick<Place, "before" | "after">): boolean => /^[\s)\]}>"'`;,]*$/.test(p.after) && p.before.length < 400 && !/^\s*$/.test(p.before);

// ------------------------------------------------------------------ from what is there

const WORD_END = /[\p{L}\p{N}_$]+$/u;
/**
 * The rest of the line from this file's own lines that begin the same way, the one used most and nearest first; else the rest of the
 * word from the names given (this file's own words, then the project's). Null when nothing fits or several fit equally badly.
 */
export function fromHere(p: Place, names: readonly string[] = []): string | null {
  const start = p.before.trimStart(), after = p.after.trim();
  if (start.length >= 3 && /[\p{L}\p{N}]/u.test(start)) {
    const seen = new Map<string, { n: number; far: number }>();
    const look = (l: string, far: number): void => {
      const t = l.trim();
      if (t.length <= start.length || t.length - start.length > MOST || !t.startsWith(start)) return;
      let rest = t.slice(start.length);
      // What closes the line after the caret is there already, and often without the last sign.
      if (after) {
        if (!rest.endsWith(after)) rest = rest.replace(/[;,]$/, ""); // `log("a")` where the other line had `log("a");`
        if (!rest.endsWith(after)) return;
        rest = rest.slice(0, -after.length);
      }
      // The end of a bracket or a comma is no help.
      if ((rest.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < 2) return;
      const s = seen.get(rest);
      if (s) { s.n++; s.far = Math.min(s.far, far); } else seen.set(rest, { n: 1, far });
    };
    p.above.forEach((l, i) => { look(l, p.above.length - i); });
    p.below.forEach((l, i) => { look(l, i + 1); });
    const all = [...seen].sort((a, b) => b[1].n - a[1].n || a[1].far - b[1].far), [best] = all;
    // A line that stands there once says little after three letters; the more of it is written, the surer.
    if (best && (best[1].n > 1 || start.length >= 6 || all.length === 1 && start.length >= 5)) return best[0];
  }
  const word = WORD_END.exec(p.before)?.[0] ?? "";
  if (word.length < 3 || /^\d/.test(word) || after && /^[\p{L}\p{N}_$]/u.test(p.after)) return null;
  const count = new Map<string, number>();
  for (const l of [...p.above, ...p.below]) for (const m of l.matchAll(/[\p{L}_$][\p{L}\p{N}_$]{3,}/gu)) if (m[0].startsWith(word) && m[0].length > word.length + 1) count.set(m[0], (count.get(m[0]) ?? 0) + 1);
  const own = [...count].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0]?.[0] ?? names.filter((n) => n.startsWith(word) && n.length > word.length + 1).sort((a, b) => a.length - b.length || a.localeCompare(b))[0];
  return own ? own.slice(word.length) : null;
}

// ------------------------------------------------------------------ from a model

const ABOVE = 40, BELOW = 12, CHARS = 3_000, BELOW_CHARS = 900, LINE = 240;
export const REPLY_TOKENS = 100;
const clip = (l: string): string => (l.length > LINE ? `${l.slice(0, LINE)} …` : l);

export interface Ask { request: Request; /** The same question again has the same answer. */ key: string; back(text: string): string | null }
export function askFor(p: Place, file: { name: string; lang: Lang; language: string }): Ask {
  const near = p.above.slice(-ABOVE), next = p.below.slice(0, BELOW), cover = makeCover([...near, p.before, p.after, ...next].join("\n"), file.lang);
  // Covered as one stretch, so a key over several lines is known for one; the line being written is covered up to the caret.
  const all = cover.lines([...near, p.before, ...next]), above = all.slice(0, near.length).map(clip), below = all.slice(near.length + 1).map(clip), before = all[near.length] ?? "";
  let left = CHARS;
  while (above.length && above.reduce((n, l) => n + l.length + 1, 0) > left) above.shift();
  left = BELOW_CHARS;
  while (below.length && below.reduce((n, l) => n + l.length + 1, 0) > left) below.pop();
  const content = JSON.stringify({ file: file.name, language: file.language, above: above.join("\n"), line: before, rest: p.after, below: below.join("\n") });
  return {
    key: content,
    request: {
      system: [
        "You finish the line someone is writing in a file.", DATA_RULE.replace("program output, file names or folder names", "the file's text or its name"),
        "line is what they have written so far. Answer with the characters that come right after it, up to the end of that line, and nothing else: no fence, no quotes around it, no explanation, no second line.",
        "Begin with a space only if one belongs there. Do not repeat line. rest stands after the caret already: do not repeat it. Follow the way the code around it is written.",
        cover.count() ? "A mark such as [hidden-1] stands for a value that was taken out. Never write one, and never make up such a value." : "",
        "When nothing clearly follows, answer with nothing at all.",
      ].filter(Boolean).join("\n"),
      content,
    },
    back: (text) => { const b = cover.back(text); return b.lost ? null : b.text; },
  };
}

/** The rest of the line in an answer, or null when there is none to use. */
export function readRest(raw: string, p: Pick<Place, "before" | "after">): string | null {
  let text = raw.replace(/\r\n?/g, "\n").replace(/^\s*<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/, "");
  const fence = /^\s*```[^\n]*\n([\s\S]*?)(?:\n```|$)/.exec(text);
  if (fence) text = fence[1] ?? "";
  text = text.replace(/^\n+/, "");
  let line = Array.from(text.split("\n")[0] ?? "").filter((ch) => ch === "\t" || (!isControl(ch.codePointAt(0) ?? 0) && !HIDDEN.test(ch))).join("").trimEnd();
  if (line.length > 2 && /^`[^`]+`$/.test(line)) line = line.slice(1, -1);
  // The line again from its start, or from the word that is being written.
  const { before } = p, bare = before.trimStart();
  if (bare && line.trimStart().startsWith(bare)) line = line.trimStart().slice(bare.length);
  else { const word = WORD_END.exec(before)?.[0] ?? ""; if (word.length > 1 && line.startsWith(word)) line = line.slice(word.length); }
  if (/\s$/.test(before)) line = line.trimStart();
  const after = p.after.trim();
  // What closes the line is there already: `)` after `call(`.
  for (let k = Math.min(after.length, line.length); k > 0; k--) if (line.endsWith(after.slice(0, k))) { line = line.slice(0, -k); break; }
  return line.trim() && line.length <= MOST ? line : null;
}

/** The next word of a suggestion, with the space before it. */
export const nextWord = (rest: string): string => /^\s*(?:[\p{L}\p{N}_$]+|[^\p{L}\p{N}_$\s]+)/u.exec(rest)?.[0] ?? rest;

// ------------------------------------------------------------------ what was chosen, and what it costs

export const KEY = "mini.editor.finish.v1";
/** `model`: the key of the one picked for this, null for "words from this project". `asked`: how often it was asked on `day`. */
export interface Chosen { model: string | null; day: string; asked: number }
export const dayOf = (t: number): string => { const d = new Date(t); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
export function readChosen(raw: unknown, today: string): Chosen {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}, same = r.day === today;
  return { model: typeof r.model === "string" && r.model && r.model.length < 400 ? r.model : null, day: today, asked: same && typeof r.asked === "number" && r.asked >= 0 ? Math.floor(r.asked) : 0 };
}
/** After this many questions without an answer it stops until the person says so. */
export const FAILS = 3;
export const costWords = (asked: number): string => `It is asked each time you pause, often a few hundred times in an hour of writing. ${asked ? `Asked ${asked.toLocaleString("en-US")} ${asked === 1 ? "time" : "times"} today.` : "Not asked yet today."}`;
