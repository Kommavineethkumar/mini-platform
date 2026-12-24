// Live cards for websites (Labs, core setting `labs.sitecards`, off by default; docs/design/live-cards.md). A card says which
// facts of a page to show when the pointer rests on its tab in the sidebar. A card is data: the site it belongs to, a name, and
// up to MAX_PARTS places on the page. Nothing in it is ever run, and the one script that reads a page (core/siteCardScript.ts)
// is Mini's own and the same for every card. What a page answers is untrusted: `parseRead` keeps plain text and plain numbers,
// cut to length, and drops the rest.
//
// Two kinds of card: the person's own (kept in storage.kv, KV.siteCards), and ready-made ones for common kinds of page, which go
// by the page's title and by what the site itself marks up (schema.org, Open Graph, its video). The person's own card wins.
// Pure: no DOM, no host calls, no clock.
import type { PageCopy } from "@mini/types/pageCopy";
import { validSelector } from "../elementView";

export const SITE_CARD_SCHEMA = "mini.siteCard/v1";
export const MAX_PARTS = 4;
export const MAX_CARDS = 200;
export const MAX_NAME = 40;
export const MAX_LABEL = 40;
/** The longest text one fact of a card shows. */
export const MAX_TEXT = 120;
/** The most rows of a picked list a card shows. */
export const MAX_ROWS = 4;

/** Marks a site puts on its own parts for itself, steadier than a place in the page. Never `aria-label`: it often holds the value. */
export const MARK_ATTRS = ["data-testid", "data-test-id", "data-test", "data-qa", "data-cy", "itemprop"] as const;
export type MarkAttr = (typeof MARK_ATTRS)[number];
export interface PartMark { tag: string; attr: MarkAttr; value: string }
export type PartKind = "text" | "number" | "percent" | "list";
export interface CardPart {
  id: string;
  label: string;
  as: PartKind;
  find: { path: string; mark?: PartMark };
}
/** The pages a card is for: one site, and `path` with `*` for one whole step of the address ("/orders/*"); no path is the whole site. */
export interface CardMatch { host: string; path?: string }
export interface SiteCard { schema: typeof SITE_CARD_SCHEMA; id: string; name: string; match: CardMatch; parts: CardPart[]; at: number; /** The parts are shown as the page draws them, not only as facts. */ look?: "page"; /** It came in a file, so someone else may have made it. */ from?: "file" }

export const READY_KINDS = ["unread", "pull", "video", "price", "article"] as const;
export type ReadyKind = (typeof READY_KINDS)[number];
/** What each ready-made card is called and where it shows, for its switch. */
export const READY_WORDS: Record<ReadyKind, { name: string; on: string }> = {
  unread: { name: "Unread", on: "Mail and chat sites" },
  pull: { name: "Pull request", on: "GitHub pull requests" },
  video: { name: "Video", on: "Pages playing a video" },
  price: { name: "Price", on: "Product pages" },
  article: { name: "Article", on: "News and blog posts" },
};

/** What is kept: the person's cards, and the ready-made ones they turned off. */
export interface SiteCards {
  v: 1; cards: SiteCard[]; off: ReadyKind[];
  /** Sites the person allowed to be opened in the background for a card whose tab is asleep (cardRefresh.ts). Never set by a file or the agent. */
  awake?: string[];
}
export const NO_CARDS: SiteCards = { v: 1, cards: [], off: [] };

// ---------------------------------------------------------------- reading what is kept, and what a page says

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** One plain line: no control characters or text-direction marks, single spaces, cut by whole characters. "" for anything that is not text. */
export function line(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  const s = v.slice(0, 4000).replace(/[\p{Cc}\p{Zl}\p{Zp}\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/gu, " ").replace(/\s+/g, " ").trim();
  const chars = [...s];
  return chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : s;
}

const HOST = /^[a-z0-9.-]{1,253}(?::\d{1,5})?$/;
const PATH_STEP = /^[^/?#\s]{1,200}$/;

/** The site of an address as cards name it: its host in lower case, without "www."; null for anything but a web page. */
export function cardHost(url: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const h = u.host.toLowerCase().replace(/^www\./, "");
  return HOST.test(h) ? h : null;
}
const stepsOf = (path: string): string[] => path.split("/").filter(Boolean);
const pathOf = (url: string): string => { try { return new URL(url).pathname; } catch { return "/"; } };

/** A step of an address that names one thing among many: a number, or a long code with digits in it. */
const looksLikeId = (s: string): boolean => /^\d+$/.test(s) || /^[0-9a-f]{8}-[0-9a-f-]{20,}$/i.test(s) || (/\d/.test(s) && s.length >= 6 && /^[\w-]+$/.test(s) && (s.match(/\d/g)?.length ?? 0) >= 3) || (s.length >= 20 && /\d/.test(s));

/** "Pages like this one": the ids in the address become `*`, or its last step when none looks like one. Null when there is no such pattern. */
export function similarPath(url: string): string | null {
  const steps = stepsOf(pathOf(url));
  if (!steps.length || steps.some((s) => !PATH_STEP.test(s))) return null;
  if (steps.some(looksLikeId)) return `/${steps.map((s) => (looksLikeId(s) ? "*" : s)).join("/")}`;
  return steps.length > 1 ? `/${[...steps.slice(0, -1), "*"].join("/")}` : null;
}
/** This page's own path, as a card keeps it; null when it cannot be kept. */
export function exactPath(url: string): string | null {
  const steps = stepsOf(pathOf(url));
  return steps.some((s) => !PATH_STEP.test(s) || s === "*") ? null : `/${steps.join("/")}`;
}

function matchOf(v: unknown): CardMatch | null {
  if (!isObj(v) || typeof v.host !== "string" || !HOST.test(v.host)) return null;
  if (v.path === undefined) return { host: v.host };
  if (typeof v.path !== "string" || v.path.length > 1000 || !v.path.startsWith("/")) return null;
  const steps = stepsOf(v.path);
  if (steps.length > 30 || steps.some((s) => !PATH_STEP.test(s))) return null;
  return { host: v.host, path: `/${steps.join("/")}` };
}

/** How closely a card's pages fit an address, higher is closer; -1 when they don't. */
export function matchScore(m: CardMatch, url: string): number {
  if (cardHost(url) !== m.host) return -1;
  if (m.path === undefined) return 0;
  const want = stepsOf(m.path), have = stepsOf(pathOf(url));
  if (want.length !== have.length) return -1;
  let score = 1;
  for (let i = 0; i < want.length; i++) {
    if (want[i] === "*") score += 1;
    else if (want[i] === have[i]) score += 2;
    else return -1;
  }
  return score;
}

/** The person's card for an address: the closest match, the newest of two that match as closely. */
export function ownCardFor(cards: readonly SiteCard[], url: string): SiteCard | null {
  let best: SiteCard | null = null, top = -1;
  for (const c of cards) {
    const s = matchScore(c.match, url);
    if (s > top || (s === top && s >= 0 && best && c.at > best.at)) { best = c; top = s; }
  }
  return best;
}

const TAG = /^[a-z][a-z0-9-]{0,40}$/;
function markOf(v: unknown): PartMark | null {
  if (!isObj(v) || typeof v.tag !== "string" || !TAG.test(v.tag) || typeof v.value !== "string" || !v.value || v.value.length > 100) return null;
  const attr = MARK_ATTRS.find((a) => a === v.attr);
  return attr ? { tag: v.tag, attr, value: v.value } : null;
}
const KINDS: readonly PartKind[] = ["text", "number", "percent", "list"];
const ID = /^[\w-]{1,60}$/;
function partOf(v: unknown): CardPart | null {
  if (!isObj(v) || typeof v.id !== "string" || !ID.test(v.id) || !isObj(v.find) || !validSelector(v.find.path)) return null;
  const as = KINDS.find((k) => k === v.as);
  if (!as) return null;
  const mark = v.find.mark === undefined ? null : markOf(v.find.mark);
  if (v.find.mark !== undefined && !mark) return null;
  return { id: v.id, label: line(v.label, MAX_LABEL), as, find: { path: v.find.path, ...(mark ? { mark } : {}) } };
}
/** A card, read strictly: anything malformed makes the whole card null, so a damaged card is never half used. */
export function cardOf(v: unknown): SiteCard | null {
  if (!isObj(v) || v.schema !== SITE_CARD_SCHEMA || typeof v.id !== "string" || !ID.test(v.id) || !Array.isArray(v.parts)) return null;
  const match = matchOf(v.match), name = line(v.name, MAX_NAME);
  if (!match || !name || !v.parts.length || v.parts.length > MAX_PARTS) return null;
  const parts = v.parts.map(partOf);
  if (parts.some((p) => !p) || new Set(parts.map((p) => p?.id)).size !== parts.length) return null;
  return { schema: SITE_CARD_SCHEMA, id: v.id, name, match, parts: parts as CardPart[], at: typeof v.at === "number" && Number.isFinite(v.at) ? v.at : 0, ...(v.look === "page" ? { look: "page" as const } : {}), ...(v.from === "file" ? { from: "file" as const } : {}) };
}
/** What is kept, read back: good cards only. */
export function parseSiteCards(raw: unknown): SiteCards {
  if (!isObj(raw)) return NO_CARDS;
  const seen = new Set<string>(), cards: SiteCard[] = [];
  for (const r of Array.isArray(raw.cards) ? raw.cards : []) {
    const c = cardOf(r);
    if (c && !seen.has(c.id) && cards.length < MAX_CARDS) { seen.add(c.id); cards.push(c); }
  }
  const off = Array.isArray(raw.off) ? READY_KINDS.filter((k) => (raw.off as unknown[]).includes(k)) : [];
  const awake = [...new Set((Array.isArray(raw.awake) ? raw.awake : []).filter((h): h is string => typeof h === "string" && HOST.test(h)))].slice(0, MAX_CARDS);
  return { v: 1, cards, off, ...(awake.length ? { awake } : {}) };
}
/** Keep a card (in place of the one with its id), newest first. */
export const withCard = (s: SiteCards, c: SiteCard): SiteCards => ({ ...s, cards: [c, ...s.cards.filter((x) => x.id !== c.id)].slice(0, MAX_CARDS) });
export const withoutCard = (s: SiteCards, id: string): SiteCards => ({ ...s, cards: s.cards.filter((x) => x.id !== id) });
export const withReady = (s: SiteCards, kind: ReadyKind, on: boolean): SiteCards => ({ ...s, off: READY_KINDS.filter((k) => (k === kind ? !on : s.off.includes(k))) });

export const withAwake = (s: SiteCards, host: string, on: boolean): SiteCards => {
  const { awake = [], ...rest } = s, next = [...(on ? [host] : []), ...awake.filter((h) => h !== host)].slice(0, MAX_CARDS);
  return next.length ? { ...rest, awake: next } : rest;
};

/** What the page answered for one part. */
export interface PartRead { found: boolean; text: string; rows: string[] }
export interface PageRead {
  title: string;
  /** The page shows a password box, and is probably asking the person to sign in. */
  signIn: boolean;
  parts: PartRead[];
  video?: { title: string; at: number; of: number; paused: boolean };
  product?: { name: string; price: string; currency: string; stock: "in" | "out" | "" };
  article?: { title: string; site: string; read: number; words: number };
  pull?: { state: "open" | "merged" | "closed" | "draft" | ""; approved: number; changes: number; waiting: number; checks: "ok" | "failed" | "running" | "" };
}
const num = (v: unknown, max: number): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.min(v, max) : 0);
const pick = <T extends string>(v: unknown, all: readonly T[]): T | "" => all.find((a) => a === v) ?? "";

/** The page's answer to the read script, checked field by field: a page can change anything the script touches. Null when it is no answer. */
export function parseRead(raw: unknown, parts: number): PageRead | null {
  if (!isObj(raw)) return null;
  const list = Array.isArray(raw.parts) ? raw.parts : [];
  const out: PageRead = {
    title: line(raw.title, 200),
    signIn: raw.signIn === true,
    parts: Array.from({ length: parts }, (_, i) => {
      const p: unknown = list[i];
      if (!isObj(p) || p.found !== true) return { found: false, text: "", rows: [] };
      const rows = (Array.isArray(p.rows) ? p.rows : []).slice(0, MAX_ROWS).map((r) => line(r, MAX_TEXT)).filter(Boolean);
      return { found: true, text: line(p.text, MAX_TEXT), rows };
    }),
  };
  if (isObj(raw.video)) {
    const of = num(raw.video.of, 360_000);
    if (of > 0) out.video = { title: line(raw.video.title, MAX_TEXT), at: Math.min(num(raw.video.at, of), of), of, paused: raw.video.paused === true };
  }
  if (isObj(raw.product)) {
    const price = line(typeof raw.product.price === "number" ? String(raw.product.price) : raw.product.price, 24);
    if (/\d/.test(price)) out.product = { name: line(raw.product.name, MAX_TEXT), price, currency: /^[A-Za-z]{3}$/.test(String(raw.product.currency)) ? String(raw.product.currency).toUpperCase() : "", stock: pick(raw.product.stock, ["in", "out"]) };
  }
  if (isObj(raw.article)) out.article = { title: line(raw.article.title, MAX_TEXT), site: line(raw.article.site, 60), read: num(raw.article.read, 1), words: Math.round(num(raw.article.words, 1_000_000)) };
  if (isObj(raw.pull)) {
    const p = raw.pull;
    out.pull = { state: pick(p.state, ["open", "merged", "closed", "draft"]), approved: Math.round(num(p.approved, 99)), changes: Math.round(num(p.changes, 99)), waiting: Math.round(num(p.waiting, 99)), checks: pick(p.checks, ["ok", "failed", "running"]) };
  }
  return out;
}

// ---------------------------------------------------------------- ready-made cards

/** Mail and chat sites that put the unread count in their title, as "Inbox (3)" or "(3) Chats". */
const COUNT_HOSTS = [
  "mail.google.com", "outlook.live.com", "outlook.office.com", "outlook.office365.com", "outlook.cloud.microsoft", "mail.yahoo.com", "mail.proton.me", "app.fastmail.com",
  "web.whatsapp.com", "web.telegram.org", "messages.google.com", "messenger.com", "discord.com", "app.slack.com", "teams.microsoft.com", "teams.live.com", "chat.google.com",
];
/** Mail and chat that run under one name in many countries (mail.zoho.com, mail.zoho.in, cliq.zoho.eu). */
const COUNT_FAMILY = /^(?:mail|cliq)\.zoho\.(?:com|in|eu|jp|sa|ca|uk|com\.au|com\.cn)$/;
export const countsUnread = (url: string): boolean => { const h = cardHost(url); return !!h && (COUNT_HOSTS.includes(h) || COUNT_FAMILY.test(h)); };
/** The unread count in a title: the first number in brackets ("(3) Chats", "Inbox (1,204) - …"), with a plus kept ("(99+)"). */
export function titleCount(title: string): string | null {
  const m = /\((\d[\d,. ]{0,8})(\+?)\)/.exec(title);
  const digits = m?.[1]?.replace(/\D/g, "");
  return digits ? `${Number(digits)}${m?.[2] ?? ""}` : null;
}
export const isPull = (url: string): boolean => cardHost(url) === "github.com" && /^\/[^/]+\/[^/]+\/pull\/\d+(?:\/|$)/.test(pathOf(url));

/** The ready-made card for a page as it reads now, or null. `off`: the ones the person turned off. */
export function readyKindFor(url: string, read: PageRead, off: readonly ReadyKind[]): ReadyKind | null {
  const fits: Record<ReadyKind, boolean> = {
    unread: countsUnread(url),
    pull: isPull(url) && !!read.pull?.state,
    video: !!read.video,
    price: !!read.product,
    article: !!read.article,
  };
  return READY_KINDS.find((k) => fits[k] && !off.includes(k)) ?? null;
}
/** The ready-made card an address alone promises, before its page has been read. */
export const readyKindByUrl = (url: string, off: readonly ReadyKind[]): ReadyKind | null => (countsUnread(url) && !off.includes("unread") ? "unread" : isPull(url) && !off.includes("pull") ? "pull" : null);

// ---------------------------------------------------------------- what a card shows

/** The part of `WidgetData` (CONTRACT § 3.7) a card may use. Text and numbers only: no links, no buttons, no pictures. */
export interface CardItem { title: string; subtitle?: string; icon?: string; badge?: string; tint?: "ok" | "warn" | "danger" | "accent" }
export type CardData =
  | { kind: "metric"; value: string; unit?: string; caption?: string }
  | { kind: "progress"; progress: { value: number; max: number; label?: string } }
  | { kind: "list"; items: CardItem[] };

const minutes = (sec: number): string => { const m = Math.max(1, Math.round(sec / 60)); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };
const CURRENCY: Record<string, string> = { USD: "$", EUR: "€", GBP: "£", INR: "₹", JPY: "¥" };
/** "₹1,299" for a bare number with a currency; the page's own words when they are more than a number. */
export function priceText(price: string, currency: string): string {
  if (!/^\d+(?:\.\d+)?$/.test(price)) return price;
  const [whole = "", cents] = price.split(".");
  const amount = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (cents && Number(cents) ? `.${cents.padEnd(2, "0").slice(0, 2)}` : "");
  const sign = CURRENCY[currency];
  return sign ? `${sign}${amount}` : currency ? `${amount} ${currency}` : amount;
}

/** A ready-made card's facts. Null when the page turned out to have none. */
export function readyData(kind: ReadyKind, read: PageRead): CardData | null {
  if (kind === "unread") {
    const n = titleCount(read.title);
    return n === null ? { kind: "list", items: [{ title: "No unread count right now", icon: "check" }] } : { kind: "metric", value: n, unit: "unread" };
  }
  if (kind === "video" && read.video) {
    const v = read.video, left = Math.max(0, v.of - v.at);
    return { kind: "progress", progress: { value: Math.round((v.at / v.of) * 100), max: 100, label: left < 5 ? "Finished" : `${minutes(left)} left${v.paused ? ", paused" : ""}` } };
  }
  if (kind === "price" && read.product) {
    const p = read.product, stock = p.stock === "in" ? "In stock" : p.stock === "out" ? "Out of stock" : "";
    return { kind: "metric", value: priceText(p.price, p.currency), ...(stock ? { caption: stock } : {}) };
  }
  if (kind === "article" && read.article) {
    const a = read.article, left = (a.words * (1 - a.read)) / 230;
    return { kind: "progress", progress: { value: Math.round(a.read * 100), max: 100, label: a.read > 0.97 ? "Read to the end" : `${minutes(left * 60)} left to read` } };
  }
  if (kind === "pull" && read.pull?.state) {
    const p = read.pull;
    const state: CardItem = { open: { title: "Open", icon: "clock", tint: "accent" as const }, draft: { title: "Draft", icon: "clock" }, merged: { title: "Merged", icon: "check", tint: "ok" as const }, closed: { title: "Closed without merging", icon: "x" } }[p.state || "open"];
    const items: CardItem[] = [state];
    if (p.state === "open" || p.state === "draft") {
      if (p.changes) items.push({ title: "Changes asked for", icon: "warn", tint: "warn" });
      if (p.approved) items.push({ title: `${p.approved} ${p.approved === 1 ? "approval" : "approvals"}`, icon: "check", tint: "ok" });
      if (p.waiting) items.push({ title: `Waiting for ${p.waiting} ${p.waiting === 1 ? "reviewer" : "reviewers"}`, icon: "users" });
      if (p.checks) items.push(p.checks === "ok" ? { title: "Checks passed", icon: "check", tint: "ok" } : p.checks === "failed" ? { title: "A check failed", icon: "warn", tint: "danger" } : { title: "Checks are running", icon: "clock" });
    }
    return { kind: "list", items: items.slice(0, MAX_PARTS + 1) };
  }
  return null;
}

/** "62%" or "62 %" as a number, when that is all the text says. */
export function percentOf(text: string): number | null {
  const m = /^(\d{1,3}(?:[.,]\d+)?)\s?%$/.exec(text.trim());
  const n = m?.[1] ? Number(m[1].replace(",", ".")) : Number.NaN;
  return Number.isFinite(n) && n <= 100 ? n : null;
}
/** What a picked part most likely is, from its text. */
export function guessKind(text: string, rows: number): PartKind {
  if (rows >= 2) return "list";
  if (percentOf(text) !== null) return "percent";
  return /^[^\p{L}\d]{0,3}[\d][\d.,\s]{0,15}(?:[^\p{L}\d\s]{1,2}|\s?\p{L}{1,3})?$/u.test(text.trim()) ? "number" : "text";
}

/** The person's own card, filled. `lost` names the parts the page no longer has; `data` is null when every part is gone or empty. */
export function ownData(card: Pick<SiteCard, "parts">, read: PageRead): { data: CardData | null; lost: string[] } {
  const got = card.parts.map((part, i) => ({ part, read: read.parts[i] ?? { found: false, text: "", rows: [] } }));
  const nameOf = (p: CardPart, i: number): string => p.label || `Part ${i + 1}`;
  const lost = got.flatMap((g, i) => (g.read.found ? [] : [nameOf(g.part, i)]));
  const shown = got.filter((g) => g.read.found && (g.read.text || g.read.rows.length));
  if (!shown.length) return { data: null, lost };
  const only = got.length === 1 ? shown[0] : undefined;
  if (only) {
    const { part, read: r } = only;
    if (part.as === "list" && r.rows.length) return { data: { kind: "list", items: r.rows.map((title) => ({ title })) }, lost };
    const pct = part.as === "percent" ? percentOf(r.text) : null;
    if (pct !== null) return { data: { kind: "progress", progress: { value: pct, max: 100, ...(part.label ? { label: part.label } : {}) } }, lost };
    if (part.as !== "text" && r.text.length <= 24) return { data: { kind: "metric", value: r.text, ...(part.label ? { caption: part.label } : {}) }, lost };
    return { data: { kind: "list", items: [{ title: r.text || r.rows.join(", "), ...(part.label ? { subtitle: part.label } : {}) }] }, lost };
  }
  const items: CardItem[] = shown.map(({ part, read: r }) => ({ title: part.as === "list" && r.rows.length ? line(r.rows.join(", "), MAX_TEXT) : r.text, ...(part.label ? { subtitle: part.label } : {}) }));
  for (const name of lost) items.push({ title: `${name} is no longer on this page`, icon: "warn", tint: "warn" });
  return { data: { kind: "list", items }, lost };
}

// ---------------------------------------------------------------- the answer to the sidebar

/** The sidebar's question about a tab (`sidebar.action {id, action: "site:card"}`): reads only, and never opens or wakes a page. */
export const SITE_CARD_ACTION = "site:card";
/** The tab menu's and the page menu's way to make or change a card. */
export const EDIT_CARD_ACTION = "siteCard";
/**
 * What the sidebar shows for a tab. `live`: read just now. `kept`: read at `at`, when the page was last open. `say`: nothing to
 * show, in plain words. `name` is the card's.
 */
export interface CardFacts { state: "live" | "kept"; name: string; at: number; data: CardData; note?: string; /** The parts as the page draws them (core/siteCopyScript.ts), for a card with that look. */ copies?: PageCopy[] }
export interface CardSays { state: "say"; name: string; note: string }
export type CardAnswer = CardFacts | CardSays;
export const SAY = {
  open: "Open this tab once to fill the card.",
  loading: "Still loading.",
  signIn: "Sign in on this site to fill the card.",
  changed: "This page has changed. Pick the parts again from Live card in the tab's menu.",
  empty: "These parts are empty right now.",
  asleep: "tab is asleep",
  refreshing: "opening the page",
  partGone: "a part is missing from the page",
} as const;

/** The card for a page that was just read, or null when none fits it. */
export function answerFor(url: string, saved: SiteCards, read: PageRead, own: SiteCard | null, now: number): CardAnswer | null {
  if (own) {
    const { data, lost } = ownData(own, read);
    // A sign-in page has none of the parts, but they are not gone: the person only has to sign in.
    if (lost.length === own.parts.length) return { state: "say", name: own.name, note: read.signIn ? SAY.signIn : SAY.changed };
    if (!data) return { state: "say", name: own.name, note: SAY.empty };
    return { state: "live", name: own.name, at: now, data };
  }
  const kind = readyKindFor(url, read, saved.off);
  if (!kind) return null;
  if (kind === "unread" && read.signIn && titleCount(read.title) === null) return { state: "say", name: READY_WORDS.unread.name, note: SAY.signIn };
  const data = readyData(kind, read);
  return data && { state: "live", name: READY_WORDS[kind].name, at: now, data };
}
