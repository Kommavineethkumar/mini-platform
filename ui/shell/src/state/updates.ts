// App updates in the shell (AK6, AK23): the offers the host lists, the one-click update, and the review when it adds permissions.
import { signal } from "@preact/signals";
import { api, explain, type InstallReview, type ShellApp } from "../api/client";
import { activeContext, claimInstallReview, eventTaps, toast } from "./store";
import { notUpdatedLine, parseOffers, rolledBackLine, updatedLine, type RecentUpdate, type UpdateOffer } from "./updatesModel";
import { visibleInterval } from "./visibleInterval";
import { wireAppUpdate } from "./appUpdate";
import { parseProbation, probation } from "./probation";
import { moltForUpdate } from "./moltShell";

export { UPDATE_TIP } from "./updatesModel";

export const updateOffers = signal<Record<string, UpdateOffer>>({});
/** App ids being updated right now. */
export const updatingApps = signal<Set<string>>(new Set());
/** The last local click failure for each app, tied to the offer that was attempted. */
type UpdateFailure = { key: string; message: string };
export const updateFailures = signal<Record<string, UpdateFailure>>({});
const attemptKey = (offer: UpdateOffer) => {
  const c = activeContext.value;
  return JSON.stringify([c?.account, c?.org, c?.workspace, c?.project, offer.appId, offer.from, offer.to, offer.source, offer.sha256]);
};
export function updateFailureFor(appId: string, offer: UpdateOffer | undefined): string | undefined {
  const failure = updateFailures.value[appId];
  return failure && offer && failure.key === attemptKey(offer) ? failure.message : undefined;
}
/** Updates that worked this session, by app id (LIB-08: the card says "Updated" for a while). */
export const recentUpdates = signal<Record<string, RecentUpdate>>({});
/** Note a successful update, so the app's card can say so. */
export function noteUpdated(appId: string, to: string | undefined, from?: string, at = Date.now()): void {
  if (!to) return;
  recentUpdates.value = { ...recentUpdates.value, [appId]: { to, at, ...(from ? { from } : {}) } };
}
/** The review the person must answer before an update that adds permissions installs. */
export const updateReview = signal<{ review: InstallReview; appId: string } | null>(null);

let timer: ReturnType<typeof setTimeout> | undefined;
let lastFocusRefresh = 0;
export async function refreshUpdates(): Promise<void> {
  lastFocusRefresh = Date.now();
  try { const p = await api.updates(); updateOffers.value = parseOffers(p); probation.value = parseProbation(p); } catch { /* keep what we had: offline is fine */ }
}
const later = () => { clearTimeout(timer); timer = setTimeout(() => void refreshUpdates(), 400); };
const onFocus = () => { if (Date.now() - lastFocusRefresh >= 15_000) later(); };

let wired = false;
export function wireUpdates() {
  if (wired) return;
  wired = true;
  wireAppUpdate();
  void refreshUpdates();
  eventTaps.add((ev) => { if (ev.type === "apps.changed" || ev.type === "catalog.changed" || ev.type === "portal.status" || ev.type === "contexts.changed" || ev.type === "app.update.failed") later(); });
  if (typeof window !== "undefined") {
    window.addEventListener("focus", onFocus);
    // No host call while the window is hidden; one at once on showing it if ten minutes have passed.
    visibleInterval(() => void refreshUpdates(), 10 * 60_000);
  }
}

const mark = (id: string, on: boolean) => { const s = new Set(updatingApps.value); on ? s.add(id) : s.delete(id); updatingApps.value = s; };
const fail = (id: string, failure?: UpdateFailure) => { const f = { ...updateFailures.value }; if (failure) f[id] = failure; else delete f[id]; updateFailures.value = f; };

type UpdateAttempt = "updated" | "review" | "already-updating" | "unconfirmed" | "failed";

/** `failure`: the caller shows a failed try itself, with Retry. `all`: it says the whole outcome itself (Update all). */
export interface UpdateSay { quiet?: "failure" | "all" }

/** Return what this invocation did; another update can already own the app. */
export async function startUpdate(appId: string, offer: UpdateOffer, say: UpdateSay = {}): Promise<UpdateAttempt> {
  if (updatingApps.value.has(appId)) return "already-updating";
  const key = attemptKey(offer);
  mark(appId, true);
  fail(appId);
  // Molt (labs.molt): the app's open panes keep running the old version while this one is fetched, then change in place.
  const molt = moltForUpdate(appId, { name: offer.name, from: offer.from, to: offer.to, ...(offer.whatsNew ? { whatsNew: offer.whatsNew } : {}) });
  try {
    const r = await api.updateApp(appId, { version: offer.to,
      ...(offer.source ? { expectedSource: offer.source } : {}), ...(offer.sha256 ? { expectedSha256: offer.sha256 } : {}),
    });
    if (r?.status === "review") {
      molt?.cancel();
      claimInstallReview(r.review.reviewId);
      updateReview.value = { review: r.review, appId };
      return "review";
    }
    if (r?.status !== "updated") {
      molt?.cancel();
      toast(`Couldn’t confirm whether ${offer.name} updated.`, { icon: "warn" });
      return "unconfirmed";
    }
    // The molt leaves its own note in the pane that changed.
    if (molt) void molt.swap(); else if (say.quiet !== "all") toast(updatedLine(offer.name, offer.to, offer.whatsNew), { icon: "check" });
    noteUpdated(appId, offer.to, offer.from);
    return "updated";
  } catch (e) {
    molt?.cancel();
    fail(appId, { key, message: explain(e) });
    if (!say.quiet) toast(notUpdatedLine(offer, explain(e)), { icon: "warn", action: "Try again", onAction: () => void startUpdate(appId, offer) });
    return "failed";
  } finally {
    mark(appId, false);
    void refreshUpdates();
  }
}

export function finishUpdateReview(done: boolean, name?: string, moved?: { appId: string; to: string; from?: string }) {
  updateReview.value = null;
  if (done && name) toast(updatedLine(name, moved?.to), { icon: "check" });
  if (done && moved) noteUpdated(moved.appId, moved.to, moved.from);
  void refreshUpdates();
}

/** After a start that failed: say so when the host put the earlier version back, which otherwise only looks like a reload. Never throws. */
export async function sayRolledBack(a: Pick<ShellApp, "version" | "manifest">, report: Promise<{ rolledBack?: boolean; version?: string }>): Promise<void> {
  const r = await report.catch(() => undefined);
  if (r?.rolledBack) toast(rolledBackLine(a.manifest.name, a.version, r.version), { icon: "warn" });
}
