// Sharing one command and what it printed with the workspace: what may go, and what is taken from what came. Pure: no DOM, no SDK.
//
// On the way out: plain text, with values that look like secrets replaced, and only the last part of a long output. The person sees
// that text and may change it before it goes (ShareDialog.tsx). On the way in: a teammate wrote it, so every field is checked,
// bounded and stripped of characters that cannot be seen or that turn text around. What is read, copied and put at a prompt is
// always that same cleaned text.
import type { CmdEntry } from "./cmdLog";
import { took } from "./cmdStatus";
import { isSecretLine } from "./history";
import { coverLines, keyRow, startsInKey, type Range } from "./secretCover";

export const COMMAND_MAX = 4000;
/** Counted as it is stored (JSON), so an entry with its command, note and name stays under the room's 64 KB. */
export const OUTPUT_BYTES = 44 * 1024;
export const OUTPUT_LINES = 1000;
export const NOTE_MAX = 300;
export const REPLY_MAX = 500;
/** Stands where a covered value was. secretCover.ts reads "<…>" as a place for a value, so it is not covered twice. */
export const COVERED = "<covered>";

/** How a command ended: `exit` null means it was stopped, `took` null that the time is not known. */
export interface Run { exit: number | null; took: number | null; running?: true }
export interface SharedCommand { v: 1; kind: "command"; by: string; at: number; command: string; output: string; /** Earlier lines that were left out. */ left: number; run: Run | null; note: string }
export interface SharedReply { v: 1; kind: "reply"; by: string; at: number; /** The share it is under (`shareIdOf`). */ to: string; text: string }
export type Shared = SharedCommand | SharedReply;

// ---- text

/** Format characters (direction marks, zero-width, tags), blank letters, lone surrogates and control characters but tab and line feed. */
const UNSEEN = /[\p{Cf}\p{Cs}\u115f\u1160\u3164\uffa0]|(?![\t\n])\p{Cc}/gu;
/** The same, but for the two joiners that Persian, Malayalam and emoji are written with: for words, never for a command. */
const UNSEEN_IN_WORDS = /(?![\u200c\u200d])\p{Cf}|[\p{Cs}\u115f\u1160\u3164\uffa0]|(?![\t\n])\p{Cc}/gu;
const lineBreaks = (s: string) => s.replace(/\r\n?|[\u2028\u2029]/g, "\n");

/** Text from a terminal: nothing in it that a reader could not see. */
export const plainText = (s: string): string => lineBreaks(s).replace(UNSEEN, "");
/** Words a person wrote, on several lines at most. */
export const plainWords = (s: string, max: number): string => cut(lineBreaks(s).replace(UNSEEN_IN_WORDS, "").trim(), max);
/** A person's name: one line. */
export const plainName = (v: unknown): string => (typeof v === "string" ? plainWords(v.slice(0, 1000), 200).replace(/\s+/g, " ").slice(0, 60).trim() : "");
/** At most `max` UTF-16 units, never half a character. */
const cut = (s: string, max: number) => (s.length > max ? s.slice(0, max).replace(/[\ud800-\udbff]$/, "").trimEnd() : s);

const encoder = new TextEncoder();
/** Bytes this takes in the room. */
export const stored = (v: unknown): number => encoder.encode(JSON.stringify(v)).length;

/** The last lines that fit, and how many before them were left out. One line too long for the limit keeps its end. */
export function lastThatFits(text: string, bytes = OUTPUT_BYTES, max = OUTPUT_LINES): { text: string; left: number } {
  const lines = text.split("\n");
  let from = lines.length, size = 0;
  while (from > 0 && lines.length - from < max) {
    const next = stored(lines[from - 1]); // its two quotes stand for the line break, "\n"
    if (size + next > bytes) break;
    size += next;
    from--;
  }
  if (from < lines.length) return { text: lines.slice(from).join("\n"), left: from };
  let end = lines[lines.length - 1] ?? "";
  while (stored(end) > bytes) end = end.slice(Math.ceil(end.length / 8));
  return { text: end.replace(/^[\udc00-\udfff]/, ""), left: lines.length - 1 };
}

// ---- secrets

/** Each line with its values covered, and how many there were. A private key counts once, however many lines it has. */
export function coveredLines(lines: readonly string[], found: readonly (readonly Range[])[] = coverLines(lines, startsInKey(lines))): { text: string; n: number }[] {
  let whole = false;
  return lines.map((line, i) => {
    const ranges = found[i] ?? [], only = ranges.length === 1 ? ranges[0] : undefined;
    const all = !!only && only[1] - only[0] === line.trim().length;
    // Values that each have a line of their own are not one key; an empty line in a key does not end it.
    const n = all && whole && keyRow(line) ? 0 : ranges.length;
    whole = all || (whole && !line.trim());
    let out = "", at = 0;
    for (const [a, b] of ranges) { out += line.slice(at, a) + COVERED; at = b; }
    return { text: out + line.slice(at), n };
  });
}

export function coverText(text: string): { text: string; n: number } {
  const lines = coveredLines(text.split("\n"));
  return { text: lines.map((l) => l.text).join("\n"), n: lines.reduce((sum, l) => sum + l.n, 0) };
}

/** A covered value with the name or the flag before it. */
const ALREADY = /(?:\bauthorization\s*:\s*)?(?:\S+\s+)?\S*<covered>\S*/gi;

/** How many values in this text still look like a secret. */
export const secretsIn = (command: string, output: string): number => {
  const inCommand = coverText(command).n;
  // history.ts asks about names alone (TOKEN=), so a word that is covered already is not asked about again.
  return (inCommand || (isSecretLine(command.replace(ALREADY, "")) ? 1 : 0)) + coverText(output).n;
};

// ---- going out

/** What the dialog opens with. */
export interface Draft {
  /** Null for selected text, which has no command. */
  command: string | null;
  output: string;
  left: number;
  covered: number;
  run: Run | null;
  /** Why there is no command to show, or no output. */
  untold?: CmdEntry["untold"];
  gone?: "all" | "start";
}

/** Covered first and cut after, so half a value never stays. Only what can be kept is read for secrets. */
function tidyOutput(raw: string): Pick<Draft, "output" | "left" | "covered"> {
  const lines = plainText(raw).split("\n"), before = Math.max(0, lines.length - OUTPUT_LINES - 200);
  const covered = coveredLines(lines.slice(before));
  const kept = lastThatFits(covered.map((l) => l.text).join("\n"));
  return { output: kept.text, left: before + kept.left, covered: covered.slice(kept.left).reduce((sum, l) => sum + l.n, 0) };
}

export function draftOfCommand(e: Pick<CmdEntry, "command" | "untold" | "running" | "exit" | "startedAt" | "endedAt">, out: { text: string; cut: boolean } | null, now: number): Draft {
  const command = coverText(plainText(e.command ?? "")), output = tidyOutput(out?.text ?? "");
  const ran = e.startedAt === null ? null : (e.running ? now : e.endedAt ?? e.startedAt) - e.startedAt;
  return {
    ...output, command: command.text, covered: command.n + output.covered,
    run: { exit: e.exit, took: ran, ...(e.running ? { running: true as const } : {}) },
    ...(e.command === null ? { untold: e.untold } : {}),
    ...(out === null ? { gone: "all" as const } : out.cut ? { gone: "start" as const } : {}),
  };
}

export const draftOfText = (text: string): Draft => ({ command: null, run: null, ...tidyOutput(text.replace(/^\s*\n|\s+$/g, "")) });

/** Why this cannot go as it stands, or null. */
export function problemWith(command: string, output: string): string | null {
  if (!command.trim() && !output.trim()) return "There is nothing to share.";
  if (command.length > COMMAND_MAX) return `The command is too long to share. Keep it under ${COMMAND_MAX.toLocaleString("en-US")} characters.`;
  const over = output.split("\n").length - OUTPUT_LINES;
  if (over > 0) return `This is ${over} ${over === 1 ? "line" : "lines"} too long to share. Take some out.`;
  return stored(output) > OUTPUT_BYTES + 1024 ? "This is too long to share. Take out some lines." : null;
}

// ---- coming in

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const whole = (v: unknown, max: number): number | null => (typeof v === "number" && Number.isInteger(v) && Math.abs(v) <= max ? v : null);

function readRun(v: unknown): Run | null {
  if (!isRec(v)) return null;
  const ms = typeof v.took === "number" && v.took >= 0 && v.took < 1e10 ? v.took : null;
  return { exit: whole(v.exit, 2 ** 31), took: ms, ...(v.running === true ? { running: true as const } : {}) };
}

/** What a room's entry says, made safe to show, or null when it is not one of ours. */
export function readShared(v: unknown): Shared | null {
  if (!isRec(v) || v.v !== 1) return null;
  const by = plainName(v.by), at = typeof v.at === "number" && v.at > 0 && v.at < 1e14 ? v.at : 0;
  if (v.kind === "reply") {
    const text = typeof v.text === "string" ? plainWords(v.text.slice(0, REPLY_MAX * 4), REPLY_MAX) : "";
    return text && typeof v.to === "string" && SHARE_ID.test(v.to) ? { v: 1, kind: "reply", by, at, to: v.to, text } : null;
  }
  if (v.kind !== "command" || typeof v.command !== "string" || typeof v.output !== "string") return null;
  const command = plainText(v.command).trim();
  // Half a command is not one to run: too long is not a command at all.
  if (command.length > COMMAND_MAX) return null;
  const { text: output, left } = lastThatFits(plainText(v.output), OUTPUT_BYTES + 1024);
  if (!command && !output.trim()) return null;
  return {
    v: 1, kind: "command", by, at, command, output, left: left + Math.max(0, whole(v.left, 1e7) ?? 0), run: readRun(v.run),
    note: typeof v.note === "string" ? plainWords(v.note.slice(0, NOTE_MAX * 4), NOTE_MAX) : "",
  };
}

// ---- keys. The last part is who wrote it, so nobody can write under a teammate's name (shareRoom.ts checks it against the server's word).

const SHARE_ID = /^[a-z0-9]{8,20}~[\s\S]{1,200}$/;
const newId = (): string => crypto.randomUUID().replaceAll("-", "").slice(0, 16);
export const shareKey = (me: string) => `s~${newId()}~${me}`;
export const replyKey = (me: string) => `r~${newId()}~${me}`;
/**
 * What a share's replies name it by, or null when the key is something else or names another person than `by`. The sharer is part
 * of it, so a second share made with a copied id does not take the replies of the first.
 */
export function shareIdOf(key: string, by: string): string | null {
  const m = /^s~([a-z0-9]{8,20}~([\s\S]+))$/.exec(key);
  return m && m[2] === by ? m[1] ?? null : null;
}
export const isReplyKey = (key: string, by: string): boolean => /^r~[a-z0-9]{8,20}~([\s\S]+)$/.exec(key)?.[1] === by;

// ---- words

export const runWord = (r: Run): string => (r.running ? "Still running" : r.exit === null ? "Stopped" : r.exit === 0 ? "Done" : "Failed");
/** "Failed with exit code 1, took 3s", or null when nothing is known. */
export function runLine(r: Run | null): string | null {
  if (!r) return null;
  const time = r.took === null ? "" : r.running ? `, ${took(r.took)} so far` : `, took ${took(r.took)}`;
  return `${runWord(r)}${!r.running && r.exit ? ` with exit code ${r.exit}` : ""}${time}`;
}
export const linesLeftOut = (n: number): string => `${n.toLocaleString("en-US")} earlier ${n === 1 ? "line was" : "lines were"} left out`;
