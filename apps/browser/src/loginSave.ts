// Offer to save a login (everyday basics): the live half of core/loginSave.ts. While the Browser is on screen and the tab in front
// shows a web page that may be asked (never a private tab, an agent's tab or a site marked "never"), it runs the page script every
// so often. The script answers only "a password is being typed" until a form is sent; then it hands over that login once, and
// `saveOffer` holds the offer the address bar draws. Pressing it saves through Vault's `vault.login.save.v1`, which Mini asks the
// person about and which decides between a new login and a changed password.
//
// The password. It lives in one variable of this module, from the moment the form is sent until the person answers (Save, Not now,
// Never for this site), the tab closes, the person goes on typing, or SAVE_OFFER_TTL_MS passes. It is never put in a signal, a log,
// a message or storage; what is stored is the never list and, per site, the sign-in names Vault said it holds.
import { signal } from "@preact/signals";
import {
  LOGIN_SUBMIT_SCRIPT, canReadSubmit, knowLogin, neverFor, offerAgain, readKnown, readNever, readSaveStatus, readSubmit, saveOfferFor,
  type KnownLogins, type SaveOffer, type SaveStatus, type SaveTab,
} from "./core/loginSave";
import type { LoginOfferPage } from "./core/loginOffer";
import { KV } from "./core/types";
import { hostOf } from "./core/url";
import { mini } from "./mini";
import { cover, evalIn, pages, visible } from "./pages";
import { activeTab, tabs } from "./state";

/** How often the page is asked while a password is being typed; otherwise every SAVE_IDLE_TICKS-th time. */
export const SAVE_POLL_MS = 250;
export const SAVE_IDLE_TICKS = 3;
/** An offer nobody answered is forgotten, with its password, after this long. */
export const SAVE_OFFER_TTL_MS = 3 * 60_000;
export const SAVE_ACTION = "vault.login.save.v1";

/** The offer waiting for an answer, or null. It never holds the password. */
export const saveOffer = signal<SaveOffer | null>(null);
/** Sites the person marked "Never for this site". */
export const neverSites = signal<string[]>([]);

let password: string | null = null;
let offeredAt = 0;
let known: KnownLogins = {};
/** Where the page in front was when it last sat still (not loading): the site a sent form belongs to. */
let settled: { tabId: string; wvId?: string; url: string } | null = null;

export interface LoginSaveDeps {
  tab(): SaveTab | null;
  page(tabId: string): LoginOfferPage | undefined;
  shown(): boolean;
  ask(tabId: string): Promise<unknown>;
  /** Whether the tab an offer belongs to is still open. */
  tabOpen(tabId: string): boolean;
  now(): number;
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<unknown>;
  save(login: { site: string; username: string; password: string }): Promise<unknown>;
}

const live: LoginSaveDeps = {
  tab: () => activeTab.peek(),
  page: (id) => { const p = pages.peek()[id]; return p && { wvId: p.wvId, loading: p.loading, failed: p.failed, offscreen: p.adapter === "offscreen" }; },
  shown: () => visible.peek() && !cover.peek(),
  ask: (id) => evalIn(id, LOGIN_SUBMIT_SCRIPT),
  tabOpen: (id) => tabs.peek().tabs.some((t) => t.id === id),
  now: () => Date.now(),
  get: (key) => mini.kv.get<unknown>(key),
  set: (key, value) => mini.kv.set(key, value),
  save: (login) => mini.call(SAVE_ACTION, login),
};

/** Forget the offer and its password. */
function forget(): void {
  password = null;
  offeredAt = 0;
  if (saveOffer.peek()) saveOffer.value = null;
}

/** Tests: whether a password is held right now. */
export const holdsPassword = (): boolean => password !== null;

/** Read the never list and the known names (once, at start). A store that cannot be read leaves both empty. */
export async function loadLoginSave(d: LoginSaveDeps = live): Promise<void> {
  const [n, k] = await Promise.all([d.get(KV.loginSaveNever).catch(() => undefined), d.get(KV.loginSaveKnown).catch(() => undefined)]);
  neverSites.value = readNever(n);
  known = readKnown(k);
}

/** One look. Answers whether a password is being typed on the page in front (so the next look comes sooner). */
export async function checkSubmit(d: LoginSaveDeps = live, current = () => true): Promise<boolean> {
  if (!current()) return false;
  const offer = saveOffer.peek();
  if (offer && (d.now() - offeredAt > SAVE_OFFER_TTL_MS || !d.tabOpen(offer.tabId))) forget();
  const tab = d.tab();
  const page = tab ? d.page(tab.id) : undefined;
  if (!tab || !d.shown() || !canReadSubmit(tab, page, neverSites.peek())) return false;
  const wvId = page?.wvId;
  // While the page loads, the tab's address may already be the next page's: only a page that sits still names its site.
  if (!page?.loading) settled = { tabId: tab.id, wvId, url: tab.url };
  let raw: unknown = null;
  try { raw = await d.ask(tab.id); } catch { return false; }
  if (!current()) return false;
  const read = readSubmit(raw);
  const now = d.tab();
  // The answer belongs to the page that was asked: another tab in front, or another page in this one, and it is dropped.
  if (!now || now.id !== tab.id || d.page(now.id)?.wvId !== wvId) return false;
  if (read.retyped && saveOffer.peek()?.tabId === tab.id) forget();
  if (read.sent) {
    // The site comes from the Browser's own record of the tab, never from the page. A page that is leaving is trusted only
    // while the tab's address is still on the site it sat on; once the address names another site, the form is dropped.
    const sat = settled && settled.tabId === tab.id && settled.wvId === wvId ? hostOf(settled.url) : "";
    const next = sat && sat === hostOf(now.url) ? saveOfferFor(now, page, read.sent, known, neverSites.peek()) : null;
    if (next) {
      password = read.sent.password;
      offeredAt = d.now();
      saveOffer.value = next;
    }
  }
  return read.filling;
}

let saving = false;

/**
 * The person pressed Save (or Update): hand the login to Vault. Answers what Vault did, or null when there was nothing to save.
 * A refusal by the person ends the offer; any other failure keeps it for another try until it runs out.
 */
export async function acceptSave(d: LoginSaveDeps = live): Promise<SaveStatus | null> {
  const offer = saveOffer.peek();
  const secret = password;
  if (!offer || secret === null || saving) return null;
  saving = true;
  try {
    const answer = await d.save({ site: offer.host, username: offer.username, password: secret });
    const status = readSaveStatus(answer && typeof answer === "object" ? (answer as { status?: unknown }).status : undefined);
    if (!status) throw new Error("Vault did not say whether the login was saved.");
    if (saveOffer.peek() === offer) forget();
    known = knowLogin(known, offer.host, offer.username);
    await d.set(KV.loginSaveKnown, known).catch(() => {});
    return status;
  } catch (e) {
    const code = e && typeof e === "object" && "code" in e ? (e as { code?: unknown }).code : undefined;
    if (code === "request_denied" && saveOffer.peek() === offer) forget();
    throw e;
  } finally { saving = false; }
}

/** "Not now": forget this login. The next sign-in on the site may be offered again. */
export function declineSave(): void { forget(); }

/** "Never for this site": forget this login and stop asking the site's pages. Answers the site, for the Undo. */
export async function neverSave(d: LoginSaveDeps = live): Promise<string | null> {
  const offer = saveOffer.peek();
  if (!offer) return null;
  forget();
  neverSites.value = neverFor(neverSites.peek(), offer.host);
  await d.set(KV.loginSaveNever, neverSites.peek()).catch(() => {});
  return offer.host;
}

/** Take a site off the never list (the Undo, and the site panel). */
export async function offerSaveAgain(host: string, d: LoginSaveDeps = live): Promise<void> {
  const next = offerAgain(neverSites.peek(), host);
  if (next.length === neverSites.peek().length) return;
  neverSites.value = next;
  await d.set(KV.loginSaveNever, next).catch(() => {});
}

/** Start looking (once per view). Returns a function that stops and forgets. */
export function startLoginSave(d: LoginSaveDeps = live, every: (fn: () => void, ms: number) => () => void = (fn, ms) => { const h = setInterval(fn, ms); return () => clearInterval(h); }): () => void {
  let busy = false;
  let stopped = false;
  let armed = false;
  let count = 0;
  const current = () => !stopped;
  // No page is asked before the never list is read: a site on it must not be asked even once.
  let loaded = false;
  void loadLoginSave(d).finally(() => { loaded = true; });
  const tick = () => {
    if (busy || stopped || !loaded) return;
    if (!armed && count++ % SAVE_IDLE_TICKS !== SAVE_IDLE_TICKS - 1) return;
    busy = true;
    void checkSubmit(d, current).then((filling) => { armed = filling; }, () => { armed = false; }).finally(() => { busy = false; });
  };
  const stop = every(tick, SAVE_POLL_MS);
  return () => {
    if (stopped) return;
    stopped = true;
    stop();
    forget();
  };
}

/** Tests: start from nothing. */
export function resetLoginSave(): void { forget(); known = {}; settled = null; saving = false; neverSites.value = []; }
