// Two more of Recipes' own step actions that only work with text, so a recipe needs no AI model for them:
//
//   recipes.text.lines.v1   text a person typed as a list, one thing on each line. With `kind: "web address"` it keeps the lines
//                           that are addresses, and says in plain words which ones it left out.
//   recipes.text.join.v1    several texts and lists as one, each under its heading. A part with nothing in it is left out with
//                           its heading, and so is one from a step that was passed over or had nothing to do (`takesGaps`).
//
// Pure: the clock and the time zone are handed in.
import { type TextListInput, TEXT_MOST, textList } from "./textList";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const bad = (message: string) => Object.assign(new Error(message), { code: "invalid_input" });

// ---------------------------------------------------------------- lines

export const LINES_LIMIT = 50;
export const LINES_MOST = 1000;
const LINES_TEXT_MOST = 200_000;

export interface TextLinesInput { text: string; kind?: "text" | "web address"; limit?: number }
export interface TextLinesOutput {
  items: string[];
  count: number;
  /** The lines that were not kept, and why. */
  left: { line: string; why: string }[];
  /** The same in a sentence or two, to show. Empty when every line was kept. */
  note: string;
}

const clip = (s: string, n = 40) => { const c = [...s]; return c.length > n ? `${c.slice(0, n - 1).join("").trimEnd()}…` : s; };
const andList = (l: readonly string[]): string => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`);

const HOST = /^(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+\p{L}[\p{L}\p{N}-]*\.?$/u;
/** A line as a web address, with https:// in front when it was left out, or undefined. */
export function webAddress(line: string): string | undefined {
  if (/[\s\p{Cc}<>"\\^`{|}]/u.test(line) || line.length > 2000) return undefined;
  const full = /^https?:\/\/([^/?#]+)/i.exec(line);
  if (full) return full[1] && !full[1].startsWith(":") ? line : undefined;
  // "example.com/page", but not "mailto:sam@example.com", "sam@example.com" or "notes.txt:3".
  const host = /^([^/?#:@]+)(?::\d{1,5})?(?:[/?#]|$)/.exec(line)?.[1];
  return host && HOST.test(host) ? `https://${line}` : undefined;
}

export function textLines(input: TextLinesInput | undefined): TextLinesOutput {
  const raw = input?.text;
  if (typeof raw !== "string") throw bad('"text" is required: the lines to go through.');
  if (raw.length > LINES_TEXT_MOST) throw bad(`"text" is longer than ${LINES_TEXT_MOST.toLocaleString("en-US")} characters.`);
  const kind = input?.kind || "text";
  if (kind !== "text" && kind !== "web address") throw bad('"kind" must be text or web address.');
  const limit = input?.limit === undefined || input.limit === null ? LINES_LIMIT : Number(input.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > LINES_MOST) throw bad(`"limit" must be a whole number from 1 to ${LINES_MOST.toLocaleString("en-US")}.`);

  const items: string[] = [], left: TextLinesOutput["left"] = [], wrong: string[] = [];
  let over = 0;
  for (const typed of raw.split(/\r\n?|[\n\u2028\u2029]/)) {
    const line = typed.trim().replace(/^[-*+•]\s+/, "");
    if (!line) continue;
    const item = kind === "text" ? line : webAddress(line);
    if (item === undefined) { left.push({ line, why: "It is not a web address." }); wrong.push(`“${clip(line)}”`); continue; }
    if (items.includes(item)) continue;
    if (items.length >= limit) { left.push({ line, why: `Only the first ${limit} are taken.` }); over++; continue; }
    items.push(item);
  }
  const named = wrong.slice(0, 3);
  const more = wrong.length - named.length;
  const note = [
    ...(wrong.length ? [`Left out ${andList(more ? [...named, `${more} more`] : named)}: ${wrong.length === 1 ? "not a web address" : "not web addresses"}.`] : []),
    ...(over ? [`Left out ${over} more: only the first ${limit} are taken.`] : []),
  ].join(" ");
  return { items, count: items.length, left, note };
}

// ---------------------------------------------------------------- parts joined

export const PARTS_MOST = 20;

/** One part: a `text`, or a list turned into one as `recipes.text.list.v1` does. */
export interface TextPart extends Partial<TextListInput> {
  heading?: string;
  text?: string;
  /** How many things `text` is about. 0 leaves the part out, for an app that says "nothing" in words. */
  count?: number;
}
export interface TextJoinInput { parts: TextPart[]; empty?: string; /** How deep the parts' headings are: 2, or 3 for a text that goes under a heading of its own in a note. */ level?: 2 | 3 }
export interface TextJoinOutput { text: string; /** How many parts had something in them. */ count: number }

const CUT = "\n\nThis part was cut here, because it was too long.";

export function textJoin(input: TextJoinInput | undefined, o: { tz: number; now: number }): TextJoinOutput {
  const parts = input?.parts;
  if (!Array.isArray(parts) || !parts.length) throw bad('"parts" is required: the texts to put together.');
  if (parts.length > PARTS_MOST) throw bad(`"parts" holds more than ${PARTS_MOST} parts.`);
  const level = input?.level === undefined || input.level === null || (input.level as unknown) === "" ? 2 : Number(input.level);
  if (level !== 2 && level !== 3) throw bad('"level" must be 2 or 3.');
  const out: string[] = [];
  let room = TEXT_MOST;
  for (const p of parts) {
    if (!isRecord(p)) throw bad('Each of "parts" needs a heading and a text or a list.');
    const { heading, text, count, ...list } = p as TextPart;
    const about = count as unknown;
    if (about !== undefined && about !== "" && Number(about) === 0) continue;
    const body = (list.items !== undefined && list.items !== "" ? textList(list as TextListInput, o).text : typeof text === "string" ? text : "").trim();
    if (!body) continue;
    const head = typeof heading === "string" && heading.trim() ? `${"#".repeat(level)} ${heading.replace(/\s+/g, " ").trim()}\n\n` : "";
    const left = room - head.length;
    if (left < 200) break;
    // Cut at the end of a line, so no line is left half written.
    const cut = body.length <= left ? body : `${body.slice(0, Math.max(body.lastIndexOf("\n", left - CUT.length), 0) || left - CUT.length).trimEnd()}${CUT}`;
    out.push(head + cut);
    room -= head.length + cut.length + 2;
  }
  return { text: out.length ? out.join("\n\n") : typeof input?.empty === "string" ? input.empty : "", count: out.length };
}
