// The person signed in to a site through the Browser's own controls: a Vault login filled into a tab's page (the offer by a
// sign-in field, the site panel) or the Browser's sign-in dialog answered. The controls say so here, and whoever listens decides
// what it means: Look again (src/lookAgain.ts) stops keeping that site's pages. No dependencies, so any control can call it, and
// nothing is stored here: only the tab and the host are passed on, never the login.
//
// A sign-in seen on a page's own form (lookAgainPageSignIn.ts) is told apart, since that one is a guess: `onPageSignIn`.

export type SignInListener = (tabId: string, host: string) => void;
const listeners = new Set<SignInListener>();

/** Listen for sign-ins through the Browser's controls. Returns the stop. */
export function onSignedIn(fn: SignInListener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** A sign-in through the Browser's own controls went through for `host` in tab `tabId`. A listener that throws is passed over. */
export function signedInThrough(tabId: string, host: string): void {
  for (const fn of [...listeners]) { try { fn(tabId, host); } catch { /* the sign-in itself is unaffected */ } }
}

const pageListeners = new Set<SignInListener>();
/** Listen for sign-ins seen on a page's own form. Returns the stop. */
export function onPageSignIn(fn: SignInListener): () => void {
  pageListeners.add(fn);
  return () => { pageListeners.delete(fn); };
}
/** A sign-in on the page's own form was seen for `host` in tab `tabId`. */
export function signedInOnPage(tabId: string, host: string): void {
  for (const fn of [...pageListeners]) { try { fn(tabId, host); } catch { /* the sign-in itself is unaffected */ } }
}
