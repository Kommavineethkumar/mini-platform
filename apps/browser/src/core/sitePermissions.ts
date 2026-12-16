// Site permissions page (everyday basics, round two; mini://permissions): every site the Browser holds a remembered answer for, in
// one list. Pure. The answers are the ones site information already shows per site: the lasting permission answers (live.ts
// `sitePerms`, by origin, or by profile and origin for a project profile) and the sites marked "Never for this site" when the
// Browser offered to save a login (loginSave.ts `neverSites`, hosts only). Nothing else is read, and private tabs keep neither.
import type { SitePerms } from "./prompts";
import { STORE_PREFIX } from "./identity";

/** How many sites the page draws at once; the rest are counted and found by searching. */
export const SITE_ROWS_LIMIT = 100;
const MAX_ANSWERS = 30;

export type Decision = "allow" | "deny";
export interface SiteAnswer { permission: string; name: string; decision: Decision }
export interface SiteRow {
  /** The key the answers are kept under (live.ts `permissionSiteKey`), or `never:<host>` for a site with no permission answers. */
  key: string;
  /** The origin the permission answers belong to; absent for a site that is only on the save-login never list. */
  origin?: string;
  host: string;
  /** `Tab.profile` of the project profile the answers were given in; absent for the personal profile. */
  profile?: string;
  profileName?: string;
  answers: SiteAnswer[];
  /** The Browser never offers to save a login for this site. */
  neverSave: boolean;
}
export interface SiteRows { rows: SiteRow[]; total: number }

export const permissionName = (p: string): string => {
  const names: Record<string, string> = { geolocation: "Location", camera: "Camera", microphone: "Microphone", notifications: "Notifications", "clipboard-read": "Clipboard", midi: "MIDI devices", screen: "Screen sharing" };
  return names[p] ?? p.replace(/[-_]/g, " ").replace(/^./, (c) => c.toUpperCase());
};

function readKey(key: string): { origin: string; profile?: string } | null {
  let origin = key, profile: string | undefined;
  if (key.startsWith("[")) {
    try {
      const v: unknown = JSON.parse(key);
      if (!Array.isArray(v) || v.length !== 2 || typeof v[0] !== "string" || typeof v[1] !== "string") return null;
      [profile, origin] = v as [string, string];
    } catch { return null; }
  }
  try {
    const u = new URL(origin);
    if ((u.protocol !== "http:" && u.protocol !== "https:") || u.origin !== origin) return null;
  } catch { return null; }
  return profile ? { origin, profile } : { origin };
}

/**
 * The sites, by name. A personal site that is also on the never list is one row; a host that is only on the never list gets a row
 * of its own. `query` narrows by words in the site's name. At most SITE_ROWS_LIMIT rows; `total` counts every match.
 */
export function siteRows(perms: SitePerms, never: readonly string[], profiles: readonly { key: string; name: string }[], query = ""): SiteRows {
  const all: SiteRow[] = [];
  const neverLeft = new Set(never.filter((h) => typeof h === "string" && h));
  for (const [key, kept] of Object.entries(perms ?? {})) {
    const at = readKey(key);
    if (!at || !kept || typeof kept !== "object") continue;
    const answers: SiteAnswer[] = [];
    for (const [permission, decision] of Object.entries(kept)) {
      if ((decision === "allow" || decision === "deny") && answers.length < MAX_ANSWERS) answers.push({ permission, name: permissionName(permission), decision });
    }
    if (!answers.length) continue;
    const host = new URL(at.origin).host;
    const row: SiteRow = { key, origin: at.origin, host, answers, neverSave: false };
    if (at.profile) {
      row.profile = at.profile;
      const k = at.profile.startsWith(STORE_PREFIX) ? at.profile.slice(STORE_PREFIX.length) : at.profile;
      row.profileName = profiles.find((p) => p.key === k)?.name ?? "A profile that was removed";
    }
    all.push(row);
  }
  // The never list is by host, for the person's own tabs: it joins the first personal row of that host.
  for (const row of all) {
    if (!row.profile && neverLeft.delete(row.host)) row.neverSave = true;
  }
  for (const host of neverLeft) all.push({ key: `never:${host}`, host, answers: [], neverSave: true });
  const terms = query.trim().toLowerCase().slice(0, 200).split(/\s+/).filter(Boolean).slice(0, 8);
  const hits = terms.length ? all.filter((r) => terms.every((t) => r.host.toLowerCase().includes(t))) : all;
  hits.sort((a, b) => (a.host < b.host ? -1 : a.host > b.host ? 1 : (a.profile ?? "") < (b.profile ?? "") ? -1 : (a.profile ?? "") > (b.profile ?? "") ? 1 : 0));
  return { rows: hits.slice(0, SITE_ROWS_LIMIT), total: hits.length };
}

/** The line under a cut list. */
export const sitesLine = (found: SiteRows): string =>
  found.total > found.rows.length ? `Showing ${found.rows.length.toLocaleString()} of ${found.total.toLocaleString()} sites. Search to find the rest.` : "";
