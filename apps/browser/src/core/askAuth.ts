// Labs, Ask from where it asked: a site's sign-in dialog says where it asked from (browse.html#ask-where, "A permission prompt grows
// out of the exact button that asked, so you can see who is asking and why"; LABS-BUILT.md round seventy-two: "Not built: dialogs on
// the person's own tab, sign-in dialogs").
//
// An HTTP sign-in (the engine's `authRequest`, CONTRACT § 3.1.1) is asked for an address, not by a script, so unlike a JavaScript
// dialog it does not pause the page: the page that was pressed can still be asked what was pressed, exactly as for a download
// (askEarly.ts `identifyEarly`). Two things are said, each only when it is known:
//   - the control just used: "Asked right after you used “Open report”." (or the agent, from its own step on a tab it drives);
//   - the site that asks, when it is not the page's own: "Asked by files.example, not by news.example, the page in this tab."
// The second matters most for a password: a part of a page from another site, or a link that leads elsewhere, can ask for one under
// a page the person trusts.
//
// It only tells. The dialog, its saved logins, its buttons and what the engine is told are unchanged. A proxy's sign-in is no page's,
// so it gets neither line. The control's name is its accessible name, which the page wrote, exactly as on the permission card.
// Pure rules here; what was found is kept in askAuth.ts, in this view's memory only, while the dialog waits.
import type { AskAnchor } from "./askAnchor";
import { ASK_ANCHOR_FRESH_MS } from "./askAnchor";
import { type AgentStep, dialogFromLine, stepCaused } from "./askDialog";
import { type AuthPrompt, registrableDomain, siteOfAddress } from "./prompts";
import { hostOf, securityOf } from "./url";

/** How long the look at the page may take before the dialog goes on without a control (it is drawn at once either way). */
export const AUTH_LOOK_MS = 600;
/**
 * How far back a press still counts as what led to the sign-in. Like a download's, longer than a permission's: the server answers
 * the address with its challenge only after a round trip. Still short, so an older press is not named.
 */
export const AUTH_PRESS_MS = 4000;
/** The moment the look counts presses from, for a sign-in that arrived at `at` (identifyEarly adds ASK_ANCHOR_FRESH_MS to it). */
export const authLookFrom = (at: number): number => at - Math.max(0, AUTH_PRESS_MS - ASK_ANCHOR_FRESH_MS);

/** The control that led to the sign-in: one found on the page (by the person or the agent), or the agent's own step. */
export type AuthControl = { by: "you" | "agent"; name: string } | { step: Pick<AgentStep, "kind" | "name" | "role" | "key"> };

/** Where a sign-in asked from. `asker` and `page` are sites (registrable domains); either may be "" when not known. */
export interface AuthFrom { asker: string; page: string; control?: AuthControl }

/** The site of the host the engine named (`intranet.example:8443` → `intranet.example`); "" for nothing. */
export function authSiteOf(host: string): string {
  const h = host.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/\/.*$/, "");
  return h ? registrableDomain(h) : "";
}

/**
 * True when the agent's step on the tab counts as what led to a sign-in that arrived at `at`: while it ran, or within
 * AUTH_PRESS_MS after it ended (a page dialog allows less, since it comes with the step itself).
 */
export function authStepCaused(step: Pick<AgentStep, "kind" | "startedAt" | "endedAt">, at: number): boolean {
  if (step.kind === "none") return false;
  if (step.endedAt === undefined) return stepCaused(step, at);
  return at >= step.startedAt && at - step.endedAt <= AUTH_PRESS_MS;
}

/**
 * What to keep for one sign-in: the site that asks and the page's, and the control when one was found. Null for a proxy's sign-in,
 * which no page asked for. The agent's own step wins over the look on a tab it drives, since it names exactly what the agent used.
 */
export function authFromOf(p: { host: string; isProxy: boolean; at: number; agent?: boolean }, pageUrl: string | undefined, step: AgentStep | undefined, anchor: Pick<AskAnchor, "kind" | "name"> | null): AuthFrom | null {
  if (p.isProxy) return null;
  const asker = authSiteOf(p.host);
  const page = siteOfAddress(pageUrl ?? "");
  let control: AuthControl | undefined;
  if (p.agent && step && authStepCaused(step, p.at)) control = { step: { kind: step.kind, name: step.name, role: step.role, ...(step.key ? { key: step.key } : {}) } };
  else if (anchor && anchor.kind === "element") control = { by: p.agent ? "agent" : "you", name: anchor.name };
  return { asker, page, ...(control ? { control } : {}) };
}

const quoted = (name: string) => {
  const n = name.replace(/\s+/g, " ").trim();
  return n ? `“${n}”` : "a control";
};

/** The line about the control, or null when none was found. */
export function authControlLine(f: AuthFrom): string | null {
  const c = f.control;
  if (!c) return null;
  if ("step" in c) return dialogFromLine({ step: c.step });
  return c.by === "agent" ? `Asked right after the agent used ${quoted(c.name)}.` : `Asked right after you used ${quoted(c.name)}.`;
}

/** The line about the site, only when the site that asks is not the page's own (a subdomain counts as the same site). */
export function authSiteLine(f: AuthFrom): string | null {
  if (!f.asker || !f.page || f.asker === f.page) return null;
  return `Asked by ${f.asker}, not by ${f.page}, the page in this tab. It may be a link being opened or a part of this page.`;
}

/** Every line the dialog shows, control first. Empty when there is nothing to say. */
export function authFromLines(f: AuthFrom): { kind: "control" | "site"; text: string }[] {
  const out: { kind: "control" | "site"; text: string }[] = [];
  const c = authControlLine(f);
  if (c) out.push({ kind: "control", text: c });
  const s = authSiteLine(f);
  if (s) out.push({ kind: "site", text: s });
  return out;
}

export const AUTH_OPEN_LINE = "This connection is not secure. Other people on the network could read what you type here.";

/**
 * True when a password typed here would travel in the clear: basic sign-in (the only kind that sends it as it is) asked by the very
 * host the tab is on, over plain http. Nothing is guessed for a proxy or for another host, whose connection the Browser can't see.
 */
export function authUnprotected(p: Pick<AuthPrompt, "host" | "scheme" | "isProxy">, pageUrl?: string): boolean {
  if (p.isProxy || p.scheme !== "basic" || !pageUrl || securityOf(pageUrl) !== "insecure") return false;
  const bare = (h: string) => h.trim().toLowerCase().replace(/^www\./, "").replace(/:80$/, "");
  return bare(p.host) === bare(hostOf(pageUrl));
}
