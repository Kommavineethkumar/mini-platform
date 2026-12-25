// Watching a page the person is signed in to (docs/design/watch-signed-in.md): which pages Mini may read that way, what it keeps of
// one, and what a reading of the person's own open tab comes to. Pure. The tab is read by ../../signedWatchRun.ts.
//
// These watches stand apart from every other (types.ts `Watch`): no action, agent, app, log, recipe or team knows of them.
import { carriesSignIn } from "@mini/types/pageAddress";
import { looksSignedIn, noiseKey, onNeverList, siteOf, wordCount } from "../../core/lookAgain";
import { hostName, watchUrl, wordsOn } from "./page";
import { lineWith, ruleOf } from "./rule";
import { DAY, HOUR, MINUTE, type Reading, type Rule } from "./types";

export type SignedRule = Extract<Rule, { kind: "change" | "says" }>;
export interface SignedWatch {
  id: string;
  url: string;
  /** The site the person said yes to: this host and no other. */
  host: string;
  /** The tab's profile (core/identity.ts). A tab of another profile is another account. */
  profile?: string;
  /** The tab's name when it was set up. The page's words: draw as text. */
  title: string;
  ask: string;
  rule: SignedRule;
  /** The person ticked that Mini may load the tab again. */
  refresh: boolean;
  /** When the person said yes to this site. */
  allowedAt: number;
  createdAt: number;
  /** Rises with every change of the person's: a reading that began before it is dropped. */
  rev: number;
  status: "on" | "paused" | "done" | "ended";
  until: number;
  /** Mixed into every mark, so the same line has another mark in another watch. */
  salt: number;
  /** When the person last had the page in front of them. */
  usedAt: number;
  readAt?: number;
  refreshedAt?: number;
  /** Why the open tab does not show the page: signed out, or another page. */
  out?: "signed_out" | "other";
  /** The page looked quite different, once: a second look decides. */
  doubtAt?: number;
  /** What was asked for held at the last reading. Absent before the first. */
  met?: boolean;
  /** Something the person has not seen yet, and when they were told. */
  news?: { at: number; toldAt?: number };
  /** When it last happened. */
  lastAt?: number;
}

export const SIGNED_MAX = 20, SIGNED_DAYS = 90;
export const REFRESH_MS = HOUR;
/** Mini loads the tab again only this long after the person last had it in front of them, so it keeps nobody signed in for days. */
export const REFRESH_FOR_MS = DAY;
/** What is kept to compare with goes this long after the last reading. */
export const MARKS_KEPT_MS = 30 * DAY;
const DOUBT_MS = 5 * MINUTE, LINES_MAX = 3000;

// ------------------------------------------------------------------ which pages

export type NotSigned = "private" | "not_public" | "private_site" | "money" | "sign_in_link" | "blocked";
/** Money, health and the keys to an account, by the site's name or a part of the address. More than Look again keeps out: this reads on purpose. */
const CARE_HOST = /(^|[.-])(pay|payments?|billing|checkout|wallet|passwords?|sso|auth|login|signin)([.-]|$)|bank|credit|loan|mortgage|broker|invest|trading|crypto|insur|payroll|clinic|hospital|health|medical|pharma|patient|doctor|dental/i;
const CARE_PATH = /(^|\/)(login|log-in|signin|sign-in|logout|auth|oauth2?|sso|saml|billing|checkout|wallet|payments?|payment-methods?|pay|statements?|transactions?|banking|bank-accounts?|cards|inbox|messages?|webmail|mail|mychart|patient-portal|medical[a-z-]*|health[a-z-]*|prescriptions?|2fa|mfa|security|passkeys?|passwords?|reset-password|admin)(\.[a-z0-9]+)?(\/|$)/i;

/** Why Mini does not read this page with the person's sign-in, or null when they may say yes to it. */
export function notSigned(t: { url: string; private?: boolean; agent?: boolean }, o: { never: readonly string[]; blocked(url: string): boolean }): NotSigned | null {
  if (t.private || t.agent) return "private";
  const url = watchUrl(t.url);
  if (!url) return "not_public";
  if (carriesSignIn(t.url)) return "sign_in_link";
  if (o.blocked(t.url)) return "blocked";
  if (onNeverList(url, o.never)) return "private_site";
  const u = new URL(url);
  return CARE_HOST.test(u.hostname) || CARE_PATH.test(u.pathname) ? "money" : null;
}
export const WHY_NOT: Record<NotSigned, string> = {
  private: "Pages in private tabs are never watched.",
  not_public: "Mini can only watch pages on the public web.",
  sign_in_link: "This link may hold a sign-in code, so Mini does not keep it.",
  blocked: "Your organisation does not allow this site.",
  private_site: "Mini never reads or keeps pages of this site.",
  money: "Mini doesn’t watch pages about payments, health or signing in.",
};

/** An address that may do something when it is opened: loaded again by the person only. */
const ACTS = /(^|[/?&=_-])(log-?out|sign-?out|cancel|delete|remove|confirm|approve|accept|decline|reject|unsubscribe|subscribe|verify|activate|submit|purchase|buy|order-now|book-now|renew|redeem|claim|send|add|token|action|do)([/?&=_.-]|$)/i;
export function mayRefresh(url: string): boolean {
  try { const u = new URL(url); return !u.hash && !ACTS.test(u.pathname) && !ACTS.test(u.search); } catch { return false; }
}

/** What Mini can look for there without anybody else reading the page: words, or anything new. Null for the rest. */
export function signedRule(ask: string): SignedRule | null {
  const rule = ruleOf(ask);
  return rule.kind === "change" || rule.kind === "says" ? rule : null;
}

// ------------------------------------------------------------------ the list

export const siteName = (url: string): string => siteOf(url) ?? hostName(url);
const isHost = (v: unknown): v is string => typeof v === "string" && v.length > 0;
/** The kept list, with anything that is not right left out. */
export function readSigned(raw: unknown): SignedWatch[] {
  const list = raw && typeof raw === "object" ? (raw as { watches?: unknown }).watches : undefined;
  return (Array.isArray(list) ? list as Partial<SignedWatch>[] : []).filter((w): w is SignedWatch =>
    !!w && typeof w.id === "string" && typeof w.url === "string" && isHost(w.host) && siteName(w.url) === w.host && typeof w.until === "number" && typeof w.salt === "number"
    && typeof w.rev === "number" && typeof w.usedAt === "number" && typeof w.allowedAt === "number" && (w.rule?.kind === "change" || (w.rule?.kind === "says" && typeof w.rule.words === "string")));
}
export const allowedAt = (watches: readonly SignedWatch[], host: string): number | undefined => watches.find((w) => w.host === host)?.allowedAt;
/** Whether what is open in a tab is what this watch is about. */
export const shows = (w: Pick<SignedWatch, "url" | "profile">, t: { url: string; profile?: string; private?: boolean; agent?: boolean }): boolean =>
  !t.private && !t.agent && (t.profile ?? "") === (w.profile ?? "") && watchUrl(t.url) === w.url;

// ------------------------------------------------------------------ marks instead of words

const MONEY = /(?:\p{Sc}|\b[A-Z]{3}\s?)\s?\d[\d.,\s]*\d|\p{Sc}\s?\d|\d[\d.,]*\s?(?:\p{Sc}|%)/gu;
/** A line without what changes by itself (times, dates, counters); an amount of money stays, since that is worth telling. */
const keyOf = (line: string): string => `${noiseKey(line)}|${(line.match(MONEY) ?? []).join(" ").replace(/\s/g, "")}`;
function hash(s: string, salt: number): string {
  let h = (0x811c9dc5 ^ salt) >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b) >>> 0; h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35) >>> 0; h ^= h >>> 16;
  return (h >>> 0).toString(36);
}
/** One mark a line, in order. "+" before one that says something by itself; a short line counts only in the place of another. */
export function marksOf(lines: readonly string[], salt: number): string[] {
  const out: string[] = [];
  for (const line of lines) {
    const key = keyOf(line), words = wordCount(noiseKey(line)), money = !key.endsWith("|");
    if (!words && !money) continue; // a clock, a counter
    out.push(`${words >= 4 || money ? "+" : ""}${hash(key, salt)}`);
    if (out.length >= LINES_MAX) break;
  }
  return out;
}
export const readMarks = (raw: unknown): string[] | undefined => {
  const m = raw && typeof raw === "object" ? (raw as { marks?: unknown }).marks : undefined;
  return Array.isArray(m) && m.every((x) => typeof x === "string") ? m as string[] : undefined;
};
function without(marks: readonly string[], others: readonly string[]): string[] {
  const left = new Map<string, number>();
  for (const m of others) left.set(m, (left.get(m) ?? 0) + 1);
  return marks.filter((m) => { const n = left.get(m) ?? 0; if (n) left.set(m, n - 1); return !n; });
}
/** Something is new or gone, by the rules a visitor's page is held to (rule.ts `diffLines`): a sentence or an amount, or a short line where another stood. */
export function differs(before: readonly string[], now: readonly string[]): boolean {
  const came = without(now, before), went = without(before, now);
  if (came.some((m) => m.startsWith("+")) || went.some((m) => m.startsWith("+"))) return true;
  if (!came.length || !went.length) return false;
  const gone = new Set(went), fresh = new Set(came);
  const places = new Set(before.flatMap((m, i) => (gone.has(m) ? [`${before[i - 1] ?? ""}\n${before[i + 1] ?? ""}`] : [])));
  return now.some((m, i) => fresh.has(m) && places.has(`${now[i - 1] ?? ""}\n${now[i + 1] ?? ""}`));
}
const keptOf = (before: readonly string[], now: readonly string[]): number => { const is = new Set(now), was = new Set(before); return was.size ? [...was].filter((m) => is.has(m)).length / was.size : 1; };

// ------------------------------------------------------------------ one reading

/** "Sign in" as a line of its own: on a page that lost most of what it said, the person is no longer signed in. */
const SIGN_IN = /^(?:(?:please\s+)?(?:sign|log)\s?-?in(?:\s+to\s+.{1,40}|\s+or\s+.{1,30})?|anmelden|einloggen|se connecter|connexion|iniciar sesión|acceder|accedi|entrar|iniciar sessão|inloggen|logga in|zaloguj(?: się)?|साइन इन(?: करें)?|உள்நுழைக?|ログイン|登录|로그인)[.!]?$/iu;
export function signedOut(r: Pick<Reading, "lines" | "extra" | "password" | "url" | "check">, kept: number | undefined): boolean {
  if (r.password && wordsOn(r.lines, 200) < 150) return true;
  return kept !== undefined && kept < 0.5 && [...r.lines, ...r.extra].some((l) => SIGN_IN.test(l.trim()));
}
/** What a tab that was loaded again shows instead of the page. */
export const ledTo = (url: string): NonNullable<SignedWatch["out"]> => (looksSignedIn(url) ? "signed_out" : "other");

export interface Look { watch: SignedWatch; /** What to remember to compare with. Absent: as it was. Null: nothing any more. */ marks?: string[] | null }

/**
 * What one reading of the open tab comes to. `front`: the tab is in front of the person since then, and shows what was loaded at `loaded`.
 * What they found when they came or loaded it is no news to them. What came later is, though the tab is in front: they may be away from
 * the computer. The page's words go no further than this function: what comes out is the watch, and marks.
 */
export function readingOf(w: SignedWatch, before: readonly string[] | undefined, r: Pick<Reading, "title" | "lines" | "extra" | "password" | "url" | "check">, o: { now: number; front?: number; loaded?: number }): Look {
  const front = o.front !== undefined, came = Math.max(o.front ?? 0, o.loaded ?? 0), theirs = front && (w.readAt ?? 0) <= came;
  const { out: _o, doubtAt, ...rest } = w, seen: SignedWatch = { ...rest, readAt: o.now, ...(front ? { usedAt: o.now } : {}) };
  if (front && seen.news && seen.news.at < came) delete seen.news;
  if (r.check === "page" || wordsOn(r.lines, 10) < 3) return { watch: { ...w, ...(front ? { usedAt: o.now } : {}) } }; // a check for people, or a page still being drawn: nothing to go by
  const compare = w.rule.kind === "change" || w.rule.not === true, now = compare ? marksOf(r.lines, w.salt) : [], kept = before?.length ? keptOf(before, now) : undefined;
  if (signedOut(r, kept)) { const { readAt: _r, ...was } = seen; return { watch: { ...was, ...(w.readAt ? { readAt: w.readAt } : {}), out: "signed_out" } }; }
  // Nearly nothing of the page is left: half loaded, a notice in its place, or truly another one.
  if (kept !== undefined && kept < 0.25 && !theirs && (doubtAt === undefined || o.now - doubtAt < DOUBT_MS)) return { watch: { ...seen, doubtAt: doubtAt ?? o.now } };
  const told = (watch: SignedWatch): SignedWatch => ({ ...watch, lastAt: o.now, ...(theirs ? {} : { news: watch.news ?? { at: o.now } }) });
  if (w.rule.kind === "change") {
    const news = !!before && differs(before, now);
    return { watch: news ? told({ ...seen, met: false }) : { ...seen, met: false }, marks: now };
  }
  const there = !!lineWith([...r.lines, ...r.extra, r.title], w.rule.words), met = w.rule.not ? !there : there;
  if (w.met === false && met) return { watch: { ...told({ ...seen, met }), status: "done" }, marks: null };
  return { watch: { ...seen, met }, ...(compare ? { marks: now } : {}) };
}

/** Whether the tab may be loaded again now, as far as the watch says. The tab itself is asked in signedWatchRun.ts. */
export function refreshDue(w: SignedWatch, tabUrl: string, loadedAt: number, now: number): boolean {
  return w.status === "on" && w.refresh && !w.out && mayRefresh(tabUrl) && now - Math.max(w.refreshedAt ?? 0, loadedAt) >= REFRESH_MS && now - w.usedAt < REFRESH_FOR_MS;
}
/** Past its last day. */
export const over = (w: SignedWatch, now: number): SignedWatch => (w.status === "on" && w.until <= now ? { ...w, status: "ended" } : w);

// ------------------------------------------------------------------ words

/** What Mini says. The site and the person's own words; never the page's. */
export const signedNotice = (w: SignedWatch): string =>
  w.rule.kind === "change" ? `Something changed on a page you watch at ${w.host}.` : w.rule.not ? `${w.host} no longer says “${w.rule.words}”.` : `${w.host} says “${w.rule.words}” now.`;
/** The same for a row under the page's name. */
export const signedNews = (w: SignedWatch): string => (w.rule.kind === "change" ? "Something changed" : w.rule.not ? `“${w.rule.words}” is gone` : `It says “${w.rule.words}” now`);
