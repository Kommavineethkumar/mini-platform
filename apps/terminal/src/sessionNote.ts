// Labs: Save a session as a note. What a session's commands and output become as text for Notes, and what is taken out of it.
// Pure: no DOM, no SDK, no xterm (sessionNoteLab.tsx reads the terminal, SessionNoteDialog.tsx shows the text this makes).
//
// The text is made once here and is both what the person reads and what leaves: nothing is changed after it was shown. Values that
// look like secrets are gone from it (`<covered>` stands in their place), and the terminal's own text is never handed to the dialog's view.
import { looksSecret } from "@mini/types/callLine";
import { shortCommand, type CmdEntry } from "./cmdLog";
import { outputText } from "./cmdStatus";
import { COVERED, coveredLines, lastThatFits, linesLeftOut, plainText, runLine, type Run } from "./commandShare";
import { isSecretLine } from "./history";
import { coverLines, mergeRanges, secretRanges, startsInKey, type Range } from "./secretCover";

/** Notes' sheet keeps at most 100,000 characters of a text (apps/notes/src/capture/capture.ts MAX_PAGE_TEXT). */
export const NOTE_MAX_CHARS = 90_000;
/** Of one command's output, its last lines. */
export const OUTPUT_LINES_KEPT = 200;
const OUTPUT_BYTES_KEPT = 24 * 1024;
/** With no commands to choose from: this many of the terminal's last lines. */
export const SCREEN_LINES_KEPT = 400;
/** Lines above the cut that are read for secrets too, so one that starts there (a private key) is still known inside the part that is kept. */
const LINES_ABOVE = 200;
export const TITLE_MAX = 200;

// ---- text

const ESC = String.fromCharCode(27), CSI = String.fromCharCode(155), BEL = String.fromCharCode(7);
/** Colours, cursor moves, titles and links as programs write them. Whole ones go; a lone control character goes in `plainText`. */
const ESCAPES = new RegExp(`(?:${ESC}\\[|${CSI})[0-?]*[ -/]*[@-~]|${ESC}[\\]PX^_][^${BEL}${ESC}\n]*(?:${BEL}|${ESC}\\\\)?|${ESC}[ -/]*[0-~]`, "g");
export const bareText = (s: string): string => plainText(s.replace(ESCAPES, ""));

const fenceOf = (text: string): string => "`".repeat([...text.matchAll(/`+/g)].reduce((n, m) => Math.max(n, m[0].length + 1), 3));
/** Text as a Markdown code block that nothing inside it can end: its fence is longer than any run of backticks there. */
export function fenced(text: string, language = ""): string {
  const ticks = fenceOf(text);
  return `${ticks}${language}\n${text}\n${ticks}`;
}

// ---- secrets

/** Card numbers in one piece or in groups. A long number that starts with 0, 1, 7, 8 or 9 is an id or a time, not a card. */
const CARD = /(?<![\w.-])[2-6](?:\d{12,18}|\d{3}([ -])\d{4}\1\d{4}\1\d{1,7}|\d{3}([ -])\d{6}\2\d{5})(?![\w-]|\.\d)/g;
const TOKEN = /[\w+/-]{16,}={0,2}/g;
/** What a lock file prints for everyone to check a download with. */
const CHECKSUM = /^sha(?:256|384|512)-/;

/** Long because it is made of words (`testShouldReturn404WhenMissing`, a path), where a random string changes letter case every one or two. */
function wordy(s: string): boolean {
  const parts = s.match(/[A-Z]?[a-z]+|[A-Z]+|\d+/g) ?? [];
  return parts.length > 0 && parts.reduce((n, p) => n + p.length, 0) / parts.length >= 3.5;
}

/** A path is wordy as a whole; one of its parts may still be a random string. */
function randomParts(m: RegExpMatchArray): Range[] {
  const s = m[0], at = m.index ?? 0;
  if (!looksSecret(s) || !/[A-Za-z]/.test(s) || CHECKSUM.test(s)) return [];
  if (!wordy(s)) return [[at, at + s.length]];
  return [...s.matchAll(/[^/]{32,}/g)].filter((p) => looksSecret(p[0]) && !wordy(p[0])).map((p): Range => [at + p.index, at + p.index + p[0].length]);
}

/** Letters and digits: not a plain word. */
const MIXED = /^(?=[^A-Za-z]*[A-Za-z])(?=\D*\d)/;
/** More that a note must not keep, where a block on the screen can be pressed away. The last group is the value. Every repeat that can be tried again is bounded. */
const MORE: readonly { re: RegExp; only?: RegExp; ok?: (value: string, all: RegExpMatchArray) => boolean }[] = [
  { re: /(?<![A-Za-z0-9_])(hv[sbr]\.[\w-]{20,}|dckr_pat_[\w-]{20,}|glsa_\w{20,}|tskey-[\w-]{16,}|dapi[a-f0-9]{32})/g },
  // A password with an @ or a / in it, and a token that stands where the user's name would.
  { re: /:\/\/[^\s/:@"'<>]{0,200}:(?!\d{1,5}(?:[/?#]|$))([^\s"'`<>/]{1,500}|[^\s"'`<>@]{1,500})@/g },
  { re: /:\/\/([\w.~%+-]{16,300})@/g, ok: (v) => MIXED.test(v) || v.length >= 32 },
  { re: /[?&](?:sig|signature|x-amz-signature|x-goog-signature|code)=([^\s&"'<>]{8,})/gi },
  // Password=two words;
  { re: /(?<=[;"'=]\s{0,3})(?:password|pwd)\s{0,3}=\s{0,3}([^;"'\s][^;"']*)/gi, only: /;/ },
  // A whole header line, also with quotes in its value.
  { re: /^[\s<>*|]{0,8}(?:(?:proxy-)?authorization|(?:set-)?cookie)\s{0,3}:\s{0,3}(?:(?:bearer|basic|token|digest|negotiate|bot|apikey)\s{1,3})?(\S.*)$/gi },
  // .npmrc and ~/.docker/config.json
  { re: /(?<![A-Za-z0-9.-])_?auth["']?\s{0,3}[:=]\s{0,3}["']?([\w+/-]{8,}={0,2})/gi, ok: (v) => /\d|=|[a-z][A-Z]/.test(v) },
  // .netrc
  { re: /(?<!\S)password\s{1,8}(\S+)/g, only: /(?<!\S)(?:machine|login)\s/ },
  { re: /^\s{0,40}password\s{1,8}(\S+)$/g, ok: (v) => /[^a-z.,:]/.test(v) },
  { re: /(?<!\S)setx?\s{1,3}(?:-\S{1,20}\s{1,3})?(\w{1,100})\s{1,3}["']?([^\s"'=]+)/g, ok: (_, m) => isSecretLine(`${m[1]}=`) },
  { re: /\b(?:key|token|secret|password)\s{1,3}(?:is\s{1,3})?([\w+/-]{16,}={0,2})/gi, ok: (v) => MIXED.test(v) },
  { re: /(?<!\S)-u["']?[^\s:"']{1,200}:([^\s"']+)/g, only: /\bcurl\b/ },
  { re: /(?<!\S)-p[\s=]{0,3}["']?([^\s"']+)/g, only: /\blogin\b/ },
  { re: /(?<!\S)-a[\s=]{0,3}["']?([^\s"']+)/g, only: /\bredis-cli\b/ },
];
/** Already a mark, or the name of a variable and not what is in it. */
const NOT_ONE = /^(?:<[^>]*>|\$\w+|\$\{[^}]*\})$/;

/** A shell joins what touches: 'it'\''s', ab"c d" and my\ pass are one word, so what follows a value's quote or backslash is part of it. */
function wholeWord(line: string, [from, end]: Range): Range {
  const at = line[end] ?? "", quoted = /["'`]/.test(at);
  const escaped = /\s/.test(at) && line[end - 1] === "\\" && line[end - 2] !== "\\";
  if (!escaped && !(quoted && /[\w\\"'`$!@#%^&*+/=.~-]/.test(line[end + 1] ?? ""))) return [from, end];
  // A quote there closes the value when the same one opened it, and opens another part when none did.
  let quote = quoted && line[from - 1] !== at ? at : "", to = end + 1;
  for (; to < line.length; to++) {
    const c = line[to] ?? "";
    if (c === "\\" && quote !== "'") to++;
    else if (quote) { if (c === quote) quote = ""; }
    else if (/["'`]/.test(c)) quote = c;
    else if (/\s/.test(c)) break;
  }
  return [from, Math.min(to, line.length)];
}

/** What Cover secrets on screen covers, what a copied call line leaves out (`looksSecret`: card numbers and long random strings), and MORE. */
export function noteSecrets(line: string): Range[] {
  const found: Range[] = [...secretRanges(line)];
  for (const m of line.matchAll(CARD)) if (looksSecret(m[0])) found.push([m.index, m.index + m[0].length]);
  for (const m of line.matchAll(TOKEN)) found.push(...randomParts(m));
  for (const { re, only, ok } of MORE) {
    if (only && !only.test(line)) continue;
    for (const m of line.matchAll(re)) {
      const v = m[m.length - 1] ?? "", from = m.index + m[0].lastIndexOf(v), value = v.trimEnd();
      if (value && !NOT_ONE.test(value) && (!ok || ok(value, m))) found.push([from, from + value.length]);
    }
  }
  // In order, and none that lies inside a word already followed to its end, so no part of the line is walked twice.
  const out: Range[] = [];
  for (const r of mergeRanges(found)) if (r[1] > (out[out.length - 1]?.[1] ?? -1)) out.push(wholeWord(line, r));
  return mergeRanges(out);
}

/** Rows that one value may go on over. */
const ROWS_JOINED = 50;

/**
 * The secrets of lines that follow each other. Lines that are one to whoever wrote them are read as one too: those with a backslash
 * at the end, and (`cols` is the terminal's width) rows that a program broke itself because they were full.
 */
export function secretsOf(lines: readonly string[], cols = 0): Range[][] {
  const found = coverLines(lines, startsInKey(lines), noteSecrets);
  const goesOn = (l: string) => (/(?<!\\)\\$/.test(l) ? "slash" : cols > 0 && l.length >= cols && l.length % cols === 0 ? "edge" : null);
  for (let i = 0; i < lines.length;) {
    const rows: { i: number; from: number; at: number; to: number }[] = [];
    let all = "", how: ReturnType<typeof goesOn> = null;
    do {
      const line = lines[i] ?? "", from = how === "slash" ? line.length - line.trimStart().length : 0;
      how = goesOn(line);
      const part = how === "slash" ? line.slice(from, -1).trimEnd() : line.slice(from);
      rows.push({ i, from, at: all.length, to: all.length + part.length });
      all += how === "slash" ? `${part} ` : part;
      i++;
    } while (how && i < lines.length && rows.length < ROWS_JOINED);
    if (rows.length < 2) continue;
    for (const [a, b] of noteSecrets(all)) for (const r of rows) {
      const from = Math.max(a, r.at), to = Math.min(b, r.to), by = r.from - r.at;
      if (to > from) found[r.i] = mergeRanges([...(found[r.i] ?? []), [from + by, to + by]]);
    }
  }
  return found;
}

/** A title the person typed goes as it is but for this, so one that looks like a secret has to be changed first. */
export const cleanTitle = (title: string): string => bareText(title).replace(/\s+/g, " ").trim().slice(0, TITLE_MAX).trim();
/** Read as it goes, too: a character that cannot be seen may split a secret. */
export const secretTitle = (title: string): boolean => [title, cleanTitle(title)].some((t) => noteSecrets(t).length > 0 || isSecretLine(t));

// ---- a command, as it was when the dialog opened

interface Kept { lines: { text: string; n: number }[]; /** Lines above them. */ above: number }
export interface NoteCommand {
  id: number;
  /** For the list: its first line, with secrets out of it. */
  label: string;
  ending: string | null;
  /** Code, or null when the shell did not tell it. */
  command: { text: string; n: number } | null;
  /** What the note says in its place then. */
  untold: string;
  gone?: "all" | "start";
  /** What it printed, read for secrets the first time it is asked for. */
  output(): Kept;
}

/** The end of these lines with the secrets out. Covered first and cut after, so half a value never stays. */
function keep(raw: readonly string[], max: number, cols: number): Kept {
  const all = outputText(raw).split("\n"), above = Math.max(0, all.length - max), from = Math.max(0, above - LINES_ABOVE);
  const near = all.slice(from).map((l) => bareText(l).replaceAll("\n", " "));
  return { lines: coveredLines(near, secretsOf(near, cols)).slice(above - from), above };
}

/** How many values were taken out of the lines that are kept. A private key counts on its first line, which may be above the cut. */
const countIn = (lines: Kept["lines"]): number => lines.reduce((n, l) => n + l.n, lines[0]?.n === 0 && lines[0].text.includes(COVERED) ? 1 : 0);

/** Kept private by the person or the shell, or left out of the log because it looks like it holds a secret: never offered. */
export const isPrivate = (e: Pick<CmdEntry, "command" | "untold">): boolean => e.untold === "private" || (e.command !== null && isSecretLine(e.command));

export function noteCommand(e: Pick<CmdEntry, "n" | "command" | "untold" | "running" | "exit" | "startedAt" | "endedAt">, out: { text: string; cut: boolean } | null, now: number, cols = 0): NoteCommand {
  const typed = bareText(e.command ?? "").trim().split("\n"), code = coveredLines(typed, secretsOf(typed)), text = code.map((l) => l.text).join("\n");
  const took = e.startedAt === null ? null : (e.running ? now : e.endedAt ?? e.startedAt) - e.startedAt;
  const run: Run = { exit: e.exit, took, ...(e.running ? { running: true as const } : {}) };
  let read: Kept | undefined;
  return {
    id: e.n, label: shortCommand({ command: text || null, untold: e.untold ?? (text ? null : "unnamed") }), ending: runLine(run),
    command: text ? { text, n: code.reduce((n, l) => n + l.n, 0) } : null,
    untold: e.untold === "long" ? "A command that was too long to keep." : "A command the shell did not name.",
    ...(out === null ? { gone: "all" as const } : out.cut ? { gone: "start" as const } : {}),
    output: () => (read ??= keep((out?.text ?? "").split("\n"), OUTPUT_LINES_KEPT, cols)),
  };
}

// ---- the note

export interface NoteText {
  text: string;
  /** How many values were taken out of what is in `text`. */
  covered: number;
  /** Even without output it is more than Notes takes at once. */
  tooLong?: true;
}
const NOTHING: NoteText = { text: "", covered: 0 };
/** For the words around an output that is cut ("… earlier lines were left out."). */
const WORDS = 200;

/** As much of the end as fits, as a code block, with a plain line above it that says what is missing. */
function block(k: Kept, room: number, gone: NoteCommand["gone"]): { text: string; covered: number } {
  const all = k.lines.map((l) => l.text).join("\n");
  if (!all.trim()) return { text: gone ? "What it printed had scrolled out of the terminal." : "", covered: 0 };
  const total = k.above + k.lines.length;
  if (room < WORDS * 3) return { text: `What it printed was left out, to fit in one note: ${total.toLocaleString("en-US")} ${total === 1 ? "line" : "lines"}.`, covered: 0 };
  // Counted as JSON, which is never shorter than the text itself. Its two fences are as long as the longest run of backticks asks for.
  const fences = 2 * fenceOf(all).length, fits = fences < room / 4 ? room - WORDS - fences : (room - WORDS) / 3;
  const kept = lastThatFits(all, Math.min(OUTPUT_BYTES_KEPT, Math.floor(fits)), OUTPUT_LINES_KEPT);
  const left = k.above + kept.left, rest = k.lines.slice(kept.left);
  const missing = [
    gone === "start" ? "The beginning had scrolled out of the terminal." : "",
    left > 0 ? `${linesLeftOut(left)}.` : "",
    // One line that alone is too long keeps its own end.
    !kept.text.startsWith(rest[0]?.text ?? "") ? "The start of a very long line was left out." : "",
  ].filter(Boolean).join(" ");
  return { text: [missing, fenced(kept.text)].filter(Boolean).join("\n\n"), covered: countIn(rest) };
}

/** The note for these commands, in the order they ran. When not everything fits, the newest keep their output. */
export function noteOf(commands: readonly NoteCommand[], withOutput: boolean): NoteText {
  if (!commands.length) return NOTHING;
  const heads = commands.map((c) => [c.command ? fenced(c.command.text, "sh") : c.untold, c.ending ? `${c.ending}.` : ""].filter(Boolean).join("\n\n"));
  let room = NOTE_MAX_CHARS - heads.reduce((n, h) => n + h.length + 4, 0);
  let covered = commands.reduce((n, c) => n + (c.command?.n ?? 0), 0);
  if (room < 0) return { text: heads.join("\n\n"), covered, tooLong: true };
  const outputs: string[] = commands.map(() => "");
  if (withOutput) {
    // Each older one may still need its one line of words.
    room -= commands.length * WORDS;
    for (let i = commands.length - 1; i >= 0; i--) {
      const c = commands[i];
      if (!c) continue;
      const b = block(c.gone === "all" ? { lines: [], above: 0 } : c.output(), room + WORDS, c.gone);
      outputs[i] = b.text;
      covered += b.covered;
      room -= Math.max(0, b.text.length + 2 - WORDS);
    }
  }
  const text = commands.flatMap((_, i) => [heads[i], outputs[i]]).filter(Boolean).join("\n\n");
  return { text, covered, ...(text.length > NOTE_MAX_CHARS ? { tooLong: true as const } : {}) };
}

/** With no commands known: the end of what is in the terminal, `cols` wide. */
export function noteOfScreen(lines: readonly string[], cols = 0): NoteText {
  const k = keep(lines, SCREEN_LINES_KEPT, cols);
  if (!k.lines.some((l) => l.text.trim())) return NOTHING;
  const kept = lastThatFits(k.lines.map((l) => l.text).join("\n"), OUTPUT_BYTES_KEPT, SCREEN_LINES_KEPT), left = k.above + kept.left;
  return { text: [left > 0 ? `${linesLeftOut(left)}.` : "", fenced(kept.text)].filter(Boolean).join("\n\n"), covered: countIn(k.lines.slice(kept.left)) };
}

// ---- handing it over

/** Notes' "Save to Notes" sheet with this text as it is: nothing is saved before the person presses Save there. */
export const notesSheet = (title: string, text: string) => ({
  appId: "dev.mini.notes", viewId: "capture", slot: "pane", params: { capture: { title, text, app: "Terminal", prefer: "page" } },
});

/** Why Notes did not open, and what to do. */
export function whyNot(e: unknown): string {
  const { code, message } = (e ?? {}) as { code?: unknown; message?: unknown };
  if (code === "not_found") return "Notes was not found here. Check in the Library that it is installed and up to date, then try again. Nothing was saved.";
  if (code === "capability_not_granted" || code === "capability_not_declared") return "Terminal is not allowed to open Notes. Allow it to open other apps in Settings, then try again. Nothing was saved.";
  if ((code === "forbidden" || code === "denied_by_rule") && typeof message === "string" && message) return `${message.replace(/\.?\s*$/, ".")} Nothing was saved.`;
  return "Notes could not be opened. Nothing was saved. Try again.";
}

export const coveredWords = (n: number): string => (n === 1 ? "1 value that looks like a secret was taken out." : `${n.toLocaleString("en-US")} values that look like secrets were taken out.`);
export const privateWords = (n: number): string => (n === 1 ? "1 command is not listed: it was kept private, or looks like it holds a secret." : `${n.toLocaleString("en-US")} commands are not listed: they were kept private, or look like they hold a secret.`);
