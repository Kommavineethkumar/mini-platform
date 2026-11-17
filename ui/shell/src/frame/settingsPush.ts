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

/** Re-read one app's settings and push them to its open views. Pages call this after saving app settings. */
export async function pushSettings(appId: string) {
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
  for (const f of framesOf(appId)) if (f.ready) post(f, { type: "settings", settings });
}
