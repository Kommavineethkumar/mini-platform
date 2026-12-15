// A name for a new tab group: the site of the tab that starts it, else "Group N". Pure; reads the url only. The planner works the
// name out and carries it in the action, so replaying the action on another base gives the same name.
import type { Tab } from "./types";
import { displayHost, isWebUrl } from "./url";

/** The longest a group name may be; the planner and the reducer both cut to it. */
export const MAX_GROUP_NAME = 40;
/** Second-level labels that sit before a two-letter country code (bbc.co.uk, foo.com.au). */
const SECOND_LEVEL = new Set(["co", "com", "org", "net", "gov", "edu", "ac", "or", "ne", "go"]);

/** "github" for docs.github.com; "" when the host is not a plain site name (address, localhost, odd characters). */
function siteLabel(url: string): string {
  if (!isWebUrl(url)) return "";
  const host = displayHost(url).toLowerCase();
  if (host.startsWith("[")) return "";
  const parts = host.replace(/:\d+$/, "").replace(/\.$/, "").split(".");
  if (parts.length < 2) return "";
  if (parts.some((p) => !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(p) || p.startsWith("xn--"))) return "";
  if (/^\d+$/.test(parts[parts.length - 1] ?? "")) return "";
  const last = parts[parts.length - 1] ?? "";
  const second = parts[parts.length - 2] ?? "";
  const label = parts.length >= 3 && /^[a-z]{2}$/.test(last) && SECOND_LEVEL.has(second) ? parts[parts.length - 3] ?? "" : second;
  return /^\d+$/.test(label) ? "" : label;
}

const norm = (name: string) => name.trim().toLowerCase();

export function suggestGroupName(tab: Pick<Tab, "url" | "private" | "agent">, existing: readonly string[]): string {
  const taken = new Set(existing.map(norm));
  const label = tab.private || tab.agent ? "" : siteLabel(tab.url);
  if (!label) {
    for (let n = existing.length + 1; n <= existing.length * 2 + 1; n++) if (!taken.has(norm(`Group ${n}`))) return `Group ${n}`;
    return `Group ${existing.length + 1}`;
  }
  const base = (label.charAt(0).toUpperCase() + label.slice(1)).slice(0, MAX_GROUP_NAME);
  if (!taken.has(norm(base))) return base;
  for (let n = 2; n <= existing.length + 2; n++) {
    const suffix = ` ${n}`;
    const name = base.slice(0, MAX_GROUP_NAME - suffix.length) + suffix;
    if (!taken.has(norm(name))) return name;
  }
  return base;
}
