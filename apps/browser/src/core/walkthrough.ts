// Live walkthrough (Prompt 41): a presenter shares a page and a highlight, and invited teammates follow in their own Browser. Pure.
//
// What crosses: only what the presenter shares on purpose. That's a web address (sign-in and token parts removed), the page title
// and the selected text. Cookies, page contents, form values, keystrokes and private tabs never do. A teammate opens each page as
// themselves. When their Browser cannot open it, they see that. The presenter's credentials are never tried.
// The room contract and its transport live in ../walkthroughRoom.ts.
import { isWebUrl } from "./url";

export const WALKTHROUGH_LIMITS = { urlChars: 2048, titleChars: 200, highlightChars: 280, guests: 32 } as const;

export interface WalkthroughPerson { id: string; name: string }

/** The words for one person in a list. People with the same name are told apart by their place in it ("Sam (2)"); an id is never shown. */
export function personLabel(list: readonly WalkthroughPerson[], person: WalkthroughPerson): string {
  const nameOf = (p: WalkthroughPerson) => p.name.trim() || "Unnamed teammate";
  const name = nameOf(person);
  const same = list.filter((p) => nameOf(p) === name);
  return same.length > 1 ? `${name} (${same.findIndex((p) => p.id === person.id) + 1})` : name;
}

/** One shared step. `seq` counts up from 1 for each share in a walkthrough. */
export interface WalkthroughStep { seq: number; url: string; title: string; highlight?: string; at: number }
/** Who the presenter has invited. Leaving someone out of the list revokes them. */
export interface WalkthroughAccess { guests: WalkthroughPerson[] }
export interface WalkthroughMeta { title: string; started: number; ended?: number }
export type WalkthroughEntry = WalkthroughMeta | WalkthroughAccess | WalkthroughStep;

/** Query and fragment keys that carry a credential, not a place. They are dropped from a shared address. */
const SECRET_KEY = /^(access_token|id_token|refresh_token|token|auth|authorization|session|sessionid|sid|password|passwd|pwd|secret|api_key|apikey|key|code|signature|sig|x-amz-(signature|credential|security-token))$/i;

/**
 * The address a teammate may be sent to, or null. Only web pages qualify. User names, passwords and credential-like parameters
 * are removed: the teammate signs in as themselves.
 */
export function shareableUrl(raw: string): string | null {
  if (!isWebUrl(raw)) return null;
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  u.username = "";
  u.password = "";
  for (const k of [...u.searchParams.keys()]) if (SECRET_KEY.test(k)) u.searchParams.delete(k);
  if (u.hash.includes("=") && [...new URLSearchParams(u.hash.slice(1)).keys()].some((k) => SECRET_KEY.test(k))) u.hash = "";
  const out = u.toString();
  return out.length <= WALKTHROUGH_LIMITS.urlChars ? out : null;
}

const clip = (s: string, n: number) => s.replace(/\s+/g, " ").trim().slice(0, n);

/** The next step to publish from a tab and the person's selected text, or why it cannot be shared. */
export function stepFrom(
  tab: { url: string; title: string; private: boolean },
  highlight: string | undefined,
  seq: number,
  at: number,
): { ok: true; step: WalkthroughStep } | { ok: false; reason: string } {
  if (tab.private) return { ok: false, reason: "Private tabs are never shared in a walkthrough." };
  const url = shareableUrl(tab.url);
  if (!url) return { ok: false, reason: "Only web pages (http or https) can be shared in a walkthrough." };
  const hl = clip(highlight ?? "", WALKTHROUGH_LIMITS.highlightChars);
  return { ok: true, step: { seq, url, title: clip(tab.title, WALKTHROUGH_LIMITS.titleChars) || new URL(url).host, ...(hl ? { highlight: hl } : {}), at } };
}

/** A path segment that names a sign-in page. */
const SIGN_IN_SEGMENT = /(^|\/)(log[-_]?in|sign[-_]?in|sso|auth|oauth2?|authorize|saml|cas)(\/|$)/i;
/** The same site for redirect purposes: scheme upgrades and a leading `www.` don't count as leaving it. */
const siteOf = (u: URL) => `${u.hostname.replace(/^www\./i, "")}:${u.port}`;

/**
 * Why a shared page that finished loading in the teammate's Browser was not really opened, or null when it was. Judged
 * only from the HTTP status the host saw for the main document (absent when the engine doesn't report one) and the
 * address the tab ended on: a 401 or 403, a redirect to another site, or a redirect to a sign-in path. Nothing about
 * the page's contents is read, and the result never leaves the teammate's Browser.
 */
export function landingProblem(requested: string, landed: string, status?: number): string | null {
  if (status === 401) return "401 Unauthorized";
  if (status === 403) return "403 Forbidden";
  let from: URL, to: URL;
  try { from = new URL(requested); to = new URL(landed); } catch { return null; }
  if (siteOf(from) !== siteOf(to)) return `Sent to another site instead (${to.host})`;
  if (to.pathname !== from.pathname && SIGN_IN_SEGMENT.test(to.pathname) && !SIGN_IN_SEGMENT.test(from.pathname)) return "Sent to a sign-in page instead";
  return null;
}

// ---------------------------------------------------------------- room entries

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const isText = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
const isPerson = (v: unknown): v is WalkthroughPerson => isObj(v) && isText(v.id, 128) && v.id !== "" && isText(v.name, 200);

function isStep(v: unknown): v is WalkthroughStep {
  return isObj(v) && Number.isSafeInteger(v.seq) && (v.seq as number) > 0 && typeof v.url === "string" && shareableUrl(v.url) === v.url
    && isText(v.title, WALKTHROUGH_LIMITS.titleChars) && (v.highlight === undefined || (isText(v.highlight, WALKTHROUGH_LIMITS.highlightChars) && v.highlight !== ""))
    && isTime(v.at);
}
function isAccess(v: unknown): v is WalkthroughAccess {
  return isObj(v) && Array.isArray(v.guests) && v.guests.length <= WALKTHROUGH_LIMITS.guests && v.guests.every(isPerson);
}
function isMeta(v: unknown): v is WalkthroughMeta {
  return isObj(v) && isText(v.title, WALKTHROUGH_LIMITS.titleChars) && isTime(v.started) && (v.ended === undefined || isTime(v.ended));
}

/** The room's `validate`: three entries, `meta`, `access` and `step`, each in its shape. Anything else is refused. */
export function walkthroughProblem(id: string, value: unknown): string | null {
  const ok = id === "meta" ? isMeta(value) : id === "access" ? isAccess(value) : id === "step" ? isStep(value) : null;
  if (ok === null) return `"${id.slice(0, 40)}" is not a walkthrough entry.`;
  return ok ? null : `The walkthrough ${id} is malformed.`;
}

// ---------------------------------------------------------------- what a teammate sees

/** Following: the Browser opens each shared step. Exploring: the teammate browses alone, and steps only queue up. */
export type FollowMode = "following" | "exploring";
export type FollowPhase = "waiting" | "live" | "presenterAway" | "ended" | "notInvited" | "revoked";

export interface FollowState {
  mode: FollowMode;
  /** The latest step the presenter shared (null before the first and after revocation). */
  step: WalkthroughStep | null;
  /** The step the teammate's tab is showing, or null while exploring. */
  shown: number | null;
  /** A step the teammate's Browser could not open. It is shown as a problem. It is never retried with anyone else's sign-in. */
  blocked: { seq: number; url: string; reason: string } | null;
  /** null until the presenter's presence has been heard either way. */
  presenterHere: boolean | null;
  access: "invited" | "notInvited" | "revoked";
  ended: boolean;
}

export type FollowAction =
  | { type: "step"; step: WalkthroughStep }
  | { type: "access"; guests: WalkthroughPerson[]; self: string }
  | { type: "presenter"; here: boolean }
  | { type: "ended" }
  | { type: "explore" }
  | { type: "rejoin" }
  | { type: "opened"; seq: number }
  | { type: "failed"; seq: number; reason: string };

export const initialFollow = (): FollowState => ({ mode: "following", step: null, shown: null, blocked: null, presenterHere: null, access: "notInvited", ended: false });

export function followReducer(s: FollowState, a: FollowAction): FollowState {
  switch (a.type) {
    case "step":
      // Steps after revocation or the end are not taken. An older or repeated step changes nothing.
      if (s.access !== "invited" || s.ended || (s.step && a.step.seq <= s.step.seq)) return s;
      return { ...s, step: a.step };
    case "access": {
      const listed = a.guests.some((g) => g.id === a.self);
      if (listed) return s.access === "invited" ? s : { ...s, access: "invited" };
      if (s.access !== "invited") return s;
      // Revoked: forget what was shared so nothing of the presenter's walkthrough stays on screen.
      return { ...s, access: "revoked", step: null, shown: null, blocked: null };
    }
    case "presenter":
      return s.presenterHere === a.here ? s : { ...s, presenterHere: a.here };
    case "ended":
      return s.ended ? s : { ...s, ended: true };
    case "explore":
      return s.mode === "exploring" ? s : { ...s, mode: "exploring", shown: null };
    case "rejoin":
      // Back to the presenter's current step, and one more try at a page that failed: the teammate's access may have changed.
      return s.mode === "following" && !s.blocked ? s : { ...s, mode: "following", blocked: null };
    case "opened":
      if (s.mode !== "following" || s.step?.seq !== a.seq) return s;
      return { ...s, shown: a.seq, blocked: null };
    case "failed":
      if (s.mode !== "following" || s.step?.seq !== a.seq) return s;
      return { ...s, shown: null, blocked: { seq: a.seq, url: s.step.url, reason: a.reason } };
  }
}

/** The step the teammate's own Browser should open now, or null. */
export function followTarget(s: FollowState): WalkthroughStep | null {
  // A delayed room update may arrive after presence reported the presenter away.
  if (s.mode !== "following" || s.access !== "invited" || s.ended || s.presenterHere === false || !s.step) return null;
  if (s.shown === s.step.seq || s.blocked?.seq === s.step.seq) return null;
  return s.step;
}

export function followPhase(s: FollowState): FollowPhase {
  if (s.access !== "invited") return s.access;
  if (s.ended) return "ended";
  if (s.presenterHere === false) return "presenterAway";
  return s.step ? "live" : "waiting";
}

// ---------------------------------------------------------------- what the presenter sees

/**
 * What a teammate tells the presenter, in their presence `live` field: their mode, the step they show, the step they could not
 * open. Step numbers only, never an address: where someone wanders while exploring stays theirs.
 */
export interface FollowerSignal { mode: FollowMode; on?: number; blocked?: number }

export function followerSignal(s: FollowState): FollowerSignal | null {
  if (s.access !== "invited" || s.ended) return null;
  return { mode: s.mode, ...(s.shown !== null ? { on: s.shown } : {}), ...(s.blocked ? { blocked: s.blocked.seq } : {}) };
}

export function parseFollowerSignal(v: unknown): FollowerSignal | null {
  if (!isObj(v) || (v.mode !== "following" && v.mode !== "exploring")) return null;
  const seq = (x: unknown) => (Number.isSafeInteger(x) && (x as number) > 0 ? (x as number) : undefined);
  const on = seq(v.on), blocked = seq(v.blocked);
  return { mode: v.mode, ...(on !== undefined ? { on } : {}), ...(blocked !== undefined ? { blocked } : {}) };
}

/**
 * Flow BRW-26: which tab a follower's step goes to. Each shared page opens in its own tab, so this answers the current walkthrough tab
 * when it already shows the step's page (a new highlight on the same page), else the earlier tab if it still shows its last
 * confirmed destination. Otherwise open a new tab and leave the follower's browsing alone. Fragments don't change page identity.
 */
export function stepTab(url: string, nav: { tab: string | null; pages: ReadonlyMap<string, { id: string; url: string }> }, open: readonly { id: string; url: string }[]): string | null {
  const page = (u: string) => u.split("#")[0];
  const key = page(url);
  const showing = nav.tab ? open.find((t) => t.id === nav.tab) : undefined;
  if (showing && page(showing.url) === key) return showing.id;
  const opened = nav.pages.get(key);
  return opened && open.some((t) => t.id === opened.id && page(t.url) === page(opened.url)) ? opened.id : null;
}
