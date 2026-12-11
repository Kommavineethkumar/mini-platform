// Flow BRW-31, autofill a login from the Vault: the offer on focusing a sign-in field. Pure: the live half (src/loginOffer.ts) asks the
// page which kind of field has focus with LOGIN_FIELD_SCRIPT and decides here whether to offer. The offer is a "Use saved login" piece
// beside the address (and in the shell's band while it carries the bar); pressing it lists the site's saved logins from the Vault,
// which asks the person per use as it always does, and fills the one they pick. The page gets the login, the Browser never reads it.
//
// What the script reads: whether the focused element is a text, email, telephone or password box in a form that has a password box,
// and nothing typed in it. It returns only "username", "password" or null.
import { hostOf, isWebUrl } from "./url";

export type LoginField = "username" | "password";

/** The kind of sign-in field holding focus on the page, or null. A new-password or one-time-code box is not a sign-in field. */
export const LOGIN_FIELD_SCRIPT = `(() => {
  const a = document.activeElement;
  if (!a || a.tagName !== "INPUT" || a.disabled || a.readOnly) return null;
  const type = String(a.type || "text").toLowerCase();
  const auto = String(a.autocomplete || "").toLowerCase();
  if (auto.includes("new-password") || auto.includes("one-time-code")) return null;
  const scope = a.form || document;
  if (type === "password") return "password";
  if (type !== "text" && type !== "email" && type !== "tel") return null;
  if (!scope.querySelector('input[type="password"]:not([autocomplete~="new-password"])')) return null;
  const hint = [auto, a.name, a.id, a.placeholder, a.getAttribute("aria-label")].join(" ").toLowerCase();
  return type === "email" || /user|email|e-mail|login|sign.?in|account|phone/.test(hint) ? "username" : null;
})()`;

/** What the script answered, as untrusted input. */
export const readLoginField = (raw: unknown): LoginField | null => (raw === "username" || raw === "password" ? raw : null);

export interface LoginOfferTab { id: string; url: string; agent?: boolean }
export interface LoginOfferPage { wvId?: string; loading?: boolean; failed?: string; offscreen?: boolean }

/** Whether the page is one where a sign-in field can be asked about at all (before any script runs). */
export function canOfferLogin(tab: LoginOfferTab | null | undefined, page: LoginOfferPage | undefined): boolean {
  if (!tab || tab.agent || !isWebUrl(tab.url)) return false;
  // Vault fills one of the Browser's native pages; a page drawn by an off-screen engine is not one.
  return !!page?.wvId && !page.loading && !page.failed && !page.offscreen;
}

export interface LoginOffer { tabId: string; url: string; host: string; field: LoginField }

/** The offer for the tab in front, or null: a sign-in field has focus and the person has not said "Not now" to this page. */
export function loginOfferFor(tab: LoginOfferTab | null | undefined, page: LoginOfferPage | undefined, field: LoginField | null, dismissed: ReadonlySet<string>): LoginOffer | null {
  if (!tab || !field || !canOfferLogin(tab, page) || dismissed.has(dismissKey(tab.id, tab.url))) return null;
  const host = hostOf(tab.url);
  return host ? { tabId: tab.id, url: tab.url, host, field } : null;
}

/** "Not now" holds for this tab at this address: a new page, or another tab, may offer again. */
export const dismissKey = (tabId: string, url: string): string => `${tabId} ${url.split("#")[0]}`;

/** The words of the offer and its list. */
export const LOGIN_OFFER_LABEL = "Use saved login";
export const loginOfferTitle = (host: string): string => `Fill a saved login for ${host} from Vault`;
export const LOGIN_FILLED = "Login filled · the page has it, the model never sees it";
