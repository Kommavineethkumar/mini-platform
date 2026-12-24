// Keep what you type (Labs, `labsTyped`; docs/design/typed.md): the rules. Pure. Which boxes may be kept, what is kept of each and for
// how long, and which box on a page is the one the words came from. Page words are only ever compared here.
import { kindOf, plainWords } from "./detailsFields";

/** The person has typed about this much in a box before anything of it is kept. */
export const MIN_TYPED = 30;
export const MAX_TEXT = 50_000;
/** At most this many boxes in all, this many from one site, and this much text; the oldest go first. */
export const MAX_KEPT = 150, MAX_PER_SITE = 25, MAX_CHARS = 1_000_000;
export const KEEP_MS = 14 * 24 * 60 * 60_000;
/** After it was sent, or the person took it out themselves. */
export const ENDED_MS = 60 * 60_000;

/** How a field is marked: never what is in it. */
export interface Peer { type: string; auto: string; name: string; id: string; label: string; hint: string }
export interface BoxMarks extends Peer { tag: "textarea" | "input" | "rich"; mode: string; role: string; /** Which one of its kind on the page. */ nth: number }
export interface PageBox extends BoxMarks { i: number; /** How much is in it now. */ len: number }

/** What is kept of one box, apart from the words. */
export interface KeptMeta {
  id: string;
  url: string;
  title: string;
  box: Pick<BoxMarks, "tag" | "name" | "id" | "label" | "hint" | "nth">;
  /** Typed in last. */
  at: number;
  len: number;
  /** The words were longer than Mini keeps. */
  long?: true;
  /** A number made of how the words begin, to see whether a page shows them already. */
  sum?: number;
  /** It was sent, or the person took it out: it goes an hour later. */
  end?: { how: "sent" | "cleared"; at: number };
  /** Not offered by itself again: the person said not now, or it left the page as sent words do. The list still has it. */
  quiet?: true;
  profile?: string;
}
export interface KeptText extends KeptMeta { v: 1; text: string }

// ---------------------------------------------------------------- which boxes

const SECRET = /(seed|recovery|secret|backup|mnemonic) ?(phrase|words?|codes?|keys?)|mnemonic|private key|secret key|api ?key|access token|\btoken\b|\bcredential|wiederherstellungs|phrase (secrete|de recuperation)|frase (semilla|de recuperacion)|助记词|秘密鍵|シードフレーズ/u;
const SEARCH = /^(q|s|query|search|suche|recherche|buscar|busca|cerca|zoeken|szukaj|ara|поиск|検索|搜索|搜尋|검색)$|\bsearch (box|field|bar|the|for|this|in|mail|input|query)\b|^search /u;
/** A card or a bank account among the fields of the same form. */
const PAYMENT = /\bcv[vc]2?\b|\bcsc\b|card ?(number|no|num|holder)|\bcard ?(security|verification)|name on( the| your)? card|\bcc ?(num|number|name|exp|csc|cvc)|(credit|debit) ?card|kreditkarte|kartennummer|carte (bancaire|de credit)|numero de (la )?(carte|tarjeta)|numero do cartao|carta di credito|numer karty|\biban\b|sort code|routing (number|no)|account (number|no)\b|kontonummer|номер карт|カード番号|クレジット|银行卡|卡号|卡號|카드 ?번호/u;
const PAY_FRAME = /\bstripe\b|adyen|braintree|checkout|klarna|paypal|worldpay|cybersource|\bpayments?\b|card (number|payment|input)|secure (card|payment)/u;
/** One-time codes. */
const CODE = /one time (code|password)|\botp\b|verification code|(sms|login) code|einmalcode|验证码|驗證碼|認証コード|인증 ?번호/u;
/** Whole steps of an address that name a sign-in or a payment. */
const PLACES = /^(log-?in|log-?on|sign-?in|sign-?on|signin|auth|sso|oauth2?|checkout|payments?|billing)$/i;

const said = (p: Peer): string[] => [p.label, `${p.name} ${p.id}`, p.hint].map(plainWords);

/** Whether what is typed in this box may be kept. `url`: the page it is on. When in doubt, no. */
export function mayKeepBox(b: BoxMarks & { masked: boolean; peers: readonly Peer[] }, url: string): boolean {
  if (b.masked) return false;
  try { if (new URL(url).pathname.split("/").some((s) => PLACES.test(s))) return false; } catch { return false; }
  const own = said(b), auto = b.auto.toLowerCase().split(/\s+/);
  const kind = kindOf({ tag: b.tag === "input" ? "input" : "textarea", type: b.tag === "input" ? b.type : "textarea", auto: b.auto, name: b.name, id: b.id, label: b.label, hint: b.hint });
  if (kind === "never" || own.some((s) => SECRET.test(s) || SEARCH.test(s)) || b.role === "searchbox") return false;
  if (b.tag === "input") {
    if (b.type !== "text" || /^(numeric|decimal|tel|email|url|search)$/.test(b.mode) || b.role === "combobox") return false;
    if (kind === "email" || (kind && /^tel/.test(kind)) || auto.includes("username") || /\buser ?(name|id)\b|\blogin\b/.test(own.join(" "))) return false;
  }
  return !b.peers.some((p) => {
    if (p.type === "password") return true;
    const words = said(p);
    if (p.type === "frame") return PAY_FRAME.test(words.join(" "));
    return /(^|\s)(cc-|one-time-code|current-password|new-password)/.test(p.auto.toLowerCase()) || words.some((s) => PAYMENT.test(s) || CODE.test(s));
  });
}
/** Words that are a secret whatever box they are in. */
export const isSecret = (text: string): boolean => /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text);

// ---------------------------------------------------------------- which page, which box

const NOISE = /^(utm_\w+|fbclid|gclid|msclkid|mc_[ce]id|igshid)$/i;
/** The same page again: the address without a jump mark or the marks of an advertisement. A site that keeps its place after `#/` is told apart by it. */
export function pageOf(url: string): string {
  try {
    const u = new URL(url), q = [...u.searchParams].filter(([k]) => !NOISE.test(k)).map(([k, v]) => `${k}=${v}`).sort().join("&");
    return `${u.origin}${u.pathname.replace(/\/+$/, "")}${q ? `?${q}` : ""}${/^#[!/]/.test(u.hash) ? u.hash : ""}`;
  } catch { return ""; }
}
export const sameOrigin = (a: string, b: string): boolean => { try { const x = new URL(a).origin; return x !== "null" && x === new URL(b).origin; } catch { return false; } };

/** A name a page makes up anew each time says nothing about which box it is. */
const steady = (s: string): string => (/\d{3,}|^:|[0-9a-f]{8}/i.test(s) ? "" : s);
function likeness(a: KeptMeta["box"], b: BoxMarks): number {
  if (a.tag !== b.tag) return -1;
  const one = (x: string, y: string, yes: number) => (!x || !y ? 0 : x === y ? yes : -3);
  const n = one(steady(a.name), steady(b.name), 5) + one(steady(a.id), steady(b.id), 4) + one(a.label, b.label, 4) + (a.hint && a.hint === b.hint ? 2 : 0);
  if (n > 0) return n + (a.nth === b.nth ? 1 : 0);
  // Nothing to know it by: the same place on the page.
  return n === 0 && !steady(a.name) && !steady(a.id) && !a.label && a.nth === b.nth ? 1 : -1;
}
/** Which box each kept text came from: the likeliest first, and no box twice. */
export function matchBoxes(kept: readonly KeptMeta[], boxes: readonly PageBox[]): Map<string, PageBox> {
  const pairs = kept.flatMap((k) => boxes.map((b) => ({ k, b, n: likeness(k.box, b) }))).filter((p) => p.n > 0).sort((x, y) => y.n - x.n || y.k.at - x.k.at);
  const out = new Map<string, PageBox>(), taken = new Set<number>();
  for (const { k, b } of pairs) if (!out.has(k.id) && !taken.has(b.i)) { out.set(k.id, b); taken.add(b.i); }
  return out;
}
export const sameBox = (k: KeptMeta, b: BoxMarks): boolean => likeness(k.box, b) > 0;

/** What the box is called, for a person. */
export function boxName(b: Pick<BoxMarks, "label" | "hint">): string {
  const s = (b.label || b.hint).replace(/\s*[*:…]+\s*$|\s*\((required|optional)\)\s*$/gi, "").trim();
  return s.length > 60 ? `${s.slice(0, 59).trimEnd()}…` : s || "Text box";
}

export const SUM_SIZE = 32;
export const bareWords = (s: string): string => s.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
/** A number made of how the words begin (the page's script makes the same of what it shows). Undefined when there are too few. */
export function sumOf(text: string): number | undefined {
  const s = bareWords(text.slice(0, 2000));
  if (s.length < SUM_SIZE) return undefined;
  let h = 0;
  for (let i = 0; i < SUM_SIZE; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  return h;
}

// ---------------------------------------------------------------- what is kept

const str = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
const time = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
/** What was stored, or null when it makes no sense. */
export function readKeptText(v: unknown): KeptText | null {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : null, b = o?.box && typeof o.box === "object" ? (o.box as Record<string, unknown>) : null;
  const url = str(o?.url, 4000), text = str(o?.text, MAX_TEXT), at = time(o?.at), id = str(o?.id, 60);
  if (!o || !b || o.v !== 1 || !id || !text || !at || !/^https?:/.test(url) || !pageOf(url)) return null;
  const tag = b.tag === "input" || b.tag === "rich" ? b.tag : "textarea";
  const out: KeptText = { v: 1, id, url, title: str(o.title, 200), at, len: text.length, text, box: { tag, name: str(b.name, 80), id: str(b.id, 80), label: str(b.label, 100), hint: str(b.hint, 80), nth: typeof b.nth === "number" ? b.nth : 0 } };
  const sum = sumOf(text), end = o.end && typeof o.end === "object" ? (o.end as Record<string, unknown>) : null;
  if (sum !== undefined) out.sum = sum;
  if (o.long === true) out.long = true;
  if (o.quiet === true) out.quiet = true;
  if (typeof o.profile === "string" && o.profile) out.profile = o.profile.slice(0, 100);
  if (end && (end.how === "sent" || end.how === "cleared") && time(end.at)) out.end = { how: end.how, at: time(end.at) };
  return out;
}
export const metaOf = ({ text: _t, v: _v, ...m }: KeptText): KeptMeta => m;

export const goesAt = (k: Pick<KeptMeta, "at" | "end">): number => Math.min(k.at + KEEP_MS, k.end ? k.end.at + ENDED_MS : Number.POSITIVE_INFINITY);
const siteOf = (k: Pick<KeptMeta, "url">): string => new URL(k.url).host;
/** Which of these have to go now: too old, sent an hour ago, or more than Mini keeps. */
export function overdue(list: Iterable<KeptMeta>, now: number): string[] {
  const out: string[] = [], bySite = new Map<string, number>();
  let n = 0, chars = 0;
  for (const k of [...list].sort((a, b) => b.at - a.at)) {
    const site = siteOf(k), here = bySite.get(site) ?? 0;
    if (goesAt(k) <= now || here >= MAX_PER_SITE || n >= MAX_KEPT || chars + k.len > MAX_CHARS) { out.push(k.id); continue; }
    bySite.set(site, here + 1); n++; chars += k.len;
  }
  return out;
}

/** What to offer on this page. `held`: words that are in a box somewhere now. `shown`: sums of words the page shows already. */
export function offerable(list: Iterable<KeptMeta>, page: { url: string; profile?: string }, held: ReadonlySet<string>, now: number): KeptMeta[] {
  const here = pageOf(page.url);
  return [...list].filter((k) => !k.quiet && k.end?.how !== "cleared" && !held.has(k.id) && (k.profile ?? "") === (page.profile ?? "") && goesAt(k) > now && pageOf(k.url) === here).sort((a, b) => b.at - a.at);
}
export interface Offer { kept: KeptMeta; box?: PageBox }
/** One line for each box that is empty or holds less than what was typed there: the newest words of each. The rest waits in the list. */
export function offersFor(kept: readonly KeptMeta[], boxes: readonly PageBox[], shown: readonly number[]): Offer[] {
  const there = kept.filter((k) => k.sum === undefined || !shown.includes(k.sum)), newest: KeptMeta[] = [];
  for (const k of there) if (!newest.some((x) => sameBox(x, { ...k.box, type: "", auto: "", mode: "", role: "" }))) newest.push(k);
  const at = matchBoxes(newest, boxes);
  return newest.flatMap((k): Offer[] => { const box = at.get(k.id); return box ? (box.len < k.len ? [{ kept: k, box }] : []) : [{ kept: k }]; }).sort((a, b) => (a.box?.i ?? 99) - (b.box?.i ?? 99));
}

/** The words that say when it goes, for something that was sent or taken out. */
export function endWords(k: Pick<KeptMeta, "at" | "end">, clock: (ms: number) => string): string {
  if (!k.end) return "";
  return `${k.end.how === "sent" ? "Sent" : "You cleared it"}. Kept until ${clock(goesAt(k))} in case you need it.`;
}
/** Search over the words, the box, the page's name and its site. */
export function findKept(list: readonly KeptText[], query: string): KeptText[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return words.length ? list.filter((k) => { const s = `${k.text}\n${boxName(k.box)}\n${k.title}\n${siteOf(k)}`.toLowerCase(); return words.every((w) => s.includes(w)); }) : [...list];
}
/** The piece of a long text to show for a search: from a little before the first word found. */
export function pieceOf(text: string, query: string, size = 240): string {
  const word = query.toLowerCase().split(/\s+/).find(Boolean), at = word ? text.toLowerCase().indexOf(word) : -1;
  const from = at > size / 2 ? at - 60 : 0, s = text.slice(from, from + size).trim();
  return `${from ? "…" : ""}${s}${from + size < text.length ? "…" : ""}`;
}
