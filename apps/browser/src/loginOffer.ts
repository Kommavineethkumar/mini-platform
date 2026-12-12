// Flow BRW-31, autofill a login from the Vault: the live half of the offer (core/loginOffer.ts). While the Browser is on screen and the
// tab in front shows a loaded web page, it asks the page every LOGIN_POLL_MS which kind of sign-in field has focus (only the kind, never
// what is typed), and `loginOffer` holds the offer the address bar and the band draw. Nothing is read from the Vault until the person
// presses the offer: then ui/LoginOffer.tsx lists the site's saved logins (the Vault asks per use) and fills the one they pick.
import { signal } from "@preact/signals";
import { LOGIN_FIELD_SCRIPT, canOfferLogin, dismissKey, loginOfferFor, readLoginField, type LoginOffer } from "./core/loginOffer";
import { cover, evalIn, pages, visible } from "./pages";
import { activeTab } from "./state";

export const LOGIN_POLL_MS = 700;

/** The offer for the tab in front, or null. */
export const loginOffer = signal<LoginOffer | null>(null);
/** Pages where the person said Not now (tab and address). Memory only. */
const dismissed = new Set<string>();

export interface LoginOfferDeps {
  tab(): { id: string; url: string; agent?: boolean } | null;
  page(tabId: string): { wvId?: string; loading?: boolean; failed?: string; offscreen?: boolean } | undefined;
  shown(): boolean;
  ask(tabId: string): Promise<unknown>;
}

const live: LoginOfferDeps = {
  tab: () => activeTab.peek(),
  page: (id) => { const p = pages.peek()[id]; return p && { wvId: p.wvId, loading: p.loading, failed: p.failed, offscreen: p.adapter === "offscreen" }; },
  shown: () => visible.peek() && !cover.peek(),
  ask: (id) => evalIn(id, LOGIN_FIELD_SCRIPT),
};

/** While the list of logins is open the offer stays as it was: the list covers the page, which then cannot be asked. */
let held = 0;
export function holdLoginOffer(): () => void {
  held++;
  let done = false;
  return () => { if (!done) { done = true; held--; } };
}

/** One look: ask the page in front, then set (or clear) the offer. A page that does not answer clears it. */
export async function checkLoginField(d: LoginOfferDeps = live, current = () => true): Promise<void> {
  if (!current() || held > 0) return;
  const tab = d.tab();
  const page = tab ? d.page(tab.id) : undefined;
  const wvId = page?.wvId;
  if (!tab || !d.shown() || !canOfferLogin(tab, page)) { set(null); return; }
  let field = null;
  try { field = readLoginField(await d.ask(tab.id)); } catch { field = null; }
  if (!current() || held > 0) return;
  const now = d.tab();
  const shownPage = now ? d.page(now.id) : undefined;
  // A same-address reload may replace the page without changing the tab's URL.
  if (!now || now.id !== tab.id || now.url !== tab.url || !d.shown() || shownPage?.wvId !== wvId) {
    const offered = loginOffer.peek();
    if (offered?.tabId === tab.id && offered.url === tab.url) set(null);
    return;
  }
  set(loginOfferFor(now, shownPage, field, dismissed));
}

function set(next: LoginOffer | null) {
  const cur = loginOffer.peek();
  if (cur === next || (cur && next && cur.tabId === next.tabId && cur.url === next.url && cur.field === next.field)) return;
  loginOffer.value = next;
}

/** "Not now": no offer on this page of this tab again (until it moves to another address). */
export function dismissLoginOffer(): void {
  const cur = loginOffer.peek();
  if (!cur) return;
  dismissed.add(dismissKey(cur.tabId, cur.url));
  // Memory only, and bounded: the oldest answers go first.
  while (dismissed.size > 200) dismissed.delete(dismissed.values().next().value as string);
  set(null);
}

/** Start looking (once per view). Returns a function that stops. */
export function startLoginOffer(d: LoginOfferDeps = live, every: (fn: () => void, ms: number) => () => void = (fn, ms) => { const h = setInterval(fn, ms); return () => clearInterval(h); }): () => void {
  let busy = false;
  let stopped = false;
  const current = () => !stopped;
  const tick = () => {
    if (busy || stopped) return;
    busy = true;
    void checkLoginField(d, current).finally(() => { busy = false; });
  };
  const stop = every(tick, LOGIN_POLL_MS);
  return () => {
    if (stopped) return;
    stopped = true;
    stop();
    set(null);
  };
}

/** Tests: forget the Not now answers. */
export function resetLoginOffer(): void { dismissed.clear(); held = 0; loginOffer.value = null; }
