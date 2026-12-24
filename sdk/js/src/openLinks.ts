// Open links together (`open.links`, CONTRACT § 3.8; docs/design/open-links.md): an app hands the Browser several web links at once,
// with the way back to where they came from, and the Browser opens them as one tab group.
//
//   const links = webLinksIn(note.text);
//   if (links.length >= 2) await openLinks(mini, { title: note.title, links, back: { view: "main", params: { noteId: note.id } } });
//
// What crosses is what the person can already see in the sending app: a title, the addresses as they wrote them and the words on
// them. `parseOpenLinks` is the receiver's boundary: the data comes from another app, so only its known fields are read, each is
// checked and cut, and it never throws.
import type { IntentBack, IntentResult } from "@mini/types";
import { parseIntentBack, type MiniIntents } from "./intents";
import { isRecord } from "./protocol";

export const OPEN_LINKS_INTENT = "open.links";
/** The most links that open at once. */
export const OPEN_LINKS_MAX = 20;
/** The most links `webLinksIn` lists and `parseOpenLinks` looks at, so a huge text or a hostile sender costs little. */
export const OPEN_LINKS_READ_MAX = 200;
const URL_MAX = 8192, LINK_TITLE_MAX = 200, TITLE_MAX = 120, TEXT_MAX = 1024 * 1024;

export interface OpenLink { url: string; /** The words on the link, when they say more than its address. */ title?: string }
export interface OpenLinksData { title: string; links: OpenLink[]; back?: IntentBack }
/** What a receiver gets out of `open.links`. `left`: how many more links there were than open at once. */
export interface OpenLinksAsk extends OpenLinksData { left: number }

/** One line of plain words, cut to `max` characters and never in the middle of one. Anything that is not text is "". */
const words = (v: unknown, max: number): string => {
  if (typeof v !== "string") return "";
  const one = Array.from(v.slice(0, max * 8).replace(/[\p{Cc}\s]+/gu, " ").trim());
  return (one.length > max ? `${one.slice(0, max - 1).join("").trimEnd()}…` : one.join(""));
};

/** The address when a tab may open it: http or https, no user name or password, nothing hidden in it. Exactly as it was written. */
function webAddress(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const url = raw.trim();
  if (url.length > URL_MAX || !/^https?:\/\//i.test(url) || /[\s\p{Cc}]/u.test(url)) return null;
  try {
    const u = new URL(url);
    return (u.protocol === "https:" || u.protocol === "http:") && u.hostname && !u.username && !u.password ? url : null;
  } catch { return null; }
}

/**
 * Which page an address is, to list each once: the scheme, a leading `www.` and a closing slash make no difference; the query and the
 * fragment do. The same rule as the Browser's bookmarks (apps/browser/src/core/bookmarks.ts `bookmarkUrlKey`).
 */
export function openLinkKey(url: string): string {
  try {
    const u = new URL(url), host = u.host.toLowerCase();
    return `${host.startsWith("www.") ? host.slice(4) : host}${u.pathname.endsWith("/") ? u.pathname.slice(0, -1) : u.pathname}${u.search}${u.hash.length > 1 ? u.hash : ""}`;
  } catch { return url; }
}

/** Collects links in order, each page once. A later mention may bring the words the first one lacked. */
function collector() {
  const by = new Map<string, OpenLink>();
  return {
    by,
    add(raw: unknown, title: unknown): void {
      const url = webAddress(raw);
      if (!url) return;
      const key = openLinkKey(url), said = words(title, LINK_TITLE_MAX), more = said && said !== url ? said : "";
      const had = by.get(key);
      if (!had) by.set(key, { url, ...(more ? { title: more } : {}) });
      else if (more && !had.title) had.title = more;
    },
  };
}

/** Read the data of a received `open.links`, or null when it holds no link a tab may open. Never throws. */
export function parseOpenLinks(data: unknown): OpenLinksAsk | null {
  if (!isRecord(data) || !Array.isArray(data.links)) return null;
  const found = collector();
  for (const l of data.links.slice(0, OPEN_LINKS_READ_MAX) as unknown[]) if (isRecord(l)) found.add(l.url, l.title);
  const links = [...found.by.values()];
  if (!links.length) return null;
  const back = parseIntentBack(data.back);
  return { title: words(data.title, TITLE_MAX), links: links.slice(0, OPEN_LINKS_MAX), left: Math.max(0, links.length - OPEN_LINKS_MAX), ...(back ? { back } : {}) };
}

const TAIL = /[.,;:!?'"]$/;
/** A bare address without the punctuation that ends its sentence, the mark that wraps it (`**`, `_`, `~~`) or a `)` it never opened. */
function trimTail(url: string, before: string): string {
  const wrap = /(?:\*{1,2}|_{1,2}|~~)$/.exec(before)?.[0] ?? "";
  let extra = 0;
  for (const c of url) { if (c === ")") extra++; else if (c === "(") extra--; }
  let end = url.length;
  for (;;) {
    const c = url.charAt(end - 1);
    if (wrap && url.slice(0, end).endsWith(wrap)) end -= wrap.length;
    else if (TAIL.test(c)) end--;
    else if (c === ")" && extra > 0) { end--; extra--; }
    else return url.slice(0, end);
  }
}

/** Code: a fence's lines, and a span between equal runs of backticks. A picture is not a link either. */
const SPAN = /(?<!`)(`{1,8})(?!`)([^\n]{0,4000}?)(?<!`)\1(?!`)/g;
/** 1: `!` of a picture, 2: the words, 3: the address (in angle brackets it may hold spaces no web address has), balanced one level; 4: a bare address. */
const LINK = /(!?)\[((?:[^\]\\\n]|\\.){0,1000})\]\(\s{0,3}(<[^>\n]{1,8192}>|(?:[^()\s]|\([^()\s]*\)){1,8192})(?:\s{1,3}(?:"[^"\n]{0,500}"|'[^'\n]{0,500}'))?\s{0,3}\)|(https?:\/\/[^\s<>"`\]]{1,8192})/gi;

/** `text` with its code blocks and code spans blanked, so nothing in them is taken for a link. */
function withoutCode(text: string): string {
  let fence = "";
  return text.split("\n").map((line) => {
    const mark = /^ {0,3}(?:> ?)*(?:[-*+] |\d{1,9}[.)] )?\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) { if (mark?.[1]?.startsWith(fence) && !mark[2]?.trim()) fence = ""; return ""; }
    if (mark?.[1] && !(mark[1].startsWith("`") && mark[2]?.includes("`"))) { fence = mark[1]; return ""; }
    return line.replace(SPAN, " ");
  }).join("\n");
}

/** The words on a Markdown link without the marks around them. */
const plain = (label: string): string => label.replace(/\\(.)/g, "$1").replace(/(\*{1,3}|_{2,3}|~~|`)(.+?)\1/g, "$2");

/**
 * The web links in Markdown or plain text, in the order written, each page once, at most `OPEN_LINKS_READ_MAX`. `[words](address)`
 * keeps its words. Pictures and code are left out, and so is an address with a user name or password. Addresses come back exactly
 * as they were written. Pure, never throws.
 */
export function webLinksIn(text: unknown): OpenLink[] {
  if (typeof text !== "string" || !/https?:\/\//i.test(text)) return [];
  const read = withoutCode(text.slice(0, TEXT_MAX)), found = collector();
  for (const m of read.matchAll(LINK)) {
    if (found.by.size >= OPEN_LINKS_READ_MAX) break;
    const at = m.index ?? 0;
    if (m[4] !== undefined) found.add(trimTail(m[4], read.slice(Math.max(0, at - 2), at)), undefined);
    else if (!m[1]) found.add((m[3] ?? "").replace(/^<(.*)>$/, "$1"), plain(m[2] ?? ""));
  }
  return [...found.by.values()];
}

/**
 * Have the Browser open these links together. `back` is the view params that open the thing they came from again in this app; without
 * it the group has no way back. Sends at most `OPEN_LINKS_READ_MAX` links: the Browser opens the first `OPEN_LINKS_MAX` and says how many it
 * left out. The Browser and the shell say what happened, so a sender only has to act on a rejected promise.
 */
export function openLinks(m: { intents: Pick<MiniIntents, "send"> }, ask: OpenLinksData): Promise<IntentResult> {
  const back = parseIntentBack(ask.back);
  return m.intents.send({
    intent: OPEN_LINKS_INTENT,
    data: {
      title: words(ask.title, TITLE_MAX),
      links: ask.links.slice(0, OPEN_LINKS_READ_MAX).map((l) => ({ url: l.url, ...(l.title ? { title: words(l.title, LINK_TITLE_MAX) } : {}) })),
      ...(back ? { back } : {}),
    },
  });
}

/** "Open 8 links together": the words of the button, the same in every app. */
export const openLinksLabel = (n: number): string => `Open ${n} links together`;
