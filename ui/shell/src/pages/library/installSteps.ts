// The Library's install and update steps that do not need the DOM (LIB-02, LIB-03, LIB-07), unit tested in
// pages/tests/library.installSteps.test.ts. Everything here reads what the catalogue and the host already give: no
// verified-publisher or signature field exists in the catalogue yet, so nothing here claims either.
import { actionApps, type CapabilityRequest, type Manifest } from "@mini/types";
import { namesFor } from "../../state/actionNames";
import { AUTO_GRANTED, tileName } from "../common/touchMap";
import { insideApp, type RichEntry } from "./logic";

/** What a listing asks for: the catalogue's own list, else the manifest the host's catalogue carries; undefined when neither says. */
export function askedOf(e: Pick<RichEntry, "capabilities"> & { manifest?: unknown }): CapabilityRequest[] | undefined {
  if (e.capabilities) return e.capabilities;
  const declared = (e.manifest as { capabilities?: unknown } | undefined)?.capabilities;
  return Array.isArray(declared) ? (declared as CapabilityRequest[]).filter((c) => c && typeof c.id === "string") : undefined;
}

/** Whether a review of permissions should follow: true when it asks for anything the host does not grant by itself, undefined when unknown. */
export function needsConsent(asks: readonly Pick<CapabilityRequest, "id">[] | undefined): boolean | undefined {
  if (!asks) return undefined;
  return asks.some((c) => !AUTO_GRANTED.has(c.id));
}

/** Whether the host shows its review although nothing needs a yes (apps.rs, `force_review`): somebody else's app that works in the
 *  background or puts alerts in the top bar. The review has the Install press, so nothing is asked before it. */
export function reviewComes(e: { manifest?: unknown }): boolean {
  const m = e.manifest as { background?: unknown; topbar?: { activities?: unknown } } | undefined;
  return Boolean(m?.background) || Boolean(m?.topbar?.activities);
}

/** Who an install is for, inside a sentence: "Just me" loses its capital, a workspace's or organisation's name keeps its own. */
export const forWhom = (where: string): string => (where === "Just me" ? "just me" : where);

/** Who has it, said to the person: "you only" for an app that is theirs alone, else the workspace or organisation. */
export const forYou = (where: string): string => (where === "Just me" ? "you only" : where);

/** The Confirm step's words (LIB-03): who gets the app, and what the press does next. */
export interface ConfirmCopy { line: string; next: string; button: string }
/** `alone`: nobody else could be meant, so nothing says who it is for. */
export function confirmCopy(o: { where: string; alone?: boolean; asks?: readonly Pick<CapabilityRequest, "id">[] }): ConfirmCopy {
  const consent = needsConsent(o.asks);
  const where = forWhom(o.where);
  // The title has the app's name and the line under it the version, so this says only what they leave out.
  const line = o.alone ? "It is added to your Mini." : o.where === "Just me" ? "Only you will have it." : `Everyone in ${where} will have it.`, button = o.alone ? "Install" : `Install for ${where}`;
  if (consent) return { line, next: "Next you see what it can reach and choose what to allow. Nothing installs until you accept.", button: "Continue" };
  if (consent === false) return { line, next: o.asks?.length ? "None of that needs your OK." : "It asks for no access.", button };
  return { line, next: "If it asks for any permission, you choose what to allow before anything installs.", button };
}

/** What an install added to Mini, from the installed manifest: screens, actions, a background worker, settings, widgets. */
export function addedLines(m: (Partial<Manifest> & { widgets?: unknown[] }) | undefined): string[] {
  if (!m) return [];
  const out = insideApp({ ...m, views: m.views ?? [], actions: m.actions ?? [] });
  const widgets = Array.isArray(m.widgets) ? m.widgets.length : 0;
  if (widgets) out.push(`${widgets} ${widgets === 1 ? "widget" : "widgets"} for the Dashboard`);
  return out;
}

// ---------------------------------------------------------------- the Updates tab (LIB-07)

/** One row of the Updates list. `same` is true only when the catalogue says the update asks for no new access. */
/**
 * What an update adds, short enough for a row: an app that names the actions it uses says only whose they are here ("Use some
 * actions of Spending"); the review lists them.
 */
type Asks = Partial<Pick<RichEntry, "capabilities">> & { manifest?: unknown };
export function addedLabel(e: Asks, p: { id: string; label?: string }): string {
  const only = p.id === "actions.invoke" ? askedOf({ capabilities: e.capabilities, manifest: e.manifest })?.find((c) => c.id === p.id)?.actions : undefined;
  if (Array.isArray(only) && only.length) { const ids = only.map(String); return `Use some actions of ${actionApps(ids, namesFor(ids))}`; }
  return p.label || tileName(p.id);
}

export interface UpdateRow { name: string; from?: string; to: string; added: string[]; same: boolean; notes?: string; review: boolean }
export function updateRow(e: Pick<RichEntry, "name" | "version" | "installedVersion" | "permissionsAdded" | "whatsNew"> & Asks): UpdateRow {
  const added = (e.permissionsAdded ?? []).map((p) => `${addedLabel(e, p)}${p.change === "wider" ? " (wider)" : ""}`);
  return {
    name: e.name, from: e.installedVersion || undefined, to: e.version, added,
    same: Array.isArray(e.permissionsAdded) && e.permissionsAdded.length === 0,
    notes: e.whatsNew?.trim() || undefined, review: added.length > 0,
  };
}

/** "0.9.2 → 1.0.0", or just the new version when the installed one is not known. */
export const versionMove = (r: Pick<UpdateRow, "from" | "to">) => (r.from ? `${r.from} → ${r.to}` : `New version ${r.to}`);

/** Update all: the updates that install at once, and the ones that ask for more and wait for their own review. */
export function updateAllPlan<E extends Pick<RichEntry, "permissionsAdded">>(entries: readonly E[]): { now: E[]; review: E[] } {
  const now: E[] = [], review: E[] = [];
  for (const e of entries) ((e.permissionsAdded?.length ?? 0) > 0 ? review : now).push(e);
  return { now, review };
}

const names = (xs: readonly string[]) => (xs.length <= 2 ? xs.join(" and ") : `${xs.slice(0, 2).join(", ")} and ${xs.length - 2} more`);

/** What Update all leaves for a review, in one sentence, or undefined when nothing waits. */
export function waitingLine(review: readonly { name: string }[]): string | undefined {
  if (!review.length) return undefined;
  return review.length === 1 ? `${names(review.map((e) => e.name))} asks for more access, so it waits for your review.` : `${names(review.map((e) => e.name))} ask for more access, so they wait for your review.`;
}

/** The line under Update all before it is pressed: what it will do and what it leaves for a review. */
export function updateAllNote(plan: { now: readonly { name: string }[]; review: readonly { name: string }[] }): string | undefined {
  if (!plan.review.length) return undefined;
  const waiting = names(plan.review.map((e) => e.name));
  const verb = plan.review.length === 1 ? "asks" : "ask";
  return plan.now.length ? `${waitingLine(plan.review)} Update all updates the rest.`
    : `${waiting} ${verb} for more access. Press Review on ${plan.review.length === 1 ? "its row" : "each row"} to see what it adds.`;
}

/** The toast after Update all: confirmed results, separate updates and work that still needs review. */
export function updateAllSummary(o: {
  updated: readonly string[]; failed: readonly string[]; alreadyUpdating?: readonly string[]; unconfirmed?: readonly string[];
  stoppedForReview?: string;
}): { text: string; error: boolean } {
  const parts: string[] = [];
  if (o.updated.length) parts.push(`Updated ${names(o.updated)}.`);
  if (o.alreadyUpdating?.length) parts.push(`${names(o.alreadyUpdating)} already had an update in progress.`);
  if (o.unconfirmed?.length) parts.push(`Couldn’t confirm whether ${names(o.unconfirmed)} updated.`);
  if (o.stoppedForReview) parts.push(`${o.stoppedForReview} asks for more access: its review is open.`);
  if (o.failed.length) return { text: `Couldn’t update ${names(o.failed)}. ${parts.join(" ")}`.trim(), error: true };
  return { text: parts.join(" ") || "Nothing was updated.", error: !!o.unconfirmed?.length };
}
