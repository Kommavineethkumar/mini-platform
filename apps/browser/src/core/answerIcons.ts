// Site icons for the addresses in an Agent answer. Pure: it only looks the host up in the icons the Browser already learned from
// normal tabs (KV.icons). It never fetches, and private, preview and agent tabs never add to that store.
import { validIcon } from "./icon";
import { hostOf, isWebUrl } from "./url";

/**
 * The stored icon of each web address, keyed by the address exactly as given so the caller never has to copy the Browser's
 * host rule (www, port, case). A host with no icon, a non-web address and anything unparsable are left out.
 */
export function iconsForUrls(urls: readonly string[], stored: Record<string, unknown> | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!stored || typeof stored !== "object") return out;
  const byHost = new Map<string, string | null>();
  for (const url of urls) {
    if (!isWebUrl(url)) continue;
    const host = hostOf(url);
    if (!host) continue;
    let icon = byHost.get(host);
    if (icon === undefined) {
      const value = Object.hasOwn(stored, host) ? stored[host] : undefined;
      icon = validIcon(value) ? value : null;
      byHost.set(host, icon);
    }
    if (icon) out[url] = icon;
  }
  return out;
}
