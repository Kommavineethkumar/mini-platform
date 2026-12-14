// Push fresh settings to every live frame of an app (bridge `settings` message).
import { api } from "../api/client";
import { framesOf, post } from "./bridge";
import { apps } from "../state/store";

const pending = new Map<string, ReturnType<typeof api.settings>>();

/** Share concurrent handshakes and refreshes; a later read still gets fresh settings. */
export function readSettings(appId: string): ReturnType<typeof api.settings> {
  const current = pending.get(appId);
  if (current) return current;
  const read = api.settings(appId);
  pending.set(appId, read);
  const clear = () => { if (pending.get(appId) === read) pending.delete(appId); };
  void read.then(clear, clear);
  return read;
}

// Short-TTL hover/focus prefetch for app settings so `hello` answers immediately on click without waiting for a GET.
const SETTINGS_PREFETCH_TTL_MS = 10_000;
const prefetchedSettings = new Map<string, { at: number; promise: Promise<Record<string, unknown>> }>();

/** Pre-warm an app's settings on sidebar hover/focus so opening it skips the settings fetch wait. */
export function prefetchAppOpen(appId: string): void {
  const now = Date.now();
  const prev = prefetchedSettings.get(appId);
  if (prev && now - prev.at < SETTINGS_PREFETCH_TTL_MS) return;
  const promise = readSettings(appId).catch(() => ({}));
  prefetchedSettings.set(appId, { at: now, promise });
}

export function takePrefetchedSettings(appId: string): Promise<Record<string, unknown>> {
  const hit = prefetchedSettings.get(appId);
  if (hit && Date.now() - hit.at < SETTINGS_PREFETCH_TTL_MS) {
    prefetchedSettings.delete(appId);
    return hit.promise;
  }
  return readSettings(appId).catch(() => ({}));
}

// A hover may have warmed the previous value even when no frame is open yet.
// Do not let the next handshake join a pre-change read that is still in flight.
function discardPrefetch(appId: string) {
  if (prefetchedSettings.delete(appId)) pending.delete(appId);
}

/** Re-read one app's settings and push them to its open views. Pages call this after saving app settings. */
export async function pushSettings(appId: string) {
  discardPrefetch(appId);
  const frames = framesOf(appId).filter((f) => f.ready);
  if (!frames.length) return;
  const settings = await readSettings(appId);
  for (const f of frames) post(f, { type: "settings", settings });
}

/** Refresh changed apps, or every open app when an older host does not identify the change. */
export async function pushAllSettings(changedApps?: readonly string[]) {
  const ids = new Set(changedApps ?? apps.value.map((a) => a.id));
  await Promise.all([...ids].map((id) => pushSettings(id).catch(() => {})));
}

/** `app.settings` event: the host already sent the new settings. */
export function pushSettingsNow(appId: string | undefined, settings: unknown) {
  if (!appId || !settings || typeof settings !== "object") return;
  discardPrefetch(appId);
  for (const f of framesOf(appId)) if (f.ready) post(f, { type: "settings", settings });
}
