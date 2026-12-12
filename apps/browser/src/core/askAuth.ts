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
import { registrableDomain, siteOfAddress } from "./prompts";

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

/**
 * Round seventy-six: how another site's sign-in reached this page, when the page could tell. `link` and `form`: the control just
 * used leads to the site that asks (a link's address, or the address a form sends to), so the tab is being sent there. `frame`:
 * exactly one visible embedded frame on the page loads from that site, and no control used leads there.
 */
export type AuthVia = { kind: "link" | "form"; by: "you" | "agent" } | { kind: "frame" };

/** Where a sign-in asked from. `asker` and `page` are sites (registrable domains); either may be "" when not known. */
export interface AuthFrom { asker: string; page: string; control?: AuthControl; via?: AuthVia }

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

/** True when the site that asks is known and is not the page's own (a subdomain counts as the same site). */
export const authSiteDiffers = (f: Pick<AuthFrom, "asker" | "page">): boolean => !!f.asker && !!f.page && f.asker !== f.page;

/**
 * The line about the site, only when the site that asks is not the page's own. Round seventy-six: when the page showed how the
 * sign-in reached it, the line says which (a link or form leading there, or an embedded frame), in place of the hedge.
 */
export function authSiteLine(f: AuthFrom): string | null {
  if (!authSiteDiffers(f)) return null;
  const v = f.via;
  if (v?.kind === "link" || v?.kind === "form") {
    const who = v.by === "agent" ? "the agent" : "you";
    const what = v.kind === "link" ? `where the link ${who} used leads` : `where the form ${who} used sends`;
    return `Asked by ${f.asker}, ${what}. ${f.page}, the page in this tab, is not the one asking.`;
  }
  if (v?.kind === "frame") return `Asked by an embedded frame from ${f.asker}, inside ${f.page}, the page in this tab. A password typed here goes to ${f.asker}.`;
  return `Asked by ${f.asker}, not by ${f.page}, the page in this tab. It may be a link being opened or a part of this page.`;
}

/**
 * The engine's host for a sign-in as the page's `URL.host` writes it: lower case, no scheme or path, and no default port
 * (`Files.Example:443` → `files.example`), so the page script can compare it with a link's or a frame's host. "" for nothing.
 */
export function authHostKey(host: string): string {
  const h = host.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/[/?#].*$/, "");
  return h.replace(/:(80|443)$/, "");
}

/** The marker the page script answers with, so its answer can't be taken for another look's. */
export const AUTH_VIA_MARK = "mini-auth-via";

/**
 * Round seventy-six, the page script that tells a link apart from a part of the page for a sign-in asked by `host` (LABS-BUILT.md
 * round seventy-four: "Not built: telling a link apart from a part of the page, since the engine does not say which frame asked").
 * A sign-in does not pause the page, so it can still be asked. It looks, and draws and changes nothing:
 *   - the control just used: the one at `at` (the box the look found as the sign-in arrived), else the focused one. A link or area
 *     whose address is on `host`, or a submit control whose form sends to `host`, means the tab is being sent there;
 *   - the visible embedded frames whose address is on `host`.
 * Answers `{mark, lead: "link" | "form" | "", frames}`. The page wrote all of it, so it is a label only, exactly as on the card.
 */
export function authViaScript(host: string, at?: { x: number; y: number; w: number; h: number }): string {
  const want = JSON.stringify(authHostKey(host));
  const box = JSON.stringify(at ? { x: at.x + at.w / 2, y: at.y + at.h / 2 } : null);
  return `(function(){
var WANT=${want},AT=${box},MARK=${JSON.stringify(AUTH_VIA_MARK)};
var vw=window.innerWidth||0,vh=window.innerHeight||0;
function hostOf(s){try{var u=new URL(String(s||''),location.href);return u.protocol==='http:'||u.protocol==='https:'?u.host.toLowerCase():'';}catch(e){return '';}}
function seen(el){var r=el.getBoundingClientRect();return r.width>0&&r.height>0&&r.left<vw&&r.top<vh&&r.right>0&&r.bottom>0;}
function leadOf(n){
  if(!n||!n.closest)return '';
  var a=n.closest('a[href],area[href]');
  if(a)return hostOf(a.getAttribute('href'))===WANT?'link':'';
  var b=n.closest('button,input');
  if(!b||!b.form)return '';
  var t=(b.getAttribute('type')||(b.tagName==='BUTTON'?'submit':'')).toLowerCase();
  if(t!=='submit'&&t!=='image')return '';
  return hostOf(b.getAttribute('formaction')||b.form.getAttribute('action')||location.href)===WANT?'form':'';
}
if(!WANT)return{mark:MARK,lead:'',frames:0};
var lead='';
if(AT){var st=[];try{st=document.elementsFromPoint?document.elementsFromPoint(AT.x,AT.y):[document.elementFromPoint(AT.x,AT.y)];}catch(e){st=[];}for(var i=0;i<st.length&&!lead;i++)lead=leadOf(st[i]);}
if(!lead)lead=leadOf(document.activeElement);
var fs=document.querySelectorAll('iframe,frame'),n=0;
for(var j=0;j<fs.length;j++){if(hostOf(fs[j].getAttribute('src'))===WANT&&seen(fs[j]))n++;}
return{mark:MARK,lead:lead,frames:n};
})()`;
}

/** What the page script answered, or null for anything else (an engine without page scripts, a page that answered oddly). */
export function readAuthVia(raw: unknown): { lead: "link" | "form" | ""; frames: number } | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { mark?: unknown; lead?: unknown; frames?: unknown };
  if (r.mark !== AUTH_VIA_MARK) return null;
  const lead = r.lead === "link" || r.lead === "form" ? r.lead : "";
  const frames = typeof r.frames === "number" && Number.isFinite(r.frames) && r.frames >= 0 ? Math.floor(r.frames) : 0;
  return { lead, frames };
}

/**
 * How the sign-in reached the page, from the page script's answer: a link or form leading to the site that asks, when no frame from
 * it is on the page too; else the one embedded frame from it, when exactly one is; else nothing (the line keeps its hedge).
 */
export function authViaOf(seen: { lead: "link" | "form" | ""; frames: number } | null, agent = false): AuthVia | undefined {
  if (!seen) return undefined;
  if (seen.lead && seen.frames === 0) return { kind: seen.lead, by: agent ? "agent" : "you" };
  if (!seen.lead && seen.frames === 1) return { kind: "frame" };
  return undefined;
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
