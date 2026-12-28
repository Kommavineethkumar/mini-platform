// Reply parser for the html app engine (build plan §1.1–1.2). A model reply is either a full app
// (`@@APP {json} @@END` then one html document) or a list of SEARCH/REPLACE blocks; both may start
// with one `@@SAY` line. Small models get the shape slightly wrong, so every deterministic fix is
// made here, before anyone spends a repair turn, and each one is recorded in `fixes`.
// Pure: no DOM, no Preact. The only value import is the symbols an app's icon can have.
import { isGlyph } from "../appIcon";
import type { IconArt } from "@mini/draw";
import { APP_USES, type AppUse, parseUses } from "./uses";

/** What a generated app may ask for. The model's list is only a hint; §1.7 derives the real one. */
export type AppPermission = "storage.kv" | "notify" | "net.fetch" | "model";

export interface AppHeader {
  name: string;
  description: string;
  /** A symbol's name (core/appIcon.ts `isGlyph`), or "" when the model named none: the icon is then the app's initials. */
  icon: string;
  permissions: AppPermission[];
  /**
   * What the app uses beyond its own storage and notifications (core/app/uses.ts), each with its reason. Absent when it
   * uses nothing more, which is most apps.
   */
  uses?: AppUse[];
  /** The icon Mini drew for the app (draw/iconArt.ts). Kept with each version, so Undo brings the icon back too. */
  drawn?: IconArt;
}

export interface EditBlock {
  search: string;
  replace: string;
}

/** One `@@DRAW` line of an edit: the icon or a picture of the app that Mini is to draw, and what it should show. */
export interface DrawAsk { what: string; wish: string }

export type FormatCode = "no-html" | "truncated" | "bad-header" | "no-blocks";

export type ParsedReply =
  | { kind: "full"; say?: string; header: AppHeader; html: string; fixes: string[]; useProblems?: string[] }
  | { kind: "edits"; say?: string; blocks: EditBlock[]; uses?: AppUse[]; useProblems?: string[]; name?: string; icon?: string; description?: string; style?: string; draws?: DrawAsk[] }
  | { kind: "error"; code: FormatCode; detail: string };

/** Names small models reach for that the kit spells differently. */
export const ICON_ALIASES: Readonly<Record<string, string>> = {
  calendar: "cal",
  person: "user",
  shopping: "cart",
  dollar: "money",
  house: "home",
  building: "office",
  delivery: "truck",
  package: "parcel",
  inventory: "warehouse",
  settings: "sliders",
  sparkle: "star",
  chevron: "right",
  todo: "check",
  people: "users",
};

const PERMISSIONS: readonly AppPermission[] = ["storage.kv", "notify", "net.fetch", "model"];
const NAME_MAX = 40;
/** The most a description holds, in the header and on an `@@ABOUT` line. */
export const DESCRIPTION_MAX = 120;
const SAY_MAX = 280;
const STYLE_MAX = 120;
const DRAW_MAX = 400;
const DEFAULT_NAME = "My app";

const SEARCH_LINE = /^<{5,9} ?SEARCH$/;
const DIVIDER_LINE = /^={5,9}$/;
const REPLACE_LINE = /^>{5,9} ?REPLACE$/;
const SEARCH_ANYWHERE = /^[ \t]*<{5,9} ?SEARCH[ \t]*$/m;

export function parseReply(reply: string): ParsedReply {
  let text = unfence(afterThinking(reply.replace(/\r\n?/g, "\n")));

  let say: string | undefined;
  const sayLine = /^[ \t]*@@SAY\b[ \t]*(.*)$/m.exec(text);
  if (sayLine) {
    say = capWords(sayLine[1].trim(), SAY_MAX) || undefined;
    text = text.slice(0, sayLine.index) + text.slice(sayLine.index + sayLine[0].length + 1);
  }

  // `@@USES [ … ]`: the whole list of what the app uses, sent with an edit (a full reply carries it in the header).
  let line: ReturnType<typeof parseUses> | undefined;
  const usesLine = /^[ \t]*@@USES\b[ \t]*(.*)$/m.exec(text);
  if (usesLine) {
    line = usesFromLine(usesLine[1].trim());
    text = text.slice(0, usesLine.index) + text.slice(usesLine.index + usesLine[0].length + 1);
  }

  // `@@DRAW icon: a fox`: Mini draws it (draw/draw.ts); the reply holds no shapes. It may be the whole reply.
  const draws: DrawAsk[] = [];
  text = text.replace(/^[ \t]*@@DRAW\b[ \t]*#?(icon|art-[a-z][a-z0-9-]{0,30})[ \t]*[:,-]?[ \t]*(.*)$\n?/gim, (_, what: string, wish: string) => { draws.push({ what: what.toLowerCase(), wish: cap(wish.trim(), DRAW_MAX) }); return ""; });
  const naming = namingLines(text);
  text = naming.rest;
  const named = naming.name !== undefined || naming.icon !== undefined || naming.description !== undefined || naming.style !== undefined;

  const docStart = documentStart(text);
  const search = SEARCH_ANYWHERE.exec(text);
  // A new name, icon or description can be the whole change: code changes the title and the heading itself.
  if ((search && (docStart < 0 || search.index < docStart)) || (named && docStart < 0)) {
    const parsed = search ? parseBlocks(text) : { blocks: [] };
    if ("code" in parsed) return { kind: "error", ...parsed };
    return { kind: "edits", ...(say ? { say } : {}), ...(naming.name !== undefined ? { name: naming.name } : {}), ...(naming.icon !== undefined ? { icon: naming.icon } : {}), ...(naming.description !== undefined ? { description: naming.description } : {}), ...(naming.style !== undefined ? { style: naming.style } : {}), ...(draws.length ? { draws } : {}), blocks: parsed.blocks, ...(line ? { uses: line.uses } : {}), ...(line?.problems.length ? { useProblems: line.problems } : {}) };
  }

  if (docStart < 0 && draws.length) return { kind: "edits", ...(say ? { say } : {}), draws, blocks: [] };
  if (docStart < 0) return { kind: "error", code: "no-html", detail: "The reply has no html document and no edits." };
  const end = text.toLowerCase().lastIndexOf("</html>");
  if (end < docStart) return { kind: "error", code: "truncated", detail: "The html document stops before </html>." };
  const html = text.slice(docStart, end + "</html>".length);

  const fixes: string[] = [];
  const raw = headerJson(text.slice(0, docStart), html, fixes);
  if (typeof raw === "string") return { kind: "error", code: "bad-header", detail: raw };
  const header = normaliseHeader(raw, fixes);
  // The header's own list wins; an `@@USES` line stands in when the header has none.
  const declared = raw.uses !== undefined ? parseUses(raw.uses) : (line ?? parseUses(undefined));
  const moved = movedUses(raw.permissions).filter((m) => !declared.uses.some((use) => use.id === m.id));
  const uses = moved.length ? parseUses([...declared.uses, ...moved]) : declared;
  const useProblems = [...declared.problems, ...(moved.length ? uses.problems : [])];
  if (uses.uses.length) header.uses = uses.uses;
  return { kind: "full", ...(say ? { say } : {}), header, html, fixes, ...(useProblems.length ? { useProblems } : {}) };
}

/**
 * `@@NAME New name`, `@@ICON cal`, `@@ABOUT What it is for` and `@@STYLE focus teal regular sans`: how a change renames the app, gives it
 * another icon, says anew what it is or gives it another look (look.ts writes it), since an edit never carries the header. Read only above the first edit block, so a line of the app that looks like one is
 * left alone. A name or description that is empty, or an icon nobody draws, counts as no line at all. `rest` is the reply without the lines.
 */
export function namingLines(reply: string): { name?: string; icon?: string; description?: string; style?: string; rest: string } {
  const at = SEARCH_ANYWHERE.exec(reply)?.index ?? reply.length;
  const doc = documentStart(reply);
  const end = doc >= 0 ? Math.min(at, doc) : at;
  let top = reply.slice(0, end);
  const take = (line: RegExp): string | undefined => {
    const m = line.exec(top);
    if (!m) return undefined;
    top = top.slice(0, m.index) + top.slice(m.index + m[0].length + 1);
    return m[1].trim().replace(/^["'“”`]+|["'“”`]+$/g, "").trim();
  };
  const name = capWords(take(/^[ \t]*@@NAME\b[ \t]*(.*)$/m) ?? "", NAME_MAX);
  const asked = (take(/^[ \t]*@@ICON\b[ \t]*(.*)$/m) ?? "").toLowerCase();
  const icon = Object.hasOwn(ICON_ALIASES, asked) ? ICON_ALIASES[asked] : asked;
  const description = capWords(take(/^[ \t]*@@ABOUT\b[ \t]*(.*)$/m) ?? "", DESCRIPTION_MAX);
  const style = take(/^[ \t]*@@STYLE\b[ \t]*(.*)$/m)?.slice(0, STYLE_MAX);
  return { ...(name ? { name } : {}), ...(isGlyph(icon) ? { icon } : {}), ...(description ? { description } : {}), ...(style ? { style } : {}), rest: top + reply.slice(end) };
}

/** The html document of a reply so far, or "" when it holds none (edits, or only a header). */
export function documentOf(reply: string): string {
  const start = documentStart(reply);
  const edits = SEARCH_ANYWHERE.exec(reply);
  return start < 0 || (edits && edits.index < start) ? "" : reply.slice(start);
}

/** The most of a reply's end that a continuation is looked through for. */
const OVERLAP_MAX = 8000;
/** Letters and digits enough to say that two pieces of text are the same place, not two lines that look alike. */
const OVERLAP_WORDS = 12;
const wordCount = (s: string): number => s.match(/[\p{L}\p{N}]/gu)?.length ?? 0;

/**
 * A cut-off reply and what the model sent to go on with it, as one. Models are asked for the exact next character and most give
 * it; these are the ways they miss, put right here: a fence or a "Here is the rest:" first, the last lines or the last word said
 * again, an edit block started again from its first marker, and the whole file from its start (which is then the reply, when it
 * is complete). Null when the file was started again and that one has no end either, or when nothing came.
 */
export function joinReply(cut: string, more: string): string | null {
  const have = cut.replace(/\r\n?/g, "\n");
  let next = more.replace(/\r\n?/g, "\n");
  if (/^\s*<think>/i.test(next)) next = afterThinking(next);
  next = next.replace(/^\s*```[\w-]*[ \t]*\n/, "").replace(/^\s*(?:here(?:'|’)?s?|continuing|continued|sure|the rest)\b[^\n<>{}()=;]*:[ \t]*\n/i, "");
  if (!next.trim()) return null;

  const document = documentOf(have);
  if (document) {
    // The file from its start. A page may also write a document in its own script, inside quotes: that is no new start.
    const again = /^\s*(?:@@(?:SAY|APP)\b[\s\S]{0,2000}?)?(?:<!doctype html|<html[\s>])/i.test(next) && !/["'`]\s*$/.test(have);
    if (again) {
      if (!/<\/html>/i.test(next)) return null;
      return /@@APP\b/.test(next) ? next : have.slice(0, have.length - document.length) + documentOf(next);
    }
  } else if (/^\s*<{5,9} ?SEARCH[ \t]*\n/.test(next)) {
    // A marker inside an open block is that block started again.
    const open = have.search(/^[ \t]*<{5,9} ?SEARCH[ \t]*\n(?![\s\S]*^[ \t]*>{5,9} ?REPLACE)[\s\S]*$/m);
    if (open >= 0) return have.slice(0, open) + next.trimStart();
  }

  // The repeated line may come with other spaces in front of it, so it is looked for without them too.
  for (const from of [next, next.trimStart()]) {
    for (let k = Math.min(have.length, from.length, OVERLAP_MAX); k >= 2; k -= 1) {
      if (have.endsWith(from.slice(0, k)) && samePlace(have.slice(0, have.length - k), from.slice(0, k))) return have + from.slice(k);
    }
  }
  return have + next;
}

/** Whether `text`, at the end of a reply and again at the start of what follows, was said twice, and is not code that repeats. */
function samePlace(before: string, text: string): boolean {
  // Closing tags follow each other in any page, so they say nothing.
  const said = text.replace(/<\/[\w-]+>/g, "");
  const words = wordCount(said);
  if (words >= OVERLAP_WORDS) return true;
  // The end of one line and the start of the next, both there twice.
  if (/\n.*\w.*$/.test(said)) return true;
  if (words < 3) return false;
  // A short piece counts when it is the whole last line so far, or the start of a word that was cut in two.
  const wholeLine = /(?:^|\n)[ \t]*$/.test(before);
  const cutWord = /\w$/.test(text) && !/\w$/.test(before);
  return wholeLine || cutWord;
}

/** The list on an `@@USES` line. Text that is not a JSON list is a problem the model can fix. */
function usesFromLine(text: string): ReturnType<typeof parseUses> {
  try {
    return parseUses(JSON.parse(text.replace(/[“”]/g, '"')));
  } catch {
    return { uses: [], problems: ['The @@USES line must be one JSON list on one line, like @@USES [{"id":"model","reason":"…"}].'] };
  }
}

/** Ids the model put under "permissions" that belong under "uses": read as declarations, so the missing parts are asked for. */
function movedUses(permissions: unknown): { id: string }[] {
  return Array.isArray(permissions) ? permissions.filter((p): p is string => APP_USES.some((id) => id === p) && !PERMISSIONS.some((id) => id === p)).map((id) => ({ id })) : [];
}

/** SEARCH/REPLACE blocks, read tolerantly: 5–9 marker characters, trailing spaces, CRLF. */
export function parseBlocks(text: string): { blocks: EditBlock[] } | { code: FormatCode; detail: string } {
  const blocks: EditBlock[] = [];
  let search: string[] | null = null;
  let replace: string[] | null = null;
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const marker = line.trim();
    if (search === null) {
      if (SEARCH_LINE.test(marker)) search = [];
    } else if (replace === null) {
      if (DIVIDER_LINE.test(marker)) replace = [];
      else search.push(line);
    } else if (REPLACE_LINE.test(marker)) {
      blocks.push({ search: search.join("\n"), replace: replace.join("\n") });
      search = null;
      replace = null;
    } else {
      replace.push(line);
    }
  }
  // Applying the complete blocks of a cut-off reply would leave the app half-changed.
  if (search !== null) return { code: "truncated", detail: "The last edit stops before its REPLACE marker." };
  if (blocks.length === 0) return { code: "no-blocks", detail: "The reply has no complete SEARCH/REPLACE edit." };
  return { blocks };
}

/** The reply with every SEARCH/REPLACE block (markers included) removed; CRLF becomes LF. */
export function withoutBlocks(text: string): string {
  const kept: string[] = [];
  let inBlock = false;
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const marker = line.trim();
    if (!inBlock && SEARCH_LINE.test(marker)) inBlock = true;
    else if (inBlock && REPLACE_LINE.test(marker)) inBlock = false;
    else if (!inBlock) kept.push(line);
  }
  return kept.join("\n");
}

function afterThinking(text: string): string {
  const close = text.lastIndexOf("</think>");
  return close < 0 ? text : text.slice(close + "</think>".length);
}

function unfence(text: string): string {
  return text
    .trim()
    .replace(/^```[\w-]*[ \t]*\n/, "")
    .replace(/\n```[ \t]*$/, "");
}

/** Where the html document starts: `<!doctype`, else the first `<html`. -1 if neither. */
function documentStart(text: string): number {
  const doctype = text.search(/<!doctype/i);
  return doctype >= 0 ? doctype : text.search(/<html[\s>]/i);
}

/** The header as an object, or a sentence saying why there is none. */
function headerJson(prelude: string, html: string, fixes: string[]): Record<string, unknown> | string {
  const open = /@@APP\b/.exec(prelude);
  if (!open) {
    const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
    fixes.push("Added a missing app header from the page title.");
    return { name: title ? decodeEntities(title.replace(/<[^>]*>/g, "")) : "" };
  }
  let body = prelude.slice(open.index + open[0].length);
  const close = /@@END\b/.exec(body);
  if (close) body = body.slice(0, close.index);
  else fixes.push("Added the missing @@END after the app header.");

  const json = body.slice(body.indexOf("{"), body.lastIndexOf("}") + 1);
  if (!json) return "The app header has no JSON object.";
  const first = tryJson(json);
  if (first) return first;

  let fixed = json;
  const straight = fixed.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
  if (straight !== fixed) fixes.push("Changed curly quotes in the app header to straight quotes.");
  fixed = straight;
  const noTrailing = fixed.replace(/,(\s*[}\]])/g, "$1");
  if (noTrailing !== fixed) fixes.push("Removed trailing commas from the app header.");
  return tryJson(noTrailing) ?? "The app header is not valid JSON.";
}

function tryJson(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function normaliseHeader(raw: Record<string, unknown>, fixes: string[]): AppHeader {
  const name = cap(text(raw.name).replace(/\s+/g, " "), NAME_MAX) || DEFAULT_NAME;
  const description = cap(text(raw.description), DESCRIPTION_MAX);

  const asked = text(raw.icon).toLowerCase();
  const mapped = ICON_ALIASES[asked] ?? asked;
  let icon = "";
  if (isGlyph(mapped)) icon = mapped;
  else if (asked) fixes.push(`Icon "${asked}" is not one of Mini's icons, so the app shows its initials.`);

  const permissions: AppPermission[] = [];
  for (const p of Array.isArray(raw.permissions) ? raw.permissions : []) {
    const known = PERMISSIONS.find((k) => k === p);
    if (known) {
      if (!permissions.includes(known)) permissions.push(known);
    } else {
      // The ids an app may declare as a use (core/app/uses.ts) live in "uses", not here.
      if (!APP_USES.some((id) => id === p))
        fixes.push(`Dropped the permission ${JSON.stringify(p)}: an app made here can only ask for ${PERMISSIONS.join(", ")}.`);
    }
  }
  return { name, description, icon, permissions };
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** At most `max` characters, never splitting a surrogate pair. */
function cap(value: string, max: number): string {
  const chars = Array.from(value);
  return chars.length <= max ? value : chars.slice(0, max).join("").trimEnd();
}

/** `cap`, ended at a word, with an ellipsis when something was left out: a sentence the person reads. */
function capWords(value: string, max: number): string {
  const kept = cap(value, max);
  return kept === value ? value : `${kept.replace(/\s+\S*$/, "").replace(/[\s,;:.]+$/, "")}…`;
}

function decodeEntities(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .trim();
}
