// A request that lapsed with no answer, told once (Tide, command.html#tide; FLOWS.md NTF-06 "Request expires": "Nobody
// answers → countdown ends → request expires → agent told, Activity records it"). The host lets a request lapse ten
// minutes after it is made and announces it as `request.decided` with status "expired"; the app or agent that asked is
// told by its own wait, and the Requests page lists it under Decided. Until now nothing told the person: the toast and
// the island row simply went. With Tide on, a request this window was showing as waiting that lapses at its own time
// leaves one plain notice ("A request from Release bot expired: …"), with a button that only opens it on the Requests
// page.
//
// It only tells. The request is already settled by the host when the notice appears: nothing here answers, hides, snoozes
// or asks again, and the button only navigates. A request that went for another reason (answered here or elsewhere, its
// asker stopped waiting, its task ended) also arrives as "expired" before its time, and is not called a lapse: only one
// decided at or after its `expiresAt` is.
import type { ApprovalRequest, MiniEvent } from "@mini/types";
import { getPages } from "./pages";
import { appById, eventTaps, layout, navigate, pendingRequests, toast } from "./store";

/** A request "expired" this long before its own expiry still counts as having lapsed (the host's clock and ours). */
export const LAPSE_SLACK_MS = 2_000;
/** The ids already told, so a repeated event never tells twice. */
const TOLD_MAX = 64;

/** Host times may be seconds or milliseconds. */
const asMs = (t: number) => (t < 1e12 ? t * 1000 : t);

/** The person-facing name of whoever asked. */
export function askerName(r: Pick<ApprovalRequest, "actor">, appName: (id: string) => string | undefined): string {
  const a = r.actor;
  switch (a.kind) {
    case "app": return appName(a.appId) ?? a.appId;
    case "agent": return `the Agent (${appName(a.appId) ?? a.appId})`;
    case "external": return a.name || "an outside agent";
    case "user": return "you";
    default: return "Mini";
  }
}

/** The request that lapsed in `ev`, when the event is one: `request.decided`, status "expired", decided at or after its
 *  own expiry, and still in `waiting` (the requests this window was showing as waiting for the person). */
export function lapsedOf(ev: MiniEvent, waiting: readonly Pick<ApprovalRequest, "id">[], now: number): ApprovalRequest | null {
  if (ev.type !== "request.decided") return null;
  const r = ev.request as ApprovalRequest | undefined;
  if (!r || typeof r !== "object" || typeof r.id !== "string" || r.status !== "expired") return null;
  if (!waiting.some((w) => w.id === r.id)) return null;
  if (typeof r.expiresAt !== "number" || !Number.isFinite(r.expiresAt) || r.expiresAt <= 0) return null;
  // When the host decided it: the event's own time (a late delivery doesn't turn a withdrawal into a lapse), else now.
  const at = typeof ev.at === "number" && Number.isFinite(ev.at) && ev.at > 0 ? asMs(ev.at) : now;
  return asMs(r.expiresAt) - LAPSE_SLACK_MS <= at ? r : null;
}

/** The notice's words. A question is "not answered"; anything else was "not allowed", since the host never runs it. */
export function lapsedText(r: Pick<ApprovalRequest, "actor" | "summary" | "kind">, appName: (id: string) => string | undefined): string {
  const who = askerName(r, appName);
  const lead = who === "you" ? "Your request expired" : `A request from ${who} expired`;
  const summary = r.summary?.trim() ?? "";
  const what = summary ? `: ${summary}${/[.?!…]$/.test(summary) ? "" : "."}` : ".";
  const end = r.kind === "question" ? "Nobody answered in time." : "Nobody answered in time, so it was not allowed.";
  return `${lead}${what} ${end}`;
}

const told = new Set<string>();

/** Tell the person about one lapsed request: a plain notice, private (Glance-safe shortens it while anyone else may be
 *  looking), whose one button opens the request on the Requests page. Not while that page is open: it already shows it. */
export function tellLapsed(r: ApprovalRequest): boolean {
  if (told.has(r.id)) return false;
  told.add(r.id);
  if (told.size > TOLD_MAX) told.delete(told.values().next().value as string);
  if (layout.peek().items.some((i) => i.appId === "core" && i.viewId === "requests")) return false;
  const text = lapsedText(r, (id) => appById.peek().get(id)?.manifest.name);
  const page = getPages().some((p) => p.id === "requests");
  toast(text, {
    icon: "clock",
    private: true,
    ...(page ? { action: "Show in Requests", onAction: () => navigate(`requests/${r.id}`) } : {}),
  });
  return true;
}

/** Watch host events for lapsed requests while Tide is on. Returns the way to stop. */
export function watchLapsedRequests(): () => void {
  const tap = (ev: MiniEvent) => {
    const r = lapsedOf(ev, pendingRequests.peek(), Date.now());
    if (r) tellLapsed(r);
  };
  eventTaps.add(tap);
  return () => { eventTaps.delete(tap); };
}

/** Forget which requests were told (tests). */
export function clearLapsedTold(): void { told.clear(); }
