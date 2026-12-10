// Open a link from the shell (palette rows and quicklinks, bookmarks, history, the Journal, Lasso): a web link in the
// Browser app when it is installed, otherwise with the system (window.open, which the desktop host hands to the default
// browser); a Mini deep link (`mini://open?app=…&view=…`, openLink.ts) in the app and view it names.
import { appById, launchable, openView, toast } from "./store";
import { surfaceAppFor } from "./layoutModeModel";
import { safeUrl } from "./quicklinks";
import { looksLikeMiniLink, parseOpenLink } from "./openLink";

/**
 * Follow a Mini deep link: open (or focus) the view it names and hand it the link's params. A link Mini cannot use
 * opens nothing and says why. Only ever opens a view in the workspace the person is in.
 */
export function openLink(text: string): boolean {
  const link = parseOpenLink(text, appById.value);
  if (!link.ok) { toast(link.reason, { icon: "warn" }); return false; }
  openView({ appId: link.appId, viewId: link.viewId, ...(Object.keys(link.params).length ? { params: link.params } : {}) });
  return true;
}

export function openUrl(url: string, appId?: string): boolean {
  if (looksLikeMiniLink(url)) return openLink(url);
  if (!safeUrl(url)) { toast("Mini only opens web and mail links from here.", { icon: "warn" }); return false; }
  const own = appId ? appById.value.get(appId) : undefined;
  const browser = own?.enabled ? own : surfaceAppFor("browser", launchable.value);
  if (browser && /^https?:/i.test(url)) { openView({ appId: browser.id, params: { url } }); return true; }
  window.open(url, "_blank", "noopener,noreferrer");
  return true;
}
