// Open a web link from the shell (palette quicklinks, bookmarks, history): in the Browser app when it is installed,
// otherwise with the system (window.open, which the desktop host hands to the default browser).
import { appById, launchable, openView, toast } from "./store";
import { surfaceAppFor } from "./layoutModeModel";
import { safeUrl } from "./quicklinks";

export function openUrl(url: string, appId?: string): boolean {
  if (!safeUrl(url)) { toast("Mini only opens web and mail links from here.", { icon: "warn" }); return false; }
  const own = appId ? appById.value.get(appId) : undefined;
  const browser = own?.enabled ? own : surfaceAppFor("browser", launchable.value);
  if (browser && /^https?:/i.test(url)) { openView({ appId: browser.id, params: { url } }); return true; }
  window.open(url, "_blank", "noopener,noreferrer");
  return true;
}
