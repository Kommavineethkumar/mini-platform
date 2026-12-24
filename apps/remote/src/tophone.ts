// Send to my phone, the pure model both ends share: the Remote view on the computer (ui/SentToPhone.tsx), the computer's shell
// (ui/shell/src/state/toPhoneStore.ts) and the phone's cards (ui/FromComputer.tsx).
//
// Any app's "Send to…" can name Remote ("Send to my phone", intents `share.url` and `share.text`). The Remote view reads what
// came as untrusted data, keeps a link's address or a text's words, and asks the shell to hold it. The shell publishes the few
// held items in the Remote state it already publishes, as one more status item (`TOPHONE_STATUS`), so a paired phone that is not
// connected now finds them when it next connects. The phone only shows them: nothing opens there by itself.
//
// Wire: the existing Remote commands only, as `focus_app {appId: "core", viewId: "tophone", openIfClosed: false, params}`, which
// the host hands to the desktop shell as `remote.command` and opens nothing. `send` and `takeback` count only from this computer;
// `seen` and `done` only from a paired phone (the host marks those `via: "paired"`). No new endpoint, capability or scope.
import { parseIntentBack } from "@mini/sdk";
import type { IntentBack } from "@mini/types";
import type { RemoteCommand } from "./protocol";

export const TOPHONE_STATUS = "core.tophone";
export const TOPHONE_VIEW = "tophone";
/** Held at once; the oldest goes when one more is sent. */
export const MAX_ITEMS = 5;
export const TITLE_MAX = 120;
/** The longest text that travels; a longer one is cut and both ends say so. Every snapshot carries the held items, so this is small. */
export const TEXT_MAX = 4000;
/** A longer address is refused, never cut: a cut address is another address. */
export const URL_MAX = 2000;
export const NAME_MAX = 40;
/** An item nobody pressed Done on is removed after this long. */
export const KEEP_MS = 3 * 86_400_000;
/** How long the computer remembers that the phone pressed Done. */
export const DONE_KEEP_MS = 86_400_000;

export interface SeenBy { phone: string; at: number }
interface ItemBase { id: string; title: string; from: string; at: number; seen?: SeenBy }
export interface LinkItem extends ItemBase { kind: "link"; url: string }
export interface TextItem extends ItemBase { kind: "text"; text: string; cut?: true }
export type PhoneItem = LinkItem | TextItem;
export interface DoneItem { id: string; phone: string; at: number }
export interface ToPhone { v: 1; items: PhoneItem[]; done: DoneItem[] }

/** What the view asks the shell to hold. `app`: the sending app's id, which the host told the view; the shell puts its name on. */
export type SendItem = { id: string; title: string; app: string; /** The way back to it in that app, for the shell alone: it never travels to a phone. */ back?: IntentBack } & ({ kind: "link"; url: string } | { kind: "text"; text: string; cut?: true });
export type ToPhoneWire =
  | { tophone: 1; kind: "send"; item: SendItem }
  | { tophone: 1; kind: "takeback"; id: string }
  /** "Take this with me": the shell asks the view in front what it shows, and holds that. */
  | { tophone: 1; kind: "take" }
  /** `open`: the person opened it there, or ticked or copied something in it, so it is what they can carry on with. */
  | { tophone: 1; kind: "seen" | "done" | "open"; id: string; phone: string };

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const APP = /^[A-Za-z0-9._-]{1,120}$/;
const time = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

// ---------------------------------------------------------------- words and links

/** A control, format or direction-override character (line breaks and tabs are kept by `cleanText`). */
const hidden = (c: number) => c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x061c || (c >= 0x200b && c <= 0x200f) || (c >= 0x2028 && c <= 0x202e) || (c >= 0x2060 && c <= 0x2069) || c === 0xfeff;

/** Cut to `max` without leaving half a character. */
function cutAt(s: string, max: number): string {
  if (s.length <= max) return s;
  const end = s.charCodeAt(max - 1);
  return s.slice(0, end >= 0xd800 && end <= 0xdbff ? max - 1 : max);
}

/** One line of plain words, cut to `max`. */
export function oneLine(raw: unknown, max: number): string {
  if (typeof raw !== "string") return "";
  let out = "";
  for (const ch of raw.slice(0, max * 8)) out += hidden(ch.codePointAt(0) ?? 0) ? " " : ch;
  const one = out.replace(/\s+/g, " ").trim();
  return one.length > max ? `${cutAt(one, max - 1).trimEnd()}…` : one;
}

/** Plain text with its lines kept: no hidden or direction characters, no trailing space, cut to TEXT_MAX. */
export function cleanText(raw: unknown): { text: string; cut: boolean } {
  if (typeof raw !== "string") return { text: "", cut: false };
  // A joiner (U+200D) holds an emoji together, so it stays.
  let out = "";
  for (const ch of raw.slice(0, TEXT_MAX * 4).replace(/\r\n?/g, "\n")) {
    const c = ch.codePointAt(0) ?? 0;
    if (ch === "\n" || ch === "\t" || c === 0x200d || !hidden(c)) out += ch;
  }
  const whole = out.split("\n").map((l) => l.trimEnd()).join("\n").replace(/\n{4,}/g, "\n\n\n").replace(/^\n+/, "").trimEnd();
  const text = cutAt(whole, TEXT_MAX).trimEnd();
  return { text, cut: whole.length > TEXT_MAX || raw.length > TEXT_MAX * 4 };
}

export type LinkCheck = { ok: true; url: string } | { ok: false; why: "not-web" | "too-long" | "sign-in" };

/** A web address and nothing else: http(s), no name or password in it, not too long. */
export function checkLink(raw: unknown): LinkCheck {
  if (typeof raw !== "string") return { ok: false, why: "not-web" };
  const s = raw.trim();
  if (!/^https?:\/\/[^/?#\\\s]/i.test(s)) return { ok: false, why: "not-web" };
  if (s.length > URL_MAX) return { ok: false, why: "too-long" };
  if (/[\s\\]/.test(s) || [...s].some((ch) => hidden(ch.codePointAt(0) ?? 0))) return { ok: false, why: "not-web" };
  let u: URL;
  try { u = new URL(s); } catch { return { ok: false, why: "not-web" }; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false, why: "not-web" };
  // "https://bank.example@elsewhere.test" opens elsewhere.test: an address with a name before the site is not passed on.
  if (u.username || u.password) return { ok: false, why: "sign-in" };
  return u.href.length > URL_MAX ? { ok: false, why: "too-long" } : { ok: true, url: u.href };
}
/** `raw` as a web address, or null. */
export const webLink = (raw: unknown): string | null => { const c = checkLink(raw); return c.ok ? c.url : null; };
/** The site a link opens, as the browser reads it ("example.com"). */
export function siteOf(url: string): string {
  try { return new URL(url).host.replace(/^www\./, ""); } catch { return ""; }
}

// ---------------------------------------------------------------- what an app sent (on the computer)

export function newItemId(rand: () => number = Math.random, now = Date.now()): string {
  return `tp_${now.toString(36)}${Array.from({ length: 8 }, () => Math.floor(rand() * 36).toString(36)).join("")}`;
}

const REFUSED: Record<"not-web" | "too-long" | "sign-in" | "empty", string> = {
  "not-web": "Only web links and text can go to your phone. This one was not sent.",
  "too-long": "This link is too long to send to your phone. It was not sent.",
  "sign-in": "This link has a user name or password in it, so it was not sent.",
  empty: "There was no text in it, so nothing was sent.",
};

/** The first line with words in it, as a title: list marks and heading marks left out. */
function titleFrom(text: string): string {
  for (const l of text.split("\n")) {
    const t = oneLine(l.replace(/^\s*(#{1,6}\s+|[-*+]\s+(\[[ xX]\]\s*)?|\d+[.)]\s+)/, ""), TITLE_MAX);
    if (t) return t;
  }
  return "";
}

/** Read a `share.url` or `share.text` hand-off. A text that is only a web address goes as a link. The excerpt of a page stays here. */
export function readShare(intent: string, data: unknown, app: string | undefined, id: string): { ok: true; item: SendItem } | { ok: false; reason: string } {
  const d = isObj(data) ? data : {};
  const base = { id, app: typeof app === "string" && APP.test(app) ? app : "" };
  const title = oneLine(d.title, TITLE_MAX);
  if (intent === "share.url") {
    const l = checkLink(d.url);
    if (!l.ok) return { ok: false, reason: REFUSED[l.why] };
    return { ok: true, item: { ...base, kind: "link", title: title && title !== l.url ? title : siteOf(l.url), url: l.url } };
  }
  if (intent !== "share.text") return { ok: false, reason: REFUSED["not-web"] };
  const url = webLink(d.text);
  if (url) return { ok: true, item: { ...base, kind: "link", title: title && title !== url ? title : siteOf(url), url } };
  const { text, cut } = cleanText(d.text);
  if (!text.trim()) return { ok: false, reason: REFUSED.empty };
  return { ok: true, item: { ...base, kind: "text", title: title || titleFrom(text) || "Text", text, ...(cut ? { cut: true as const } : {}) } };
}

// ---------------------------------------------------------------- what the shell holds and publishes

export const emptyToPhone = (): ToPhone => ({ v: 1, items: [], done: [] });

const sameThing = (a: PhoneItem, b: PhoneItem) => a.kind === b.kind && (a.kind === "link" ? a.url === (b as LinkItem).url : a.text === (b as TextItem).text && a.title === b.title);

/** Hold one more, newest first. The same thing sent again replaces the older copy; the oldest goes when there are too many. */
export function hold(s: ToPhone, item: PhoneItem): ToPhone {
  return { ...s, items: [item, ...s.items.filter((x) => x.id !== item.id && !sameThing(x, item))].slice(0, MAX_ITEMS) };
}
export const takeBack = (s: ToPhone, id: string): ToPhone => (s.items.some((x) => x.id === id) ? { ...s, items: s.items.filter((x) => x.id !== id) } : s);
/** The phone showed it. The first phone to do so is the one named. */
export const markSeen = (s: ToPhone, id: string, phone: string, now: number): ToPhone =>
  s.items.some((x) => x.id === id && !x.seen) ? { ...s, items: s.items.map((x) => (x.id === id ? { ...x, seen: { phone, at: now } } : x)) } : s;
/** The person pressed Done on the phone: it goes from both ends. */
export const markDone = (s: ToPhone, id: string, phone: string, now: number): ToPhone =>
  s.items.some((x) => x.id === id)
    ? { ...s, items: s.items.filter((x) => x.id !== id), done: [{ id, phone, at: now }, ...s.done.filter((x) => x.id !== id)].slice(0, MAX_ITEMS) }
    : s;
/** What is still kept at `now` (the same object when nothing went). A time from the future is not trusted to keep an item longer. */
export function unexpired(s: ToPhone, now: number): ToPhone {
  const items = s.items.filter((x) => Math.abs(now - x.at) < KEEP_MS);
  const done = s.done.filter((x) => Math.abs(now - x.at) < DONE_KEEP_MS);
  return items.length === s.items.length && done.length === s.done.length ? s : { ...s, items, done };
}
/** When the next thing runs out, or null. */
export function nextExpiry(s: ToPhone): number | null {
  const at = [...s.items.map((x) => x.at + KEEP_MS), ...s.done.map((x) => x.at + DONE_KEEP_MS)];
  return at.length ? Math.min(...at) : null;
}

function parseItem(raw: unknown): PhoneItem | null {
  if (!isObj(raw) || typeof raw.id !== "string" || !ID.test(raw.id)) return null;
  const title = oneLine(raw.title, TITLE_MAX);
  const seen = isObj(raw.seen) ? { seen: { phone: oneLine(raw.seen.phone, NAME_MAX) || "your phone", at: time(raw.seen.at) } } : {};
  const base = { id: raw.id, from: oneLine(raw.from, NAME_MAX), at: time(raw.at), ...seen };
  if (raw.kind === "link") {
    const url = webLink(raw.url);
    return url ? { ...base, kind: "link", title: title || siteOf(url), url } : null;
  }
  if (raw.kind !== "text") return null;
  const { text, cut } = cleanText(raw.text);
  return text.trim() ? { ...base, kind: "text", title: title || "Text", text, ...(raw.cut === true || cut ? { cut: true as const } : {}) } : null;
}

/** What is held, read back (from storage, or on the phone after it crossed the host and maybe a relay). Null when it is not one. */
export function parseToPhone(raw: unknown): ToPhone | null {
  if (!isObj(raw) || raw.v !== 1 || !Array.isArray(raw.items)) return null;
  const items: PhoneItem[] = [];
  for (const r of raw.items.slice(0, MAX_ITEMS)) { const x = parseItem(r); if (x && !items.some((y) => y.id === x.id)) items.push(x); }
  const done: DoneItem[] = [];
  for (const r of Array.isArray(raw.done) ? raw.done.slice(0, MAX_ITEMS) : []) {
    if (isObj(r) && typeof r.id === "string" && ID.test(r.id)) done.push({ id: r.id, phone: oneLine(r.phone, NAME_MAX) || "your phone", at: time(r.at) });
  }
  return { v: 1, items, done };
}

/** The status item that carries what is held in the shell's Remote state. */
export const toPhoneItem = (d: ToPhone) => ({ appId: TOPHONE_STATUS, appName: "Send to my phone", icon: "phone", tophone: d });

/** Split the shell's status items into what is held for the phone and the items the top bar shows. */
export function takeToPhone<T>(items: readonly T[]): { digest: ToPhone | null; rest: T[] } {
  let digest: ToPhone | null = null;
  const rest: T[] = [];
  for (const it of items) {
    if (isObj(it) && it.appId === TOPHONE_STATUS) { digest ??= parseToPhone(it.tophone); continue; }
    rest.push(it);
  }
  return { digest, rest };
}

// ---------------------------------------------------------------- the wire, read on the computer

/** One of the messages, or null. `paired` is the host's word that a paired phone sent it; a phone can never send or take back. */
export function parseToPhoneWire(raw: unknown, paired: boolean): ToPhoneWire | null {
  if (!isObj(raw) || raw.tophone !== 1) return null;
  if (paired) {
    if ((raw.kind !== "seen" && raw.kind !== "done" && raw.kind !== "open") || typeof raw.id !== "string" || !ID.test(raw.id)) return null;
    return { tophone: 1, kind: raw.kind, id: raw.id, phone: oneLine(raw.phone, NAME_MAX) || "your phone" };
  }
  if (raw.kind === "take") return { tophone: 1, kind: "take" };
  if (raw.kind === "takeback") return typeof raw.id === "string" && ID.test(raw.id) ? { tophone: 1, kind: "takeback", id: raw.id } : null;
  if (raw.kind !== "send" || !isObj(raw.item)) return null;
  const x = parseItem(raw.item);
  if (!x) return null;
  const app = typeof raw.item.app === "string" && APP.test(raw.item.app) ? raw.item.app : "";
  const back = parseIntentBack(raw.item.back), base = { id: x.id, title: x.title, app, ...(back ? { back } : {}) };
  return { tophone: 1, kind: "send", item: x.kind === "link" ? { ...base, kind: "link", url: x.url } : { ...base, kind: "text", text: x.text, ...(x.cut ? { cut: true as const } : {}) } };
}

/** The held item a send becomes: the shell says when, and the sending app's name. */
export function heldItem(s: SendItem, from: string, now: number): PhoneItem {
  const base = { id: s.id, title: s.title, from: oneLine(from, NAME_MAX), at: now };
  return s.kind === "link" ? { ...base, kind: "link", url: s.url } : { ...base, kind: "text", text: s.text, ...(s.cut ? { cut: true as const } : {}) };
}

/** The Remote command that carries one: a core focus the host forwards to the desktop shell, opening nothing. */
export const toPhoneCommand = (params: ToPhoneWire): Extract<RemoteCommand, { op: "focus_app" }> => ({ op: "focus_app", appId: "core", viewId: TOPHONE_VIEW, openIfClosed: false, target: "host", params });

// ---------------------------------------------------------------- what the computer says

/** Which phones can show it: `none` paired now (none yet, or the time one was paired for is over); `cannot`: paired only for approvals or some apps, which never get it; `quiet`: read only, so it cannot say it was seen. */
export type PhoneReach = "unknown" | "none" | "cannot" | "quiet" | "yes";
export function reachOf(p: { devices?: readonly unknown[]; scope?: string } | null): PhoneReach {
  if (!p) return "unknown";
  if (!p.devices?.length) return "none";
  if (p.scope === "approvals_only" || p.scope === "selected_apps") return "cannot";
  return p.scope === "read_only" ? "quiet" : "yes";
}

/** Where one held item is, in a sentence. `until`: when the last paired phone loses its access, in words (phones.ts). */
export function whereItIs(x: Pick<PhoneItem, "seen">, reach: PhoneReach, until?: string): string {
  if (x.seen) return `Seen on ${x.seen.phone}.`;
  switch (reach) {
    case "none": return "No phone is paired now. Kept here for the next one you pair.";
    case "cannot": return "Your phone was paired for less than full access, so it does not show this.";
    case "quiet": return "On its way. A phone that can only read does not say when it was seen.";
    default: return until ? `On its way. Open Mini on your phone by ${until} to see it.` : "On its way. It shows when your phone opens Mini.";
  }
}

/** "iPhone", "iPad", "Android phone", or "your phone" when the browser does not say. */
export function phoneWord(ua: string): string {
  if (/iPhone|iPod/i.test(ua)) return "iPhone";
  if (/iPad/i.test(ua)) return "iPad";
  if (/Android/i.test(ua)) return /Mobile/i.test(ua) ? "Android phone" : "Android tablet";
  return "your phone";
}

// ---------------------------------------------------------------- a list, ticked on the phone

export interface TextLine { text: string; /** A "- [ ]" line. */ box?: { indent: number; done: boolean }; /** A "# " line, without its marks. */ head?: true }
const BOX = /^(\s*)[-*+]\s+\[([ xX])\]\s+(.*\S)\s*$/;

/** The lines of a text, with its "- [ ]" lines as boxes. `flipped`: the lines the person pressed on this phone. */
export function linesOf(text: string, flipped: readonly number[] = []): TextLine[] {
  return text.split("\n").map((l, i) => {
    const m = BOX.exec(l);
    if (!m) { const h = /^#{1,6}\s+(\S.*)$/.exec(l); return h ? { text: h[1] ?? "", head: true as const } : { text: l }; }
    return { text: m[3] ?? "", box: { indent: Math.min(4, Math.floor((m[1] ?? "").replace(/\t/g, "  ").length / 2)), done: (m[2] !== " ") !== flipped.includes(i) } };
  });
}
/** The text with the person's ticks in it, for Copy and Share. */
export function withTicks(text: string, flipped: readonly number[]): string {
  return text.split("\n").map((l, i) => (flipped.includes(i) && BOX.test(l) ? l.replace(/\[([ xX])\]/, (_, c: string) => (c === " " ? "[x]" : "[ ]")) : l)).join("\n");
}
