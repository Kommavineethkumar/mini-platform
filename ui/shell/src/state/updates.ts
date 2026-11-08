// App updates in the shell (AK6, AK23): the offers the host lists, the one-click update, and the review when it adds permissions.
import { signal } from "@preact/signals";
import { api, explain, type InstallReview } from "../api/client";
import { claimInstallReview, eventTaps, toast } from "./store";
import { parseOffers, type UpdateOffer } from "./updatesModel";

export { UPDATE_TIP } from "./updatesModel";

export const updateOffers = signal<Record<string, UpdateOffer>>({});
/** App ids being updated right now. */
export const updatingApps = signal<Set<string>>(new Set());
/** Why the last click failed, by app id (the icon shows an error chip). */
export const updateFailures = signal<Record<string, string>>({});
/** The review the person must answer before an update that adds permissions installs. */
export const updateReview = signal<{ review: InstallReview; appId: string } | null>(null);

let timer: ReturnType<typeof setTimeout> | undefined;
export async function refreshUpdates(): Promise<void> {
  try { updateOffers.value = parseOffers(await api.updates()); } catch { /* keep what we had: offline is fine */ }
}
const later = () => { clearTimeout(timer); timer = setTimeout(() => void refreshUpdates(), 400); };

let wired = false;
export function wireUpdates() {
  if (wired) return;
  wired = true;
  void refreshUpdates();
  eventTaps.add((ev) => { if (ev.type === "apps.changed" || ev.type === "catalog.changed" || ev.type === "portal.status" || ev.type === "contexts.changed" || ev.type === "app.update.failed") later(); });
  if (typeof window !== "undefined") {
    window.addEventListener("focus", later);
    setInterval(() => void refreshUpdates(), 10 * 60_000);
  }
}

const mark = (id: string, on: boolean) => { const s = new Set(updatingApps.value); on ? s.add(id) : s.delete(id); updatingApps.value = s; };
const fail = (id: string, msg: string | undefined) => { const f = { ...updateFailures.value }; if (msg) f[id] = msg; else delete f[id]; updateFailures.value = f; };

/** Click on an update icon: install now, or open the review when the new version asks for more. */
export async function startUpdate(appId: string, name = appId): Promise<void> {
  if (updatingApps.value.has(appId)) return;
  mark(appId, true);
  fail(appId, undefined);
  try {
    const r = await api.updateApp(appId);
    if (r.status === "review") {
      claimInstallReview(r.review.reviewId);
      updateReview.value = { review: r.review, appId };
    } else toast(`${name} updated`);
  } catch (e) {
    fail(appId, explain(e));
  } finally {
    mark(appId, false);
    void refreshUpdates();
  }
}

export function finishUpdateReview(done: boolean, name?: string) {
  updateReview.value = null;
  if (done && name) toast(`${name} updated`);
  void refreshUpdates();
}
