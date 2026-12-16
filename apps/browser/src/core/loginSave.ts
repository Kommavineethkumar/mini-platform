// Offer to save a login (everyday basics): after a form with a password is sent, the Browser offers to keep that login in Vault.
// Pure: the live half (src/loginSave.ts) runs LOGIN_SUBMIT_SCRIPT in the page in front and decides here whether to offer. It sits
// beside "Use saved login" (core/loginOffer.ts) and follows its rules for which pages may be asked.
//
// What the script reads, and when. While the person types, only whether a password box holds something (never what). Once the form
// is sent (a submit, Enter in the form, a press on its button), the sign-in name and the password as they were at that moment, one
// time. Only a password the person typed or pasted counts: one that Vault or the page filled is already known and is never read.
//
// What the Browser cannot know. Vault never tells an app a password, so whether a typed password differs from the saved one is
// decided by Vault when the person presses the offer (it answers created, updated or unchanged). Until then "update" means: the
// Browser knows Vault has a login for this site and name, and the person typed a password instead of filling it.
//
// Plain http. A page that came over `http://` from another computer is never asked and never offered (`savesOverSafeLink`).
import { canOfferLogin, type LoginOfferPage, type LoginOfferTab } from "./loginOffer";
import { hostOf, parseUrl } from "./url";

export const MAX_PASSWORD = 4096;
export const MAX_USERNAME = 500;
/** How many sites the never list and the known list hold; the oldest go first. */
export const MAX_NEVER = 500;
const MAX_KNOWN_SITES = 500;
const MAX_KNOWN_NAMES = 20;

/**
 * The page script. It installs its listeners once per document and answers, as JSON text,
 * `{ filling, retyped, sent }`: a password box holds something; the person typed in one since the last answer; and the login of a
 * form sent since the last answer (handed over once, then forgotten by the page side).
 */
export const LOGIN_SUBMIT_SCRIPT = `(() => {
  const KEY = Symbol.for("mini.loginSave");
  let read = window[KEY];
  if (typeof read !== "function") {
    const typed = new WeakSet();
    const secret = new WeakSet();
    let sent = null;
    let retyped = false;
    const auto = (el) => String(el.getAttribute("autocomplete") || "").toLowerCase();
    const isInput = (el) => !!el && el.tagName === "INPUT";
    const isPw = (el) => isInput(el) && (String(el.type || "").toLowerCase() === "password" || secret.has(el)) && !/one-time-code|cc-/.test(auto(el));
    const boxes = (scope) => Array.from(scope.querySelectorAll("input")).filter((el) => isPw(el) && el.value && !el.disabled);
    const nameOf = (scope, before) => {
      let best = "";
      for (const el of Array.from(scope.querySelectorAll("input"))) {
        if (el === before) break;
        const type = String(el.type || "text").toLowerCase();
        if (isPw(el) || (type !== "text" && type !== "email" && type !== "tel") || !el.value) continue;
        const hint = [auto(el), el.name, el.id].join(" ").toLowerCase();
        if (type === "email" || /user|email|e-mail|login|sign.?in|account|phone/.test(hint)) best = el.value;
        else if (!best) best = el.value;
      }
      return String(best).trim();
    };
    const snap = (scope) => {
      const list = boxes(scope);
      if (!list.length) return null;
      const fresh = list.filter((el) => auto(el).includes("new-password"));
      const n = list.length;
      // New and "again" boxes hold the same text; a change form with no "again" box ends with the new one.
      const pick = n >= 2 && list[n - 1].value === list[n - 2].value ? list[n - 2] : fresh.length ? fresh[0] : list[n - 1];
      if (!typed.has(pick) && !(n >= 2 && typed.has(list[n - 1]) && list[n - 1].value === pick.value)) return null;
      const username = nameOf(scope, list[0]);
      const password = String(pick.value);
      if (password.length > ${MAX_PASSWORD} || username.length > ${MAX_USERNAME}) return null;
      return { username, password };
    };
    const send = (scope) => { const s = snap(scope || document); if (s) sent = s; };
    document.addEventListener("input", (e) => {
      const el = e.target;
      if (!e.isTrusted || !isInput(el)) return;
      if (String(el.type || "").toLowerCase() === "password") secret.add(el);
      if (!isPw(el)) return;
      typed.add(el);
      // More typing after a press: that press was not the sign-in.
      sent = null;
      retyped = true;
    }, true);
    document.addEventListener("submit", (e) => { if (e.isTrusted && e.target && e.target.querySelectorAll) send(e.target); }, true);
    document.addEventListener("keydown", (e) => { if (e.isTrusted && e.key === "Enter" && isInput(e.target)) send(e.target.form); }, true);
    document.addEventListener("click", (e) => {
      const t = e.target;
      const b = e.isTrusted && t && t.closest ? t.closest('button, input[type="submit"], input[type="image"], [role="button"]') : null;
      if (!b) return;
      const form = b.form || b.closest("form");
      const kind = String(b.type || "").toLowerCase();
      // In a form only the control that sends it counts; with no form around the sign-in, any button may be the one.
      if (form && kind !== "submit" && kind !== "image") return;
      send(form);
    }, true);
    read = () => {
      const out = { filling: boxes(document).length > 0, retyped, sent };
      sent = null;
      retyped = false;
      return JSON.stringify(out);
    };
    try { Object.defineProperty(window, KEY, { value: read, enumerable: false, configurable: true }); } catch (_) { return null; }
  }
  return read();
})()`;

export interface SentLogin { username: string; password: string }
export interface SubmitRead { filling: boolean; retyped: boolean; sent: SentLogin | null }

/** What the script answered, as untrusted input: JSON text or an object. Anything else reads as "nothing". */
export function readSubmit(raw: unknown): SubmitRead {
  let v: unknown = raw;
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { v = null; } }
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const s = o.sent && typeof o.sent === "object" ? (o.sent as Record<string, unknown>) : null;
  const ok = !!s && typeof s.username === "string" && typeof s.password === "string" && s.password.length > 0
    && s.password.length <= MAX_PASSWORD && s.username.length <= MAX_USERNAME;
  return { filling: o.filling === true, retyped: o.retyped === true, sent: ok && s ? { username: String(s.username).trim(), password: String(s.password) } : null };
}

export interface SaveTab extends LoginOfferTab { private?: boolean }

/**
 * Whether a login typed on this page may be offered to Vault. Vault keeps one login per site and name, whatever the page's scheme,
 * and the Browser cannot ask it which scheme a login came from. So a plain `http://` page is never offered: anyone on the network
 * can change such a page, and a save from it would replace the password saved from the site's `https://` pages. A page this
 * computer serves itself (`localhost`, `127.x.x.x`, `[::1]`) crosses no network and is offered as before.
 */
export function savesOverSafeLink(url: string): boolean {
  const u = parseUrl(url);
  if (!u) return false;
  if (u.protocol === "https:") return true;
  if (u.protocol !== "http:") return false;
  const host = u.host.toLowerCase().replace(/:\d*$/, "");
  return host === "localhost" || host.endsWith(".localhost") || host === "[::1]" || /^127(\.\d{1,3}){3}$/.test(host);
}

/**
 * Whether the page may be asked about a sent sign-in form at all. Never a private tab, an agent's tab, or a site the person marked
 * "never": there the script does not run, so nothing typed is read. A loading page is still asked, because a form that was just
 * sent leaves through one.
 */
export function canReadSubmit(tab: SaveTab | null | undefined, page: LoginOfferPage | undefined, never: readonly string[]): boolean {
  if (!tab || tab.private || !savesOverSafeLink(tab.url)) return false;
  if (!canOfferLogin(tab, page ? { ...page, loading: false } : page)) return false;
  const host = hostOf(tab.url);
  return !!host && !never.includes(host);
}

export type SaveKind = "save" | "update";
/** The offer. It names the tab, the site and the sign-in name, and never holds the password. */
export interface SaveOffer { tabId: string; host: string; username: string; kind: SaveKind }
/** Sign-in names the Browser knows Vault holds, by site: learned from Vault's own answers to a save, never read from Vault. */
export type KnownLogins = Readonly<Record<string, readonly string[]>>;

/** The names known for a site. Only the list's own entries count: a site called "constructor" has none. */
const namesFor = (known: KnownLogins, host: string): readonly string[] => (Object.hasOwn(known, host) ? known[host] ?? [] : []);

/** The offer for a form that was just sent, or null. "update" when Vault is known to hold a login for this site and name. */
export function saveOfferFor(tab: SaveTab | null | undefined, page: LoginOfferPage | undefined, sent: SentLogin | null, known: KnownLogins, never: readonly string[]): SaveOffer | null {
  if (!tab || !sent?.password || !canReadSubmit(tab, page, never)) return null;
  const host = hostOf(tab.url);
  const names = namesFor(known, host);
  return { tabId: tab.id, host, username: sent.username, kind: names.includes(sent.username) ? "update" : "save" };
}

const cleanHost = (h: unknown): string => (typeof h === "string" ? h.trim().toLowerCase() : "");

/** The stored never list, as untrusted input. */
export function readNever(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const h of raw.map(cleanHost)) if (h && h.length <= 253 && !out.includes(h)) out.push(h);
  return out.slice(-MAX_NEVER);
}
/** "Never for this site". */
export function neverFor(list: readonly string[], host: string): string[] {
  const h = cleanHost(host);
  if (!h) return [...list];
  return [...list.filter((x) => x !== h), h].slice(-MAX_NEVER);
}
/** Takes a site off the never list. */
export const offerAgain = (list: readonly string[], host: string): string[] => list.filter((x) => x !== cleanHost(host));

/** The stored known names, as untrusted input. */
export function readKnown(raw: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>).slice(-MAX_KNOWN_SITES)) {
    const host = cleanHost(key);
    if (!host || !Array.isArray(value)) continue;
    const names = [...new Set(value.filter((n): n is string => typeof n === "string" && n.length <= MAX_USERNAME))].slice(-MAX_KNOWN_NAMES);
    if (names.length) out[host] = names;
  }
  return out;
}
/** Vault answered that it holds a login for this site and name. */
export function knowLogin(known: KnownLogins, host: string, username: string): Record<string, string[]> {
  const h = cleanHost(host);
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(known)) if (k !== h) out[k] = [...v];
  if (!h) return out;
  const before = namesFor(known, h);
  out[h] = [...before.filter((n) => n !== username), username].slice(-MAX_KNOWN_NAMES);
  const keys = Object.keys(out);
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_KNOWN_SITES))) delete out[k];
  return out;
}

/** What Vault's `vault.login.save.v1` answers. */
export type SaveStatus = "created" | "updated" | "unchanged";
export const readSaveStatus = (raw: unknown): SaveStatus | null => (raw === "created" || raw === "updated" || raw === "unchanged" ? raw : null);

/** The words. */
export const saveOfferLabel = (kind: SaveKind): string => (kind === "update" ? "Update saved login" : "Save login");
export const saveOfferTitle = (o: Pick<SaveOffer, "host" | "kind">): string =>
  o.kind === "update" ? `Update the saved login for ${o.host} in Vault` : `Save this login for ${o.host} to Vault`;
export function saveOfferQuestion(o: SaveOffer): string {
  const name = o.username ? ` ${o.username}` : "";
  return o.kind === "update" ? `Update the saved password of${name || " the login"} for ${o.host} in Vault?` : `Save the login${name} for ${o.host} to Vault?`;
}
export const SAVE_OFFER_NOTE = "Mini asks you before Vault changes. Vault keeps one login per site and name, and changes a saved password only when it differs.";
/** Shown while Mini asks the person about the save (the same words as the saved-login list). */
export const SAVE_WAITING = "Waiting for your approval…";
export const savedToast = (status: SaveStatus): string =>
  status === "created" ? "Login saved to Vault" : status === "updated" ? "Password updated in Vault" : "Vault already has this login. Nothing changed.";
export const neverToast = (host: string): string => `Mini will not offer to save logins for ${host}. Change this in Site information.`;
export const NEVER_ROW = "Mini does not offer to save logins for this site.";
