// Several people in one pasted text: the To line of a mail, one person per line, rows copied from a spreadsheet, signatures one
// under the other, or a whole contacts file as text. Pure, no model behind it, and it only ever leads to an offer: the person looks
// everyone over before anything is kept.
//
// Careful on purpose. One person with two emails and an office number over several lines is one person, so a text is a list only
// when it plainly is: each part has to name someone, and say how to reach them. When that is not clear the answer is null, and the
// Add box makes one card of the text as it always did. What a line says about its person is read by core/typed.ts, the same as when it is typed.
//
// Names stay as they are written ("Rao, Asha" too). Lines that name no one are told (`unread`), and one that holds an email or a
// number and no name is kept as a card of its own, so nothing goes missing in silence.
import { LIMITS, type Draft, type FileRead } from "../types";
import { cleanDraft, emptyDraft, oneLine } from "./clean";
import { hasHeadings, readCsv, rowsOf } from "./csv";
import { emailKey, fold, nameKey, nameWords } from "./keys";
import { planImport } from "./same";
import { isBareName, isGreeting, isSignOff, readTyped, soundsLikePerson } from "./typed";
import { nothingRead, readVcard } from "./vcard";
import { placeInAddress } from "./zones";

/** The most text the Add box takes. A few thousand people fit; more than that is a file. */
export const LIST_TEXT = 200_000;
/** What a card says it came from, and Recent changes too: "Imported 6 people from a pasted list". */
export const PASTED = "a pasted list";
export const TOO_LONG = `This box takes up to ${LIST_TEXT.toLocaleString("en-US")} characters, so the end may be missing. Save a longer list as a CSV file and import that.`;
const TOO_MANY = `This list has more than ${LIMITS.people.toLocaleString("en-US")} people. Paste one part of it at a time.`;

export interface ListRead {
  read: FileRead;
  /** Different people in it: someone who is there twice counts once. */
  count: number;
  /** The text is a contacts file or a table with headings, which is no list to type even when it holds one person. */
  file: boolean;
}

const LETTER = /\p{L}/u;
const wordCount = (s: string): number => s.split(/\s+/).filter(Boolean).length;
const reachable = (d: Draft): boolean => d.emails.length + d.phones.length > 0;

/** The people of these drafts, unless they are fewer than two. A draft that could not be kept is no sign of a list. */
function several(drafts: readonly Draft[], unread: string[] = []): ListRead | null {
  if (drafts.length > LIMITS.people) return { read: nothingRead(TOO_MANY), count: 0, file: false };
  let clean: Draft[];
  try { clean = drafts.map(cleanDraft); } catch { return null; }
  const count = planImport(clean, []).add.length;
  // "Asha, home number" and "Asha, work number" are one Asha, written twice.
  if (count < 2 || new Set(clean.map((d) => nameKey(d.name))).size < 2) return null;
  return { read: { ...nothingRead(), drafts: clean, ...(unread.length ? { unread } : {}) }, count, file: false };
}

// ---------------------------------------------------------------- the To line of a mail

/** Each part is bounded, so no text can make these slow. */
const EMAIL = "[^\\s<>@,;:\"()\\[\\]]{1,64}@[^\\s<>@,;:\"()\\[\\]]{1,190}\\.\\p{L}[\\p{L}\\d-]{1,62}";
const ADDRESS = new RegExp(`"((?:[^"\\\\]|\\\\.){0,200})"\\s{0,4}<\\s{0,4}(?:mailto:)?(${EMAIL})\\s{0,4}>|<\\s{0,4}(?:mailto:)?(${EMAIL})\\s{0,4}>|(${EMAIL})(?: {0,2}\\(([^()\\n]{1,80})\\))?`, "giu");
/** The words before the addresses in a mail. */
const TO = /^[^\S\n]{0,8}(?:to|cc|bcc|from|reply-to)[^\S\n]{0,4}:/gim;
/** Lines of a mail's head that say something other than who. */
const HEAD = /^[^\S\n]{0,8}(?:subject|date|sent|importance|priority)[^\S\n]{0,4}:.*$/gim;
const APART = /^[\s,;]*$/;
/** What may follow a name after a comma and is no name. */
const TITLE = /^(?:jr|sr|ii|iii|iv|ph\.?\s?d|m\.?d|mba|esq|inc|ltd|llc|gmbh)\.?$/i;
/** A family name that is written with a small word: "van der Berg, Anna". */
const SMALL = /^(?:de|da|di|del|della|van|von|der|den|bin|al|el|la|le|dos|das)\s/i;

/** Words that can stand before an address as its name: short, no sentence and no number to call. */
const canName = (s: string): boolean => LETTER.test(s) && s.length <= 100 && wordCount(s) <= 10 && s.replace(/\D/g, "").length < 7 && !/[<>@=]|[.!?]\s+\p{L}+\s+\p{L}+\s+\p{L}/u.test(s) && !isGreeting(s);

/**
 * The names before one address. A comma there is inside a name ("Rao, Asha") or between two people of whom the first has no
 * address. `bySemicolon`: the addresses are parted by semicolons, so a comma can only be inside. Null: no telling.
 */
function namesBefore(text: string, bySemicolon: boolean): string[] | null {
  const parts = text.split(";").map(oneLine).filter(Boolean), last = parts.pop() ?? "", names: string[] = [];
  if (bySemicolon || !last.includes(",")) names.push(last);
  else {
    const bits = last.split(",").map(oneLine).filter(Boolean);
    for (let i = bits.length - 1; i > 0; i--) if (TITLE.test(bits[i] as string)) bits.splice(i - 1, 2, `${bits[i - 1]}, ${bits[i]}`);
    const given = bits.pop() ?? "", family = bits[bits.length - 1] ?? "";
    if (family && (wordCount(family) === 1 || SMALL.test(family) || wordCount(given) === 1)) { bits.pop(); names.push(`${family}, ${given}`); } else names.push(given);
    parts.push(...bits);
  }
  // Whoever stands there without an address has to be someone for sure.
  return parts.every(isBareName) && canName(names[0] ?? "") ? [...parts, ...names] : null;
}

function readAddressLine(text: string): ListRead | null {
  if (text.split("@", 3).length < 3) return null;
  const isMail = text.search(TO) >= 0;
  const body = isMail ? text.replace(HEAD, "").replace(TO, ",") : text.replace(/^\s*\p{L}[\p{L} ]{0,18}:(?=\s)/u, "");
  const matches = [...body.matchAll(ADDRESS)];
  if (matches.length < 2) return null;
  const between = matches.map((m, i) => { const prev = matches[i - 1]; return body.slice(prev ? (prev.index ?? 0) + prev[0].length : 0, m.index); });
  const last = matches[matches.length - 1] as RegExpMatchArray;
  if (!APART.test(body.slice((last.index ?? 0) + last[0].length))) return null;
  const bySemicolon = between.some((b, i) => i > 0 && /^\s*;/.test(b)) && !between.some((b, i) => i > 0 && /^\s*,/.test(b));
  const drafts: Draft[] = [], seen = new Map<string, Draft>(), locals = new Set<string>(), named = new Set<string>();
  for (const [i, m] of matches.entries()) {
    const gap = between[i] ?? "", email = m[2] ?? m[3] ?? m[4] ?? "";
    let names: string[] = [];
    if (APART.test(gap)) names = [m[1]?.replace(/\\(.)/g, "$1") ?? m[5] ?? ""];
    else {
      // Words may stand before an address in "<...>" only. A line may be wrapped inside a name when a comma says where the name began.
      const said = gap.replace(/^[\s,;]+/, "").trimEnd(), wrapped = said.includes("\n");
      if (m[3] === undefined || (wrapped && (i === 0 || said.split("\n").length > 2 || !/^[^\S\n]*[,;]/.test(gap)))) return null;
      const read = namesBefore(said, bySemicolon);
      if (!read) return null;
      names = read;
    }
    const name = oneLine(names.pop() ?? "").replace(/^['‘](.*)['’]$/, "$1");
    for (const other of names) { drafts.push(emptyDraft(other)); named.add(nameKey(other)); }
    const key = emailKey(email), had = seen.get(key), own = name && emailKey(name) !== key ? name : "";
    if (own) named.add(nameKey(own));
    locals.add(key.split("@")[0] ?? "");
    if (had) { had.name ||= own; continue; }
    const draft: Draft = { ...emptyDraft(own), emails: [{ value: email }] };
    seen.set(key, draft);
    drafts.push(draft);
  }
  // Addresses without names can all be one person's: two of them are, and more are when they start the same.
  return named.size >= 2 || (isMail && seen.size >= 2) || (seen.size >= 3 && locals.size >= 3) ? several(drafts) : null;
}

// ---------------------------------------------------------------- one person per line, and rows of a spreadsheet

const MARK = /^\s*(?:[-*•‣◦·▪–—]|\(?\d{1,4}[.):]|\[[ xX]?\])\s+/;
interface Line { text: string; /** It had a bullet or a number. */ marked: boolean; cells: string[]; by: string }

function linesOf(text: string): Line[] {
  // A quoted cell can hold a comma, a tab or a new line, as a spreadsheet copies it.
  const by = text.includes("\t") ? "\t" : /^\s*"[^"\n]{1,200}"\s*,/m.test(text) ? "," : "";
  if (by) {
    const rows = rowsOf(text, by).map((row) => row.map((cell) => cell.trim().split(/\s*\n\s*/).join(", ")));
    // A first column that only counts the rows.
    const counted = rows.length > 1 && rows.every((r) => r.length > 1 && /^\d{1,4}[.)]?$/.test(r[0] ?? ""));
    return rows.map((r) => {
      const cells = (counted ? r.slice(1) : r).filter(Boolean), marked = MARK.test(cells[0] ?? "");
      if (marked) cells[0] = (cells[0] ?? "").replace(MARK, "");
      return { text: cells.join(", "), marked: marked || counted, cells, by };
    }).filter((l) => l.text);
  }
  let lines = text.split("\n");
  if (lines.filter((l) => l.trim()).length === 1 && text.includes(";")) lines = text.split(";");
  return lines.map((line) => { const bare = line.replace(MARK, "").trim(); return { text: bare, marked: bare !== line.trim(), cells: bare.split(",").map((c) => c.trim()), by: "" }; }).filter((l) => l.text);
}

/**
 * Whether the first two columns are the two halves of a name. That is only so when the emails say it: "Asha, Rao,
 * asha.rao@example.com". Without that the second could be a town or a company.
 */
function nameInTwo(lines: readonly Line[]): boolean {
  let said = 0, asked = 0;
  for (const { cells: [a = "", b = ""], text } of lines) {
    const local = /([^\s,<]{1,64})@/.exec(text)?.[1];
    if (!local || b.includes("@")) continue;
    asked++;
    if (!/^[\p{L}\p{M}'’-]{2,40}$/u.test(a) || !/^[\p{L}\p{M}'’-]{2,40}$/u.test(b)) continue;
    const start = fold(local).replace(/[^\p{L}\p{M}]/gu, ""), [x, y] = [a, b].map((w) => nameWords(w).join("")) as [string, string];
    // "asha.rao", and "tlind" for Tomas Lind.
    if (start.includes(y) || start === y[0] + x || start === x + y[0]) said++;
  }
  return asked > 0 && said * 2 > asked;
}

type Kind = "person" | "name" | "detail" | "about";
interface Row { kind: Kind; draft: Draft; line: string }

function rowOf(line: Line, inTwo: boolean, today: string): Row {
  const { cells, by } = line;
  let { text } = line, name = "";
  const [a = "", b = ""] = cells;
  if (inTwo && LETTER.test(a) && LETTER.test(b) && !b.includes("@")) { name = by === "\t" ? `${a} ${b}` : `${a}, ${b}`; text = [`${a} ${b}`, ...cells.slice(2)].join(", "); }
  // A cell of its own that says "Rao, Asha".
  else if (by && /^[^,@\d]{2,60},\s[^,@\d]{2,60}$/.test(a) && soundsLikePerson(a.replace(",", ""))) { name = a; text = [a.replace(",", ""), ...cells.slice(1)].join(", "); }
  const { draft } = readTyped(text, today);
  if (name && nameKey(draft.name) === nameKey(name)) draft.name = name;
  if (!reachable(draft)) return { kind: isBareName(line.text) ? "name" : "about", draft, line: line.text };
  // "London +44 20 7946 0000" is an office in a signature.
  const someone = soundsLikePerson(draft.name) && (draft.emails.length > 0 || !placeInAddress(draft.name));
  return { kind: someone ? "person" : "detail", draft, line: line.text };
}

/** `strict`: every line is about someone. Otherwise a few may not be, once there are enough that are. */
function readRows(lines: readonly Line[], today: string, strict: boolean): ListRead | null {
  const inTwo = nameInTwo(lines), unread: string[] = [], rows: Row[] = [];
  const read = lines.map((l) => rowOf(l, inTwo, today));
  // What a mail says around the list: "Hi Ben," before it, "Thanks, Maya" after it.
  const thanks = read.findIndex((r, i) => i > 0 && isSignOff(r.line) && read.slice(i).every((x) => x.kind === "name" || x.kind === "about"));
  const end = thanks < 0 ? read.length : thanks;
  for (const [i, row] of read.entries()) {
    const heads = row.kind === "about" || row.kind === "name" ? /:$/.test(row.line) || i >= end || (i === 0 && (isGreeting(row.line) || (!lines[0]?.marked && lines.slice(1).every((l) => l.marked)))) : false;
    if (heads) unread.push(row.line); else rows.push(row);
  }
  const of = (kind: Kind): Row[] => rows.filter((r) => r.kind === kind);
  const people = of("person"), names = of("name"), details = of("detail"), about = of("about");
  const odd = details.length + about.length;
  if (!people.length) return names.length >= 3 && !odd ? several(names.map((r) => r.draft), unread) : null;
  if (people.length < 2 || odd > (strict || people.length < 3 ? 0 : Math.floor(people.length / 3))) return null;
  // A name on top with nothing beside it, and then numbers with a word before each, is one person's signature.
  if (names.length && (rows[0]?.kind === "name" || names.length > people.length)) return null;
  if (rows.length === 2 && !areTwo(people.map((r) => r.draft), lines.map((l) => l.text).join("\n"), today)) return null;
  return several(rows.filter((r) => r.kind !== "about").map((r) => r.draft), [...unread, ...about.map((r) => r.line)]);
}

/** Two are the hardest to tell from one person and where they work: both have to be reached the same way, and neither be the company. */
function areTwo([a, b]: readonly Draft[], text: string, today: string): boolean {
  if (!a || !b || a.emails.length > 0 !== b.emails.length > 0) return false;
  const hosts = (d: Draft): string[] => d.emails.flatMap((e) => fold(e.value.split("@")[1] ?? "").split("."));
  const isPlace = (d: Draft): boolean => hosts(d).includes(nameWords(d.name).join("")) || hosts(d).includes(nameWords(d.name).join("-"));
  const { company } = readTyped(text, today).draft;
  return !isPlace(a) && !isPlace(b) && ![a, b].some((d) => company && nameKey(company) === nameKey(d.name));
}

// ---------------------------------------------------------------- signatures one under the other

/** The name a block of lines starts with, past a "Best regards". Empty when it starts with something else. */
function startsWithName(block: string, today: string): string {
  const first = block.split("\n").map((l) => l.replace(MARK, "").trim()).find((l) => l && !isSignOff(l)) ?? "", { name } = readTyped(first, today).draft;
  return soundsLikePerson(name) && !placeInAddress(name) ? name : "";
}

function readBlocks(text: string, today: string): ListRead | null {
  const blocks = text.split(/\n[^\S\n]*\n\s*/).map((b) => b.trim()).filter(Boolean);
  if (blocks.length < 2) return null;
  const people: string[][] = [], before: string[] = [];
  for (const block of blocks) {
    if (startsWithName(block, today)) people.push([block]);
    // An address or a number after a gap still belongs to whoever is above it.
    else if (people.length) (people[people.length - 1] as string[]).push(block);
    else before.push(block);
  }
  if (people.length < 2 || before.length > 1 || before.some((b) => reachable(readTyped(b, today).draft) || b.length > 300)) return null;
  const drafts = people.map((p) => readTyped(p.join("\n"), today).draft), alone = drafts.filter((d) => !reachable(d)).length;
  if (alone > (drafts.length - alone >= 3 ? Math.floor((drafts.length - alone) / 3) : 0) || !drafts.every((d) => soundsLikePerson(d.name))) return null;
  if (drafts.length === 2 && !areTwo(drafts, text, today)) return null;
  return several(drafts, before.map(oneLine));
}

// ---------------------------------------------------------------- the whole

/** A text that was cut at the limit without the half line, or half address, at its end. */
function wholeParts(text: string): string {
  if (text.length < LIST_TEXT) return text;
  const line = text.lastIndexOf("\n");
  return text.slice(0, line > text.length / 2 ? line : text.lastIndexOf(">") + 1 || text.length);
}

/**
 * The people a pasted text holds, or null when it is not plainly a list. `today` is for the birthdays in it, as in `readTyped`.
 * Never throws. A `problem` in `read` is a list that is too long to keep, or a contacts file that cannot be read.
 */
export function readList(text: string, today: string): ListRead | null {
  const body = wholeParts(text.slice(0, LIST_TEXT)).replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(/[\u00a0\u2000-\u200a\u202f\u3000]/g, " ").replace(/[\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "").trim();
  if (!body) return null;
  if (/^[^\S\n]*BEGIN:VCARD/im.test(body)) return ofFile(readVcard(body, PASTED));
  if (!/[\n;,]/.test(body)) return null;
  if (body.includes("\n") && hasHeadings(body)) return ofFile(readCsv(body, PASTED));
  const mail = readAddressLine(body);
  if (mail) return mail;
  const lines = linesOf(body);
  if (lines.length < 2) return null;
  return readRows(lines, today, true) ?? readBlocks(body, today) ?? readRows(lines, today, false);
}

function ofFile(read: FileRead): ListRead | null {
  if (read.problem) return read.drafts.length || !/more than/.test(read.problem) ? null : { read: nothingRead(TOO_MANY), count: 0, file: true };
  const count = planImport(read.drafts, []).add.length;
  return count ? { read, count, file: true } : null;
}
