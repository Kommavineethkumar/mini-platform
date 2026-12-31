// Find in files by a pattern (a regular expression), the pure half: what is wrong with one in plain words, the letters that every
// place it finds must have, the places in a text, and what goes in for each when they are replaced. The matching itself runs
// in a thread of its own (./run.ts), because a pattern can take longer than anybody would wait, and only a thread can be stopped.
import { snippet, standsAlone } from "../lineText";
import type { LineHit } from "../search";

export interface Place { from: number; to: number; /** What each group caught, and by name; only when it is to be replaced. */ groups?: string[]; names?: Record<string, string> }
export interface PatternLine { /** 1-based. */ line: number; places: Place[] }
export interface PatternFile { lines: PatternLine[]; /** There are more lines than these. */ more: boolean; /** The file's own name has it too. */ name: boolean }
export interface PatternAsk { source: string; caseSensitive: boolean; wholeWord: boolean; groups: boolean; files: { path: string; text: string | null }[]; perFile: number; most: number }

/** Most places taken from one line, so a line of a megabyte does not fill the list by itself. */
const PER_LINE = 1000;

/** The pattern, as strictly as it can be read: with `u` it knows whole letters of every script; where that refuses what is common ("\-"), without. */
export function compile(source: string, caseSensitive: boolean): RegExp {
  const flags = caseSensitive ? "g" : "gi";
  try { return new RegExp(source, `${flags}u`); } catch { return new RegExp(source, flags); }
}
const WHY: readonly [RegExp, string][] = [
  [/unterminated group|missing \)|unmatched parenthes.*(?!\))|missing closing/i, "a ( has no )"],
  [/unmatched '?\)'?/i, "a ) has no ("],
  [/unterminated character class|missing terminating \]/i, "a [ has no ]"],
  [/nothing to repeat|lone quantifier/i, "a *, + or ? has nothing before it to repeat"],
  [/\\ at end/i, "a \\ at the end has nothing after it"],
  [/out of order/i, "a range runs backwards"],
  [/group name|named/i, "the name of a group is not right"],
];
/** Whether every place would have a line break in it. Not sure of one that has a choice or a look around in it. */
function needsBreak(source: string): boolean {
  return !/\||\(\?/.test(source) && /\\n(?![*?{])/.test(source.replace(/\\(?!n).|\[(?:\\.|[^\]\\])*\]/g, "."));
}
/** What is wrong with the pattern, or null. Reading one takes no time: only looking with it can. */
export function patternProblem(source: string): string | null {
  try { compile(source, true); return needsBreak(source) ? "A pattern looks at one line at a time here, so \\n finds nothing. Leave it out, or use Find in the file itself." : null; } catch (e) {
    const said = e instanceof Error ? e.message : "", why = WHY.find(([is]) => is.test(said.replace(/^.*\/[a-z]*: /, "")))?.[1];
    return `This is not a whole pattern yet${why ? `: ${why}` : ""}.`;
  }
}

/** The places in one line. One that takes no letters (as "^" or "x*" can) is nothing to show or to replace. */
export function placesIn(line: string, re: RegExp, wholeWord: boolean, groups: boolean): Place[] {
  const out: Place[] = [];
  re.lastIndex = 0;
  for (let m = re.exec(line); m && out.length < PER_LINE; m = re.exec(line)) {
    if (!m[0]) { re.lastIndex += (line.codePointAt(re.lastIndex) ?? 0) > 0xffff ? 2 : 1; if (re.lastIndex > line.length) break; continue; }
    const from = m.index, to = from + m[0].length;
    if (wholeWord && !standsAlone(line, from, to)) continue;
    out.push({ from, to, ...(groups ? { groups: [...m].map((g) => g ?? ""), ...(m.groups ? { names: Object.fromEntries(Object.entries(m.groups).map(([k, v]) => [k, v ?? ""])) } : {}) } : {}) });
  }
  return out;
}
export function patternIn(path: string, text: string | null, re: RegExp, ask: Pick<PatternAsk, "wholeWord" | "groups">, most: number): PatternFile {
  const lines: PatternLine[] = [], name = placesIn(path.slice(path.lastIndexOf("/") + 1), re, ask.wholeWord, false).length > 0;
  if (text === null || text.includes("\0")) return { lines, more: false, name };
  const all = text.split(/\r\n?|\n/);
  for (const [i, line] of all.entries()) {
    const places = placesIn(line, re, ask.wholeWord, ask.groups);
    if (!places.length) continue;
    if (lines.length >= most) return { lines, more: true, name };
    lines.push({ line: i + 1, places });
  }
  return { lines, more: false, name };
}
/** The lines found, as the list shows them. */
export function hitsOf(text: string, found: PatternFile, most: number): { hits: LineHit[]; more: boolean } {
  const lines = found.lines.length ? text.split(/\r\n?|\n/) : [];
  return { more: found.more || found.lines.length > most, hits: found.lines.slice(0, most).map(({ line, places }) => ({ line, col: (places[0]?.from ?? 0) + 1, ...snippet(lines[line - 1] ?? "", places.map((p) => [p.from, p.to])) })) };
}

/** The longest run of plain letters that every place found must have, so Files can say which files are worth reading; null when there is none to be sure of. */
export function lettersOf(source: string): string | null {
  let best = "", run = "", deep = 0;
  const end = () => { if (run.length > best.length) best = run; run = ""; };
  for (let i = 0; i < source.length; i++) {
    const c = source[i] as string;
    if (c === "\\") {
      const n = source[++i] ?? "";
      if (/[\p{L}\p{N}]/u.test(n)) { end(); if (/[ukxpPc]/.test(n)) return null; } else if (!deep) run += n;
    } else if (c === "[") {
      end();
      for (i++; i < source.length && source[i] !== "]"; i++) if (source[i] === "\\") i++;
    } else if (c === "(") { end(); deep++; } else if (c === ")") { deep--; end(); }
    else if (deep) continue;
    else if (c === "|") return null;
    else if (c === "*" || c === "?" || c === "{") { run = run.slice(0, -1); end(); if (c === "{") while (i < source.length && source[i] !== "}") i++; }
    else if (c === "+" || c === "." || c === "^" || c === "$") end();
    else run += c;
  }
  end();
  return best.trim().length >= 3 ? best.trim() : null;
}

/** What goes in for one place: $1 or $<name> is what that group caught, $& all of it, $$ a dollar sign. */
export function goesIn(replacement: string, place: Pick<Place, "groups" | "names">): string {
  const { groups = [], names } = place;
  return replacement.replace(/\$(?:(\$)|(&)|(\d\d?)|<([^>]*)>)/g, (all, dollar, whole, digits: string | undefined, name: string | undefined) => {
    if (dollar) return "$";
    if (whole) return groups[0] ?? "";
    if (name !== undefined) return names ? names[name] ?? "" : all;
    const two = Number(digits), one = Number(digits?.[0]);
    if (two >= 1 && two < groups.length) return groups[two] ?? "";
    return one >= 1 && one < groups.length ? (groups[one] ?? "") + (digits ?? "").slice(1) : all;
  });
}
