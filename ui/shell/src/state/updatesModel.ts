// App updates, as the shell shows them (AK6, AK23). Pure, so it is unit-tested; the signals and calls are in updates.ts.
import type { AddedPermission, UpdateOfferWire, UpdatePolicy, UpdatePolicyValue, UpdatesPayload } from "../api/client";

/** The tip on the update icon (hover and keyboard focus). The design writes the dash as a hyphen. */
export const UPDATE_TIP = "Update available - click to update";
/** The tip when the update asks for more access (What it can touch lab, LIB-09 "Needs review"): a click opens the review. */
export const REVIEW_TIP = "Needs review: this update asks for more access. Click to see what it adds";

/** What an update icon needs to know about one app. */
export interface UpdateOffer {
  appId: string; name: string; from: string; to: string;
  source?: string; sha256?: string;
  added: AddedPermission[];
  policy: UpdatePolicyValue;
  locked: boolean;
  whatsNew?: string;
  /** Why the last try failed, in words. */
  error?: string;
}

const POLICIES: UpdatePolicyValue[] = ["click", "auto-safe", "off"];
export const policyValue = (v: unknown): UpdatePolicyValue => (POLICIES.includes(v as UpdatePolicyValue) ? (v as UpdatePolicyValue) : "click");

export function parseOffers(p: UpdatesPayload | undefined | null): Record<string, UpdateOffer> {
  const out: Record<string, UpdateOffer> = {};
  for (const u of p?.updates ?? []) {
    if (!u || typeof u.appId !== "string") continue;
    out[u.appId] = offerOf(u);
  }
  return out;
}

export function offerOf(u: UpdateOfferWire): UpdateOffer {
  return {
    appId: u.appId, name: u.name || u.appId, from: u.installedVersion, to: u.version,
    ...(u.source ? { source: u.source } : {}), ...(u.sha256 ? { sha256: u.sha256 } : {}),
    added: Array.isArray(u.permissionsAdded) ? u.permissionsAdded : [],
    policy: policyValue(u.policy?.value), locked: u.policy?.locked === true,
    whatsNew: typeof u.whatsNew === "string" && u.whatsNew ? u.whatsNew : undefined,
    error: u.error?.message || undefined,
  };
}

/** An offer from a catalogue entry (the Library card), for entries the `/updates` list does not cover yet. */
export function offerFromEntry(e: {
  packageId: string; name: string; version: string; source?: string; sha256?: string; installedVersion?: string | null; updateAvailable?: boolean; installed?: boolean;
  permissionsAdded?: AddedPermission[]; updatePolicy?: { value?: string; source?: string; locked?: boolean }; updateError?: { message?: string } | null; whatsNew?: string | null;
}): UpdateOffer | undefined {
  if (!e.installed || !e.updateAvailable) return undefined;
  return {
    appId: e.packageId, name: e.name, from: e.installedVersion ?? "", to: e.version,
    ...(e.source ? { source: e.source } : {}), ...(e.sha256 ? { sha256: e.sha256 } : {}),
    added: e.permissionsAdded ?? [], policy: policyValue(e.updatePolicy?.value), locked: e.updatePolicy?.locked === true,
    whatsNew: e.whatsNew || undefined, error: e.updateError?.message || undefined,
  };
}

/** The icon shows only for an app with an update on offer whose policy is not `off`. */
export const showsUpdate = (o: UpdateOffer | undefined): o is UpdateOffer => !!o && o.policy !== "off";

export type UpdateIconState = "ready" | "busy" | "error";
export function iconState(o: UpdateOffer, busy: boolean, failure?: string): UpdateIconState {
  if (busy) return "busy";
  return failure || o.error ? "error" : "ready";
}

/** The screen-reader name of the icon: the tip, then which app. */
export const updateLabel = (o: Pick<UpdateOffer, "name">) => `${UPDATE_TIP}: ${o.name}`;

/** The short text of the error chip. */
export function errorChip(o: Pick<UpdateOffer, "to">, failure?: string, fromHost?: string): string {
  const why = (failure || fromHost || "").trim();
  return why ? `Update to ${o.to} failed. ${why}` : `Update to ${o.to} failed.`;
}

// ---------------------------------------------------------------- LIB-08: what a card or row says while and after it updates

/** How long a card keeps its "Updated" mark after a successful update. */
export const UPDATED_FOR_MS = 10 * 60_000;

/** A successful update this session, by app id: the versions it moved between and when. */
export interface RecentUpdate { from?: string; to: string; at: number;
  /** Where it was updated (account, organisation, workspace, project), until the app list there shows the new version. */ place?: string }

/**
 * The line under an app's name on a Library card or Updates row (portal.html, flow LIB-08): a version-neutral running message, "Update failed · Retry" with "You are still on 0.9.2." after a failed try, and "Updated" for a
 * while after it worked. Undefined when there is nothing to say.
 */
export type UpdateStatusView =
  | { state: "busy"; text: string }
  | { state: "failed"; pill: string; still?: string; why?: string }
  | { state: "updated"; badge: string; text: string };
export function updateStatus(o: {
  name: string; offer?: Pick<UpdateOffer, "from" | "to" | "error">; busy: boolean; failure?: string; recent?: RecentUpdate; now: number;
}): UpdateStatusView | undefined {
  if (o.busy && o.offer) return { state: "busy", text: `Updating ${o.name}…` };
  const why = (o.failure || o.offer?.error || "").trim();
  if (o.offer && why) return { state: "failed", pill: "Update failed · Retry", why, ...(o.offer.from ? { still: `You are still on ${o.offer.from}.` } : {}) };
  if (o.recent && o.now - o.recent.at < UPDATED_FOR_MS) return { state: "updated", badge: "Updated", text: o.recent.from ? `${o.recent.from} → ${o.recent.to}` : o.recent.to };
  return undefined;
}

/** How much of the release notes a toast carries. */
const NOTE_MAX = 90;
/** The toast after an update that worked: the version, and the first line of what is new. */
export function updatedLine(name: string, to?: string, whatsNew?: string): string {
  const line = (whatsNew ?? "").split("\n").map((l) => l.replace(/^[\s#*•-]+/, "").trim()).find(Boolean);
  const head = to ? `${name} is now ${to}` : `${name} updated`;
  return line ? `${head}: ${line.length > NOTE_MAX ? `${line.slice(0, NOTE_MAX - 1).trimEnd()}…` : line}` : head;
}
/** What is new, as lines of a notice over the app: the first few, each kept short. */
export const newLines = (whatsNew?: string, max = 2): string[] =>
  [...new Set((whatsNew ?? "").split("\n").map((l) => l.replace(/^[\s#*•-]+/, "").trim()).filter(Boolean))].slice(0, max).map((l) => (l.length > 160 ? `${l.slice(0, 159).trimEnd()}…` : l));
/** The toast after a try that failed: why, and that the version the person has still works. */
export function notUpdatedLine(o: Pick<UpdateOffer, "name" | "from">, why: string): string {
  return [`${o.name} did not update.`, why.trim(), o.from ? `You still have ${o.from}.` : ""].filter(Boolean).join(" ");
}

/** The sentence under the policy control. */
export function policyText(p: Pick<UpdatePolicy, "value" | "source" | "locked">): string {
  const by = p.source === "org" ? "Your organisation sets this. " : "";
  switch (p.value) {
    case "auto-safe": return `${by}Installs an update by itself 12 hours after it appears, and only when it asks for no new permission.`;
    case "off": return `${by}Never updates, and shows no update icon.`;
    default: return `${by}Shows an update icon. Nothing installs until you click it.`;
  }
}

export const POLICY_OPTIONS: { value: UpdatePolicyValue; label: string }[] = [
  { value: "click", label: "Ask me (click to update)" },
  { value: "auto-safe", label: "Automatic when safe" },
  { value: "off", label: "Off" },
];

/** One line of the history in the app's Library page. */
export interface HistoryRow { from?: string; to?: string; at?: number; via?: string; result?: string; added?: string[]; error?: string;
  /** On a rolled-back line: who went back. An older host leaves it out. */ by?: string }
export function historyText(h: HistoryRow): string {
  switch (h.result) {
    case "failed": return `Update to ${h.to ?? "a new version"} failed${h.error ? `: ${h.error}` : ""}`;
    case "rolled-back": {
      // Host history describes a past move, not the currently installed version or why it changed.
      const from = typeof h.from === "string" ? h.from.trim() : "";
      const to = typeof h.to === "string" ? h.to.trim() : "";
      const who = h.by === "person" ? "You rolled back" : "Rolled back";
      return from && to ? `${who} from ${from} to ${to}.` : "Rollback recorded.";
    }
    default: {
      const move = h.from && h.to ? `${h.from} to ${h.to}` : h.to ?? "";
      return `${move}${h.via === "auto" ? " (automatic)" : h.via === "review" ? " (after review)" : ""}`;
    }
  }
}

/** What the person reads when Mini put the version before back by itself. */
export const rolledBackLine = (name: string, failed: string, back: string | undefined): string =>
  `${name} ${failed} did not start, so Mini put ${back ? `version ${back}` : "the version before it"} back.`;
