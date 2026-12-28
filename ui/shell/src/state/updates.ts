// App updates in the shell (AK6, AK23): the offers the host lists, the one-click update, and the review when it adds permissions.
import { batch, effect, signal } from "@preact/signals";
import { api, explain, type InstallReview, type ShellApp } from "../api/client";
import { activeContext, appById, claimInstallReview, eventTaps, toast } from "./store";
import { notUpdatedLine, parseOffers, rolledBackLine, updatedLine, type RecentUpdate, type UpdateOffer } from "./updatesModel";
import { visibleInterval } from "./visibleInterval";
import { wireAppUpdate } from "./appUpdate";
import { wireBackupNotice } from "./backupNotice";
import { parseProbation, probation } from "./probation";
import { moltForUpdate, typingInApp } from "./moltShell";

export { UPDATE_TIP } from "./updatesModel";

export const updateOffers = signal<Record<string, UpdateOffer>>({});
/** App ids being updated right now. */
export const updatingApps = signal<Set<string>>(new Set());
/** The last local click failure for each app, tied to the offer that was attempted. */
type UpdateFailure = { key: string; message: string };
export const updateFailures = signal<Record<string, UpdateFailure>>({});
const place = () => { const c = activeContext.value; return [c?.account, c?.org, c?.workspace, c?.project]; };
const attemptKey = (offer: UpdateOffer) => JSON.stringify([...place(), offer.appId, offer.from, offer.to, offer.source, offer.sha256]);
export function updateFailureFor(appId: string, offer: UpdateOffer | undefined): string | undefined {
  const failure = updateFailures.value[appId];
  return failure && offer && failure.key === attemptKey(offer) ? failure.message : undefined;
}
/** Updates that worked this session, by app id (LIB-08: the card says "Updated" for a while). */
export const recentUpdates = signal<Record<string, RecentUpdate>>({});
const here = () => JSON.stringify(place());
/** Settle the note of an update once `done` says so. The app list is the lasting answer: from then on an app that goes back to the version before is offered the update again. */
const settle = (done: (appId: string, u: RecentUpdate) => boolean) => {
  const all = Object.entries(recentUpdates.peek());
  if (all.some(([id, u]) => u.place !== undefined && done(id, u))) recentUpdates.value = Object.fromEntries(all.map(([id, u]) => [id, u.place !== undefined && done(id, u) ? { ...u, place: undefined } : u]));
};
/**
 * True once `appId` has version `to` here, so an offer of it is over. The updates list and the catalogue are read from every
 * connected portal, which takes seconds or fails with no connection, so what they said before the update must not keep an
 * update icon on screen. The app list is read from this computer, and every open window reads it when an app changes.
 */
export function updateIsIn(appId: string, to: string): boolean {
  const u = recentUpdates.value[appId];
  return appById.value.get(appId)?.version === to || (u?.to === to && u.place === here());
}
/** The update `appId` can take now: `offer` (the Library reads its own from the catalogue) or the one on the updates list, and none once it is in. */
export function offerFor(appId: string, offer: UpdateOffer | undefined = updateOffers.value[appId]): UpdateOffer | undefined {
  return offer && !updateIsIn(appId, offer.to) ? offer : undefined;
}
let watching = false;
/** Note a successful update: its icon goes everywhere at once, and the app's card can say it updated. */
export function noteUpdated(appId: string, to: string | undefined, from?: string, at = Date.now()): void {
  if (!to) return;
  const pending = appById.peek().get(appId)?.version !== to;
  // From the first update on, never at load: this file loads before the app list has been read.
  if (pending && !watching) { watching = true; effect(() => { const list = appById.value; settle((id, u) => list.get(id)?.version === u.to); }); }
  recentUpdates.value = { ...recentUpdates.value, [appId]: { to, at, ...(from ? { from } : {}), ...(pending ? { place: here() } : {}) } };
}
/** The review the person must answer before an update that adds permissions installs. */
export const updateReview = signal<{ review: InstallReview; appId: string } | null>(null);

let timer: ReturnType<typeof setTimeout> | undefined;
let lastFocusRefresh = 0;
let refreshInFlight: Promise<void> | null = null;
/** The one asked for while another was under way. It began before what this one is about, so it is made once that has ended. */
let refreshNext: Promise<void> | null = null;
let batchUpdating = 0;
/** Hold automatic `apps.changed` update refreshes during a multi-app Update All pass; `endUpdateBatch` runs one refresh. */
export function beginUpdateBatch(): void { batchUpdating++; }
export function endUpdateBatch(): void {
  if (batchUpdating > 0) batchUpdating--;
  if (batchUpdating === 0) void refreshUpdates();
}
/** Ask the host what is on offer: one question at a time, and one more after it for everybody who asked meanwhile. */
export function refreshUpdates(): Promise<void> {
  if (refreshInFlight) {
    refreshNext ??= refreshInFlight.then(() => { refreshNext = null; return refreshUpdates(); });
    return refreshNext;
  }
  const began = Date.now();
  lastFocusRefresh = began;
  const p = (async () => {
    try {
      const res = await api.updates();
      const offers = parseOffers(res);
      // Asked after an update, the host still offers that version: it did not stay in (it was put back at once), so it is on offer.
      batch(() => { updateOffers.value = offers; probation.value = parseProbation(res); settle((id, u) => u.at <= began && offers[id]?.to === u.to); });
    } catch { /* keep what we had: offline is fine */ }
  })().finally(() => {
    if (refreshInFlight === p) refreshInFlight = null;
  });
  refreshInFlight = p;
  return p;
}
export function refreshUpdatesIfStale(maxAgeMs = 30_000): Promise<void> {
  if (wired && lastFocusRefresh > 0 && Date.now() - lastFocusRefresh < maxAgeMs) return Promise.resolve();
  return refreshUpdates();
}
const later = () => { clearTimeout(timer); timer = setTimeout(() => void refreshUpdates(), 400); };
const onFocus = () => { if (Date.now() - lastFocusRefresh >= 15_000) later(); };

let wired = false;
export function wireUpdates() {
  if (wired) return;
  wired = true;
  wireAppUpdate();
  wireBackupNotice();
  void refreshUpdates();
  eventTaps.add((ev) => {
    if (ev.type === "apps.changed" && batchUpdating > 0) return;
    if (ev.type === "apps.changed" || ev.type === "catalog.changed" || ev.type === "portal.status" || ev.type === "contexts.changed" || ev.type === "app.update.failed") later();
  });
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
export interface UpdateSay { quiet?: "failure" | "all"; /** Skip the trailing `refreshUpdates()` (used by batch Update All, which refreshes once at the end). */ skipRefresh?: boolean }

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
    // The molt leaves its own note in the pane that changed. A pane that waits for someone's typing says so itself, and still runs the
    // version before: "is now" would be wrong there, on top of what it says.
    if (molt) void molt.swap(); else if (say.quiet !== "all" && !typingInApp(appId)) toast(updatedLine(offer.name, offer.to, offer.whatsNew), { icon: "check" });
    noteUpdated(appId, offer.to, offer.from);
    return "updated";
  } catch (e) {
    molt?.cancel();
    fail(appId, { key, message: explain(e) });
    if (!say.quiet) toast(notUpdatedLine(offer, explain(e)), { icon: "warn", action: "Try again", onAction: () => void startUpdate(appId, offer) });
    return "failed";
  } finally {
    mark(appId, false);
    if (!say.skipRefresh) void refreshUpdates();
  }
}

export function finishUpdateReview(done: boolean, name?: string, moved?: { appId: string; to: string; from?: string }) {
  updateReview.value = null;
  if (done && name && !(moved && typingInApp(moved.appId))) toast(updatedLine(name, moved?.to), { icon: "check" });
  if (done && moved) noteUpdated(moved.appId, moved.to, moved.from);
  void refreshUpdates();
}

/** After a start that failed: say so when the host put the earlier version back, which otherwise only looks like a reload. Never throws. */
export async function sayRolledBack(a: Pick<ShellApp, "version" | "manifest">, report: Promise<{ rolledBack?: boolean; version?: string }>): Promise<void> {
  const r = await report.catch(() => undefined);
  if (r?.rolledBack) toast(rolledBackLine(a.manifest.name, a.version, r.version), { icon: "warn" });
}
