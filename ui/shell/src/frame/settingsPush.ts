// Push fresh settings to every live frame of an app (bridge `settings` message).
import { api } from "../api/client";
import { framesOf, post } from "./bridge";
import { apps } from "../state/store";

/** Re-read one app's settings and push them to its open views. Pages call this after saving app settings. */
export async function pushSettings(appId: string) {
  const frames = framesOf(appId).filter((f) => f.ready);
  if (!frames.length) return;
  const settings = await api.settings(appId);
  for (const f of frames) post(f, { type: "settings", settings });
}

/** After `apps.changed`: apps that are open get their (possibly changed) settings. */
export async function pushAllSettings() {
  const ids = new Set(apps.value.map((a) => a.id));
  await Promise.all([...ids].map((id) => pushSettings(id).catch(() => {})));
}

/** `app.settings` event: the host already sent the new settings. */
export function pushSettingsNow(appId: string | undefined, settings: unknown) {
  if (!appId || !settings || typeof settings !== "object") return;
  for (const f of framesOf(appId)) if (f.ready) post(f, { type: "settings", settings });
}
