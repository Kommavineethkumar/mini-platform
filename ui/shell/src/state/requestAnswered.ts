// A request answered somewhere other than this window, told once (Tide, command.html#tide; FLOWS.md NTF-13 "Remote
// answers needs-you": "Phone or Touch Bar shows Needs You → Approve or Deny → desktop request closes", and
// mini-vision-gap/start-command.md, which names what was missing: "the desktop shows no 'Answered from your phone' toast").
//
// A request this window was showing as waiting can be answered on the person's paired phone (or its lock screen), or, when
// the organization's rules route it to its admins, by an admin in the Portal. Until now its toast and island row simply
// went, so the person at the Mac could not tell an answer from a glitch, and a yes given on a phone they no longer hold
// would pass unseen. The host keeps where the person decided on the request (`detail.decidedVia`, one of its
// `DECIDE_SURFACES`) and who decided it (`decidedBy`, `org:…` for the organization). With Tide on, one plain notice says
// what was decided and where ("You allowed a request from Release bot on your phone: git push to harbour/api."), with a
// button that only opens it on the Requests page.
//
// It only tells. The request is already settled by the host when the notice appears: nothing here answers, hides, snoozes,
// asks again or undoes anything, and the button only navigates. Answers given on this Mac (this window, the menu bar, the
// island, the Dashboard) are not told: the person just gave them. A lapse is told by state/requestLapsed.ts.
import type { ApprovalRequest, MiniEvent } from "@mini/types";
import { askerName } from "./requestLapsed";
import { getPages } from "./pages";
import { appById, eventTaps, layout, navigate, pendingRequests, toast } from "./store";
import { tellFromOneWindow, watchTideWindows } from "./tideOneWindow";
import { clearSettled, noteSettled, settledShort } from "./tideSettled";
import { summaryShown } from "./summaryShown";

/** Where a request was answered, when it was not on this Mac. */
export type AnsweredWhere = "phone" | "lock" | "org";

const TOLD_MAX = 64;

/** Where `r` was answered: the paired phone or its lock screen (`detail.decidedVia`), or the organization (`decidedBy`
 *  `org:…`, with no surface). Null for an answer given on this Mac, or one the host does not say. */
export function answeredWhere(r: Pick<ApprovalRequest, "detail" | "decidedBy">): AnsweredWhere | null {
  const d = r.detail;
  const via = d && typeof d === "object" && !Array.isArray(d) ? (d as Record<string, unknown>).decidedVia : undefined;
  if (via === "phone" || via === "lock") return via;
  if (via === undefined && typeof r.decidedBy === "string" && r.decidedBy.startsWith("org:")) return "org";
  return null;
}

/** The request in `ev` that was answered elsewhere, when the event is one: `request.decided`, allowed, not allowed or
 *  answered (never expired: that is a lapse), answered on the phone or by the organization, and still in `waiting` (the
 *  requests this window was showing as waiting). */
export function answeredOf(ev: MiniEvent, waiting: readonly Pick<ApprovalRequest, "id">[]): { r: ApprovalRequest; where: AnsweredWhere } | null {
  if (ev.type !== "request.decided") return null;
  const r = ev.request as ApprovalRequest | undefined;
  if (!r || typeof r !== "object" || typeof r.id !== "string") return null;
  if (r.status !== "allowed" && r.status !== "denied") return null;
  if (!waiting.some((w) => w.id === r.id)) return null;
  const where = answeredWhere(r);
  return where ? { r, where } : null;
}

/** What was decided: a question is answered or cancelled, anything else allowed or not. */
export function answeredVerb(r: Pick<ApprovalRequest, "kind" | "status" | "decision">): "allowed" | "did not allow" | "answered" | "cancelled" {
  const no = r.decision === "deny" || r.status === "denied";
  if (r.kind === "question") return no ? "cancelled" : "answered";
  return no ? "did not allow" : "allowed";
}

/** The notice's words. */
export function answeredText(r: Pick<ApprovalRequest, "actor" | "summary" | "kind" | "status" | "decision">, where: AnsweredWhere, appName: (id: string) => string | undefined): string {
  const who = askerName(r, appName);
  const thing = r.kind === "question" ? "question" : "request";
  const what = who === "you" ? `your ${thing}` : `a ${thing} from ${who}`;
  const summary = summaryShown(r).trim();
  const tail = summary ? `: ${summary}${/[.?!…]$/.test(summary) ? "" : "."}` : ".";
  const verb = answeredVerb(r);
  if (where === "org") return `An admin of your organisation ${verb} ${what}${tail}`;
  const place = where === "lock" ? "on your phone's lock screen" : "on your phone";
  return `You ${verb} ${what} ${place}${tail}`;
}

const told = new Set<string>();

/** Tell the person about one request answered elsewhere: a plain notice, private (Glance-safe shortens it while anyone
 *  else may be looking), whose one button opens the request on the Requests page; no button while that page is open (it
 *  already shows the answer) or when Mini has no Requests page. */
export function tellAnswered(r: ApprovalRequest, where: AnsweredWhere): boolean {
  if (told.has(r.id)) return false;
  told.add(r.id);
  if (told.size > TOLD_MAX) told.delete(told.values().next().value as string);
  const apps = appById.peek();
  const text = answeredText(r, where, (id) => apps.get(id)?.manifest.name);
  const open = layout.peek().items.some((i) => i.appId === "core" && i.viewId === "requests");
  const page = !open && getPages().some((p) => p.id === "requests");
  const action = page ? { action: "Show in Requests", onAction: () => navigate(`requests/${r.id}`) } : {};
  const verb = answeredVerb(r);
  toast(text, { icon: verb === "did not allow" || verb === "cancelled" ? "x" : "check", private: true, ...action });
  return true;
}

/** Keep the island's settled line for `r` in this window (state/tideSettled.ts): every window that was showing it as
 *  waiting keeps one, whichever window raised the notice. It only shows. */
export function noteAnsweredLine(r: ApprovalRequest, where: AnsweredWhere, now = Date.now()): void {
  const apps = appById.peek();
  const verb = answeredVerb(r);
  noteSettled({
    id: r.id, how: where, at: now, icon: verb === "did not allow" || verb === "cancelled" ? "x" : "check",
    text: answeredText(r, where, (id) => apps.get(id)?.manifest.name), short: settledShort(where, r.kind),
  });
}

/** Watch host events for requests answered elsewhere while Tide is on. With several Mini windows, one window tells
 *  (state/tideOneWindow.ts). Returns the way to stop. */
export function watchAnsweredRequests(): () => void {
  const windows = watchTideWindows();
  const tap = (ev: MiniEvent) => {
    const hit = answeredOf(ev, pendingRequests.peek());
    if (!hit) return;
    noteAnsweredLine(hit.r, hit.where);
    tellFromOneWindow(hit.r.id, () => { tellAnswered(hit.r, hit.where); });
  };
  eventTaps.add(tap);
  return () => { eventTaps.delete(tap); windows(); clearSettled(); };
}

/** Forget which requests were told (tests). */
export function clearAnsweredTold(): void { told.clear(); }
