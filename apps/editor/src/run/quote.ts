// Run and fix (Labs, `labsRun`): one command line out of a list of words, safe for the shell it is typed into (pure).
// Test names and paths come from files, so they are untrusted: each word reaches the program exactly as it is, or the whole
// command is refused (null). Nothing here ever drops a character without a word: a name is turned into a pattern first
// (`patternOf`), which holds no character that a shell, or a second shell behind npx or yarn, would read as its own.

/**
 * Characters a person cannot see or that change the order others are read in, as first and last of each stretch: a command that
 * holds one could read as another. Controls, the soft hyphen, fillers, zero-width and direction marks, line separators,
 * variation selectors, halves of a surrogate pair, and everything from the tags block up.
 */
const HIDDEN: readonly (readonly [number, number])[] = [
  [0x00, 0x1f], [0x7f, 0x9f], [0xad, 0xad], [0x61c, 0x61c], [0x115f, 0x1160], [0x17b4, 0x17b5], [0x180b, 0x180f], [0x200b, 0x200f], [0x2028, 0x202f], [0x205f, 0x206f],
  [0x3164, 0x3164], [0xd800, 0xdfff], [0xfe00, 0xfe0f], [0xfeff, 0xfeff], [0xffa0, 0xffa0], [0xfff0, 0xffff], [0xe0000, 0x10ffff],
];
/** Whether `s` holds one of them. */
export const hasHidden = (s: string): boolean => [...s].some((ch) => { const c = ch.codePointAt(0) ?? 0; return HIDDEN.some(([first, last]) => c >= first && c <= last); });

/** The longest command a mark stands for: past this it could not be shown whole before the press. */
export const COMMAND_MAX = 1_000;

const PLAIN = /^[A-Za-z0-9_./@-][A-Za-z0-9_./:@,+=-]*$/;
/**
 * One word for sh, bash, zsh and fish. What needs no quotes has none, so the line reads as a person would write it. Inside the
 * single quotes there is never a backslash (fish reads it there, the others do not) nor a `!` (history in csh and old shells):
 * those and the quote itself stand outside, behind a backslash, which all of them read the same way.
 */
export function quotePosix(word: string): string {
  if (PLAIN.test(word)) return word;
  if (!word) return "''";
  return word.replace(/[\\'!]|[^\\'!]+/g, (part) => (/^[\\'!]$/.test(part) ? `\\${part}` : `'${part}'`));
}

const WINDOWS_SAFE = /^[\p{L}\p{N} _.,:/\\@=+~*()[\]-]*$/u;
/**
 * One word for cmd, PowerShell and Git Bash alike: which one Terminal runs is not known here, and they share no way to quote
 * `%`, `$`, `"`, `^`, `&` and the like, so a word with one of those is refused.
 */
export function quoteWindows(word: string): string | null {
  if (!WINDOWS_SAFE.test(word) || word.endsWith("\\")) return null;
  return /^[A-Za-z0-9_.-][A-Za-z0-9_./\\:=-]*$/.test(word) ? word : `"${word}"`;
}

/** The words as one line to type, or null when one of them can't be typed safely. */
export function commandLine(words: readonly string[], windows = false): string | null {
  if (!words.length || words.some(hasHidden)) return null;
  const out: string[] = [];
  for (const w of words) {
    const q = windows ? quoteWindows(w) : quotePosix(w);
    if (q === null) return null;
    out.push(q);
  }
  const line = out.join(" ");
  return line.length > COMMAND_MAX ? null : line;
}

/** Stands for a part of a name that is only known when the test runs (`${x}` in a template, `%s` in a table of cases). */
export const ANY = "\0";
const KEPT = /^[\p{L}\p{N} _,:/@=-]$/u;
/**
 * A name as a regular expression for a test runner: letters, digits and a few harmless signs as they are, any other character
 * as `.`, an unknown part as `.*`. It has no backslash, quote, backtick or `$` of the name's own.
 */
export function patternOf(name: string, windows = false): string {
  let out = "";
  // `.` never stands for a line break; `[^]` does, and Windows can't be given a `^`.
  for (const ch of name) out += ch === ANY || ch.length > 1 ? ".*" : (ch === "\n" || ch === "\r") && !windows ? "[^]" : KEPT.test(ch) && !hasHidden(ch) ? ch : ".";
  return out.replace(/(?:\.\*){2,}/g, ".*");
}
