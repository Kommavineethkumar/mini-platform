// Stain (Labs, off by default; design hub moonshots.html#stain, BUILD.md queue row 1).
//
// Text the agent read from a web page keeps a mark of where it came from. When a call that leaves Mini (a message, a
// request, a form fill, a navigation) carries such text, the guard puts a "stained" flag on the call, naming the page's
// site and where the text would go. The flag says so; it blocks nothing.
//
// The table holds two kinds of spans per origin: value-like tokens (addresses, URLs, ids, long words) for an O(1) lookup,
// and whole strings, so a value the agent copies verbatim (a sentence, a subject line) is found again. Matching is exact
// after normalising (invisible characters dropped, NFKC, whitespace collapsed); email addresses are matched case-blind.
// Everything is bounded: the table keeps the newest text and forgets the oldest. Pure, no I/O.
import type { TrustStain } from "@mini/types";
import { amountFields, amountOf, amountsIn, lookupKeys, recordKeys, sameAmount } from "./stain-amount";
import { forOneQuestion } from "./one-question";
import type { ModelMessage, RiskClass, Run } from "./types";

/** The shortest span that counts as a stained value: shorter text is too likely to appear anywhere. */
export const MIN_SPAN = 12;
/** Email addresses count from this length: a recipient is the value that matters most. */
export const MIN_ADDRESS = 6;
/** Distinct value-like tokens the table keeps. */
export const MAX_TOKENS = 20_000;
/** Characters of whole strings the table keeps (for verbatim copies). */
export const MAX_TEXT_CHARS = 400_000;
/** Characters read from one result. */
const MAX_RECORD_CHARS = 200_000;
/** Outgoing strings longer than this are not checked as a whole (their tokens still are). */
const MAX_WHOLE_CHECK = 4_000;

export interface StainMatch {
  /** Where the text came from (a site host). */
  origin: string;
  /** The stained value as it appears in the call (normalised, at most 80 characters). */
  value: string;
  /** Where in the call's input it sits (`to`, `body`, `recipients.0`). */
  field: string;
  /**
   * The page text around the value, as the agent read it (for Vouch: the person finds the exact text in its source and
   * ticks it, moonshots.html#stain). Left out when the table no longer holds that text. Shown on the Agent's own card only,
   * never sent to the host.
   */
  page?: StainSource;
  /**
   * The app the value passed through on its way here, when it is a value the agent copied from a page into one of Mini's own
   * apps earlier (a note) and this task read back from there (./stain-carry.ts): "Notes". Words for the card only.
   */
  via?: string;
}

/** A short piece of page text with the stained value in it: `before` + `text` + `after`, each normalised. */
export interface StainSource {
  /** Words before the value ("… " first when cut). */
  before: string;
  /** The value as the page wrote it (an address may differ in case from the call's). */
  text: string;
  /** Words after the value (" …" last when cut). */
  after: string;
}

/** Whole carried values a table keeps for verbatim matching (./stain-carry.ts). */
const MAX_CARRIED_TEXTS = 2_000;

/** Characters of page text kept on each side of a value for its source. */
export const SOURCE_SIDE = 90;

/** The flag a call gets when it would send stained text. Plain words in `text`; the rest is for a card that shows more. */
export interface StainFlag {
  flag: "stained";
  /** The sites the text came from (hosts only), at most 3. */
  from: string[];
  /** Where it would go, in words: a site host, a recipient, or an app. */
  to: string;
  /** "Has text from example.com that would be sent to mail.google.com." */
  text: string;
  /** The input fields that hold stained text, at most 5. */
  fields: string[];
  /** The stained values as they appear in the call, at most 3, each at most 80 characters. */
  values: string[];
  /** Each stained value with its own origin and field, at most 5 (for the wash on the Agent's card, ./stain-wash.ts). */
  items?: StainMatch[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const INVISIBLE = /­|͏|؜|ᅟ|ᅠ|឴|឵|᠎|[​-‏]|[‪-‮]|[⁠-⁯]|ㅤ|[︀-️]|﻿|ﾠ/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const SPLIT = /[\s<>"'`()[\]{},;|]+/;
const TRIM = /^[.:!?*#]+|[.:!?*,]+$/g;

/** Whether text holds an email address (the shared global pattern is left as it was found). */
function hasAddress(text: string): boolean {
  EMAIL.lastIndex = 0;
  const yes = EMAIL.test(text);
  EMAIL.lastIndex = 0;
  return yes;
}

/** Text as the matcher sees it: invisible characters gone, compatibility forms folded, whitespace collapsed. */
export function normalizeStain(text: string): string {
  let t = String(text ?? "").replace(INVISIBLE, "");
  try {
    t = t.normalize("NFKC");
  } catch {
    /* keep as is */
  }
  return t.replace(/\s+/g, " ").trim();
}

/** The value-like tokens of normalised text: email addresses (lower-cased) and tokens of at least MIN_SPAN characters. */
export function stainTokens(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(EMAIL)) if (m[0].length >= MIN_ADDRESS) out.add(m[0].toLowerCase());
  for (const raw of text.split(SPLIT)) {
    const t = raw.replace(TRIM, "");
    if (t.length >= MIN_SPAN) out.add(t.includes("@") && EMAIL.test(t) ? t.toLowerCase() : t);
    EMAIL.lastIndex = 0;
  }
  return [...out];
}

/** Every string in a value with its path, bounded in depth and count. Keys the Browser uses for bookkeeping are skipped. */
function stringsWithPaths(v: unknown, out: [string, string][], path = "", depth = 0): void {
  if (out.length >= 400 || depth > 6) return;
  if (typeof v === "string") out.push([path, v]);
  else if (Array.isArray(v)) {
    v.slice(0, 200).forEach((x, i) => {
      stringsWithPaths(x, out, path ? `${path}.${i}` : String(i), depth + 1);
    });
  }
  else if (isRecord(v)) {
    for (const [k, x] of Object.entries(v)) if (k !== "untrusted" && k !== "injection") stringsWithPaths(x, out, path ? `${path}.${k}` : k, depth + 1);
  }
}

const short = (s: string) => (s.length > 80 ? `${s.slice(0, 79)}…` : s);
const isUrl = (s: string) => /^https?:\/\//i.test(s);

function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

/** The origin as a host: the Browser sends a host, a search sends an action name, a fetch may send a URL. */
function originOf(source: string): string {
  const s = String(source ?? "").trim();
  return (isUrl(s) ? hostOf(s) : s.replace(/^www\./, "").toLowerCase()) || "a web page";
}

/** The source that Articles gives rows from several sites (apps/articles/src/core/look.ts `FROM_ARTICLES`). */
const MANY_SITES = "Articles";

export interface FindOptions {
  /**
   * A URL that is itself stained text is a link the page offered: following it carries nothing from anywhere else, so it
   * is not a match (for navigation). Its parts are still checked when the URL as a whole is not from a page.
   */
  linksOk?: boolean;
}

/** The stained text of one task: what the agent read from web pages, with the site each piece came from. */
export class StainTable {
  private tokens = new Map<string, string>();
  private texts: { origin: string; text: string }[] = [];
  private textChars = 0;
  /** For a token kept only because a value came back from one of Mini's own apps: that app (./stain-carry.ts). */
  private vias = new Map<string, string>();
  /** Whole values that came back that way, for a verbatim copy inside longer text. Never a value's page source. */
  private carried: { origin: string; text: string; via: string }[] = [];

  /** Distinct value-like tokens held. */
  get size(): number {
    return this.tokens.size;
  }

  /** Remember the text of a web result (any shape: a string, or an object whose strings are page content). Returns the spans added. */
  record(source: string, content: unknown): number {
    // Rows from many sites in one answer: each row is its own site's words, so a value copied from one names that site.
    if (source === MANY_SITES && isRecord(content) && Array.isArray(content.items)) {
      const { items, ...rest } = content;
      return items.reduce((n: number, row) => n + this.record((isRecord(row) && typeof row.url === "string" && hostOf(row.url)) || "a web page", row), this.record("a web page", rest));
    }
    const origin = originOf(source);
    const strings: [string, string][] = [];
    stringsWithPaths(content, strings);
    let budget = MAX_RECORD_CHARS;
    let added = 0;
    for (const [, raw] of strings) {
      if (budget <= 0) break;
      const t = normalizeStain(raw.length > budget ? raw.slice(0, budget) : raw);
      budget -= t.length;
      // Amounts ("€22", "22.00 EUR") are values too, however short (./stain-amount.ts).
      const amounts = amountsIn(t);
      for (const a of amounts) {
        for (const key of recordKeys(a)) {
          // A page read in this task itself shows it: no longer only a value that came back through an app.
          this.vias.delete(key);
          if (this.tokens.has(key)) continue;
          this.tokens.set(key, origin);
          added++;
        }
      }
      if (t.length < MIN_ADDRESS && !amounts.length) continue;
      for (const tok of stainTokens(t)) {
        this.vias.delete(tok);
        if (this.tokens.has(tok)) continue;
        this.tokens.set(tok, origin);
        added++;
      }
      // Strings of MIN_SPAN and up are kept whole (for verbatim copies and a value's source); a shorter one only when it
      // holds an address, so the address can still be shown in its page text for Vouch.
      if (t.length >= MIN_SPAN || hasAddress(t) || amounts.length) {
        this.texts.push({ origin, text: t });
        this.textChars += t.length;
        added++;
      }
    }
    this.forgetOldest();
    return added;
  }

  /**
   * Remember a value the agent copied from a page into one of Mini's own apps earlier, now read back from there (`via`, the
   * app: "Notes"). It keeps its page's site. Only the value itself is kept, never the app's text around it, so it has no page
   * source and offers no Vouch. A token this task already holds from a page itself is left as it is. Returns the spans added.
   */
  recordCarried(source: string, value: string, via: string): number {
    const origin = originOf(source);
    const t = normalizeStain(value);
    const amounts = amountsIn(t);
    if (!t || (t.length < MIN_ADDRESS && !amounts.length)) return 0;
    const keys = new Set<string>(stainTokens(t));
    for (const a of amounts) for (const k of recordKeys(a)) keys.add(k);
    if (t.length >= MIN_ADDRESS && t.length <= MAX_WHOLE_CHECK) keys.add(hasAddress(t) && !/\s/.test(t) ? t.toLowerCase() : t);
    let added = 0;
    for (const k of keys) {
      if (this.tokens.has(k)) continue;
      this.tokens.set(k, origin);
      this.vias.set(k, via);
      added++;
    }
    if (t.length >= MIN_SPAN && t.length <= MAX_WHOLE_CHECK && !this.carried.some((c) => c.text === t && c.origin === origin)) {
      this.carried.push({ origin, text: t, via });
      if (this.carried.length > MAX_CARRIED_TEXTS) this.carried.shift();
      added++;
    }
    this.forgetOldest();
    return added;
  }

  /** Forget the oldest first. */
  private forgetOldest(): void {
    while (this.tokens.size > MAX_TOKENS) {
      const k = this.tokens.keys().next().value as string;
      this.tokens.delete(k);
      this.vias.delete(k);
    }
    while (this.textChars > MAX_TEXT_CHARS) {
      const gone = this.texts.shift();
      if (!gone) break;
      this.textChars -= gone.text.length;
    }
  }

  /**
   * Where a normalised value came from, if it is stained: a known token, or (MIN_SPAN and up) a verbatim part of page text,
   * with the app it came back through when it is a carried value.
   */
  private hitOf(n: string): { origin: string; via?: string } | undefined {
    const key = this.tokens.has(n) ? n : n.includes("@") && this.tokens.has(n.toLowerCase()) ? n.toLowerCase() : undefined;
    const tok = key === undefined ? undefined : this.tokens.get(key);
    if (key !== undefined && tok) {
      const via = this.vias.get(key);
      return via ? { origin: tok, via } : { origin: tok };
    }
    if (n.length < MIN_SPAN || n.length > MAX_WHOLE_CHECK) return undefined;
    for (const t of this.texts) if (t.text.includes(n)) return { origin: t.origin };
    for (const c of this.carried) if (c.text.includes(n)) return { origin: c.origin, via: c.via };
    return undefined;
  }

  /**
   * The page text around a stained value, newest page first, from the same origin: undefined when the table no longer holds
   * it (the oldest text is forgotten first), or for a value cut short on the card. An address is found case-blind.
   */
  sourceOf(value: string, origin: string): StainSource | undefined {
    const n = normalizeStain(value);
    // An amount is found by what it says: the page may have written "€22" where the call says "22 EUR". A bare number (an
    // amount field's) is looked for as text first, so a long number token keeps its own source.
    const money = amountOf(n, true);
    if (money?.cur) return this.amountSource(money, origin);
    const asText = this.textSource(n, origin);
    return asText ?? (money ? this.amountSource(money, origin) : undefined);
  }

  /** The page text around an amount the same as `money`, newest page first, from the same origin. */
  private amountSource(money: Parameters<typeof sameAmount>[0], origin: string): StainSource | undefined {
    for (let i = this.texts.length - 1; i >= 0; i--) {
      const t = this.texts[i];
      if (!t || t.origin !== origin) continue;
      const a = amountsIn(t.text).find((x) => sameAmount(x, money));
      if (a) return sourceAround(t.text, a.at, a.len);
    }
    return undefined;
  }

  /** The page text around a value found verbatim (an address case-blind). */
  private textSource(n: string, origin: string): StainSource | undefined {
    if (n.length < MIN_ADDRESS || n.length > MAX_WHOLE_CHECK || n.endsWith("…")) return undefined;
    const blind = n.includes("@");
    const want = blind ? n.toLowerCase() : n;
    for (let i = this.texts.length - 1; i >= 0; i--) {
      const t = this.texts[i];
      if (!t || t.origin !== origin) continue;
      const hay = blind ? t.text.toLowerCase() : t.text;
      const at = hay.indexOf(want);
      // Lower-casing can change a string's length; only take a hit that lines up with the page's own text.
      if (at < 0 || (blind && t.text.slice(at, at + n.length).toLowerCase() !== want)) continue;
      return sourceAround(t.text, at, n.length);
    }
    return undefined;
  }

  /** The origin of an amount, if a page showed the same amount (./stain-amount.ts). */
  private originOfAmount(a: Parameters<typeof lookupKeys>[0]): { origin: string; via?: string } | undefined {
    for (const key of lookupKeys(a)) {
      const o = this.tokens.get(key);
      const via = this.vias.get(key);
      if (o) return via ? { origin: o, via } : { origin: o };
    }
    return undefined;
  }

  /** Stained values inside a call's input. At most one match per field and value, at most 20 in all. */
  find(input: unknown, opts: FindOptions = {}): StainMatch[] {
    if (!this.tokens.size && !this.texts.length) return [];
    const strings: [string, string][] = [];
    stringsWithPaths(input, strings);
    const out: StainMatch[] = [];
    const seen = new Set<string>();
    const hit = (field: string, value: string, from: { origin: string; via?: string }) => {
      const k = `${field}\n${value}`;
      if (seen.has(k) || out.length >= 20) return;
      seen.add(k);
      out.push({ origin: from.origin, value: short(value), field: field || "input", ...(from.via ? { via: from.via } : {}) });
    };
    const check = (field: string, n: string, depth: number): void => {
      const whole = n.length < MIN_ADDRESS ? undefined : this.hitOf(n);
      // A stained URL under `linksOk` is a link the page offered: no match, and nothing inside it to check.
      if (whole) {
        if (!(opts.linksOk && isUrl(n))) hit(field, n, whole);
        return;
      }
      // An amount a page showed, however short, as the call writes it.
      if (!isUrl(n)) {
        for (const a of amountsIn(n)) {
          const o = this.originOfAmount(a);
          if (o) hit(field, n.slice(a.at, a.at + a.len), o);
        }
      }
      if (n.length < MIN_ADDRESS) return;
      for (const tok of stainTokens(n)) {
        if (isUrl(tok)) {
          const o = this.hitOf(tok);
          if (o) {
            if (!opts.linksOk) hit(field, tok, o);
            continue;
          }
          // A URL that is not from a page can still carry page text in its path, query or fragment.
          if (depth < 1) for (const part of urlParts(tok)) check(field, part, depth + 1);
          continue;
        }
        if (tok === n) continue;
        const o = this.hitOf(tok);
        if (o) hit(field, tok, o);
      }
    };
    for (const [field, raw] of strings) {
      const n = normalizeStain(raw.length > 20_000 ? raw.slice(0, 20_000) : raw);
      check(field, n, 0);
      if (out.length >= 20) break;
    }
    // A bare number in an amount field (`amount: 22`, with `currency: "EUR"` beside it or not) is an amount too.
    for (const f of amountFields(input)) {
      const o = this.originOfAmount(f.amount);
      if (o) hit(f.field, f.value, o);
    }
    return out;
  }
}

// ---------------------------------------------------------------- page text the model still sees from earlier turns
//
// The table lives with a task, but the model's history does not: a follow-up message in the same chat, or a run resumed
// after a reload, starts a new table while the model can still read the pages of earlier turns and copy from them. So a
// new task first reads the page text that is still in its chat's history, as Mini wrapped it for the model
// (`wrapUntrusted` in ./guard.ts), and keeps it with its site. This only marks more text, never less: text Mini can't
// place stays as it was.

/**
 * Characters of tool results a new task reads back from the history, newest first: more than a model's context holds, so
 * nothing the model can still see is left out, while a very long chat costs a bounded read.
 */
export const MAX_HISTORY_CHARS = 2_000_000;

/** A web result as the model read it: `<untrusted source="…" action="…">`, Mini's notice, `---`, the page's text. */
const BLOCK = /<untrusted source="([^"]*)"[^>\n]*>\n([\s\S]*?)\n<\/untrusted>/g;
const JSON_ESCAPE: Record<string, string> = { n: "\n", r: "\r", t: "\t", '"': '"', "\\": "\\", "/": "/" };

/** The page text of a block body: after Mini's notice line, parsed back from JSON where it still parses. */
function blockContent(body: string): unknown {
  const cut = body.indexOf("\n---\n");
  const text = cut >= 0 ? body.slice(cut + 5) : body;
  if (/^\s*[[{"]/.test(text)) {
    try {
      const v: unknown = JSON.parse(text);
      if (typeof v === "string" || isRecord(v) || Array.isArray(v)) return v;
    } catch {
      /* a shortened result: read it as text below */
    }
  }
  // JSON cut short for the model still has its escapes: undo the common ones so a copied sentence matches again.
  return text.replace(/\\u([0-9a-fA-F]{4})/g, (_m, h: string) => String.fromCharCode(Number.parseInt(h, 16))).replace(/\\(["\\/nrt])/g, (_m, c: string) => JSON_ESCAPE[c] ?? c);
}

/** The web results inside a model-visible text, each with its site. Only Mini's own outer blocks: a page can't close one early. */
export function untrustedBlocks(text: string): { source: string; content: unknown }[] {
  const out: { source: string; content: unknown }[] = [];
  for (const m of String(text ?? "").matchAll(BLOCK)) out.push({ source: m[1] ?? "", content: blockContent(m[2] ?? "") });
  return out;
}

/** The texts of the tool results in a history (where Mini puts web results), oldest first. */
export function toolResultTexts(history: readonly ModelMessage[]): string[] {
  const out: string[] = [];
  for (const msg of history ?? []) {
    if (msg?.role !== "user" || !Array.isArray(msg.content)) continue;
    for (const b of msg.content) {
      if (b?.type !== "tool_result") continue;
      if (typeof b.content === "string") out.push(b.content);
      else if (Array.isArray(b.content)) for (const c of b.content) if (c?.type === "text" && typeof c.text === "string") out.push(c.text);
    }
  }
  return out;
}

/**
 * Read the page text still in a chat's history into the table, with the site each came from, so a value the model copies
 * from an earlier turn is found as it would be in the turn that read it. Newest text first up to MAX_HISTORY_CHARS, recorded
 * oldest first (the table forgets the oldest). Returns the spans added.
 */
export function recordHistory(table: StainTable, history: readonly ModelMessage[]): number {
  const texts = toolResultTexts(history).filter((t) => t.includes("<untrusted "));
  const picked: string[] = [];
  let chars = 0;
  for (let i = texts.length - 1; i >= 0 && chars < MAX_HISTORY_CHARS; i--) {
    const t = texts[i];
    if (t === undefined) continue;
    picked.unshift(t);
    chars += t.length;
  }
  let added = 0;
  for (const t of picked) for (const b of untrustedBlocks(t)) added += table.record(b.source, b.content);
  return added;
}

/**
 * What runs found for one question only (one-question.ts) leaves the history when the run ends, and the Agent's answer stays. Its
 * steps on this device still say what was found and whose words it was, so a value the answer took from there is still known.
 */
export function recordFound(table: StainTable, runs: Iterable<Pick<Run, "steps"> | undefined>): number {
  let added = 0;
  for (const r of runs) for (const s of r?.steps ?? []) if (s.foundFrom && forOneQuestion(s)) added += table.record(s.foundFrom, s.output);
  return added;
}

/** `SOURCE_SIDE` characters of text on each side of `text[at, at + len)`, cut at a space where there is one. */
function sourceAround(text: string, at: number, len: number): StainSource {
  let start = Math.max(0, at - SOURCE_SIDE);
  let end = Math.min(text.length, at + len + SOURCE_SIDE);
  if (start > 0) {
    const sp = text.indexOf(" ", start);
    start = sp >= 0 && sp < at ? sp + 1 : at;
  }
  if (end < text.length) {
    const sp = text.lastIndexOf(" ", end);
    end = Math.max(sp, at + len);
  }
  const before = text.slice(start, at);
  const after = text.slice(at + len, end);
  return { before: start > 0 ? `… ${before}` : before, text: text.slice(at, at + len), after: end < text.length ? `${after} …` : after };
}

/** The decoded parts of a URL that can carry a value: path segments, query values and the fragment. */
export function urlParts(url: string): string[] {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return [];
  }
  const dec = (s: string) => {
    try {
      return decodeURIComponent(s.replace(/\+/g, " "));
    } catch {
      return s;
    }
  };
  const parts = u.pathname.split("/").filter(Boolean).map(dec);
  for (const [, v] of u.searchParams) parts.push(v);
  if (u.hash.length > 1) parts.push(dec(u.hash.slice(1)));
  return parts.map(normalizeStain).filter((p) => p.length >= MIN_ADDRESS).slice(0, 40);
}

// ---------------------------------------------------------------- which calls send, and where

/** Actions that go to the web by themselves (a request, a fetch); a search is left out (its query goes to a search provider). */
const REQUEST_ACTION = /^(web|net|http|fetch|webhook)\./;

/**
 * Does this call send what it carries out of Mini? Navigation and a web search (the address or the words may carry text), anything classed as sending or as
 * a change outside Mini (messages, posts, browser fills and clicks, MCP tools), and a request to an http(s) address.
 */
export function sendsOut(actionId: string, risk: RiskClass | undefined, input: unknown): boolean {
  if (/^browser\.(navigate|search)\./.test(actionId)) return true;
  if (risk === "send_publish" || risk === "write_external") return true;
  const url = isRecord(input) ? input.url ?? input.endpoint : undefined;
  return REQUEST_ACTION.test(actionId) && typeof url === "string" && isUrl(url);
}

/** Where the call would send it, in words, and whether that is a site (text going back to the site it came from is no flag). */
export function destinationOf(actionId: string, input: unknown, currentHost?: string): { to: string; site?: string } {
  const i = isRecord(input) ? input : {};
  const url = typeof i.url === "string" ? i.url : typeof i.endpoint === "string" ? i.endpoint : "";
  if (/^browser\.navigate\./.test(actionId) && hostOf(url)) return { to: hostOf(url), site: hostOf(url) };
  // A search sends its words to the person's search site, never back to the page they came from: no same-site exemption.
  if (/^browser\.search\./.test(actionId)) return { to: "a search site" };
  if (/^browser\./.test(actionId) && currentHost) return { to: currentHost, site: currentHost.toLowerCase() };
  const rawTo = i.to ?? i.recipients ?? i.recipient ?? i.email;
  const to = (Array.isArray(rawTo) ? rawTo : [rawTo])
    .map((x) => (typeof x === "string" ? x : isRecord(x) && typeof x.email === "string" ? x.email : isRecord(x) && typeof x.address === "string" ? x.address : ""))
    .filter(Boolean);
  if (to.length) return { to: to.length > 1 ? `${to[0]} and ${to.length - 1} more` : to[0] };
  if (hostOf(url)) return { to: hostOf(url), site: hostOf(url) };
  const app = actionId.split(".")[0] || "";
  if (app === "browser" || !app) return { to: "a web page" };
  return { to: app === "mcp" ? "an outside tool" : app.charAt(0).toUpperCase() + app.slice(1) };
}

const listOf = (xs: string[]) => (xs.length <= 1 ? xs[0] ?? "a web page" : xs.length === 2 ? `${xs[0]} and ${xs[1]}` : `${xs[0]}, ${xs[1]} and others`);

/** The flag's sentence: "Has text from example.com that would be sent to mail.google.com." */
export function stainSentence(from: string[], to: string): string {
  return `Has text from ${listOf(from)} that would be sent to ${to}.`;
}

/**
 * The stained flag for a call, or undefined: the call must send out of Mini and carry stained text that is not going
 * back to the site it came from.
 */
export function stainFlag(table: StainTable, actionId: string, input: unknown, risk: RiskClass | undefined, currentHost?: string): StainFlag | undefined {
  if (!sendsOut(actionId, risk, input)) return undefined;
  const dest = destinationOf(actionId, input, currentHost);
  const matches = table.find(input, { linksOk: /^browser\.navigate\./.test(actionId) }).filter((m) => !dest.site || m.origin !== dest.site);
  if (!matches.length) return undefined;
  const from = [...new Set(matches.map((m) => m.origin))];
  return {
    flag: "stained",
    from: from.slice(0, 3),
    to: dest.to,
    text: stainSentence(from, dest.to),
    fields: [...new Set(matches.map((m) => m.field))].slice(0, 5),
    values: [...new Set(matches.map((m) => m.value))].slice(0, 3),
    items: matches.filter((m, i) => matches.findIndex((x) => x.value === m.value) === i).slice(0, 5).map((m) => {
      const page = table.sourceOf(m.value, m.origin);
      return page ? { ...m, page } : m;
    }),
  };
}

// ---------------------------------------------------------------- what the host is told (TRUST-HOST.md Part 2)

/** The most sites the host takes in `stain.from` (`MAX_STAIN_FROM` in crates/mini-contract/src/card.rs). */
export const MAX_WIRE_FROM = 8;

const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const LOWER_HOST = new RegExp(`^(?=.{1,253}$)${LABEL}(?:\\.${LABEL})*$`);

/** A lower-case host as the host's `is_lower_host` reads it: letters, digits, `-` and `.`, no empty label, at most 253 characters. */
export function isLowerHost(s: string): boolean {
  return LOWER_HOST.test(s);
}

/** A site as the host takes it: lower-cased, without a port or a trailing dot; undefined when it is not a host name. */
function wireHost(s: string): string | undefined {
  const h = s.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  return isLowerHost(h) ? h : undefined;
}

/**
 * The `stain` the Agent puts on `actions.invoke` for a stained call: `{ from, to? }`, in exactly the shape the host accepts
 * (`Stain::parse`: 1 to 8 lower-case hosts, `to` a lower-case host). `from` keeps only the origins that are site hosts; `to`
 * is the destination site, or the domain of a single recipient address, and is left out otherwise (the host then says
 * "another site"). Undefined when no origin is a host: the host would refuse the call, so the caller asks another way.
 */
export function stainForHost(flag: StainFlag): TrustStain | undefined {
  const from = [...new Set(flag.from.map(wireHost).filter((h): h is string => !!h))].slice(0, MAX_WIRE_FROM);
  if (!from.length) return undefined;
  const raw = flag.to.trim();
  // A site comes as a host already; a recipient as one address (several read "a@x and 2 more", and then no single site is right).
  const at = /^[^\s@]+@([^\s@]+)$/.exec(raw);
  const to = at ? wireHost(at[1]!) : raw === raw.toLowerCase() ? wireHost(raw) : undefined;
  return to ? { from, to } : { from };
}
