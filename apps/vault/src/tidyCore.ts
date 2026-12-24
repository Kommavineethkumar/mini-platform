// What "Tidy up" lists (Tidy.tsx draws it): things about the saved items that are worth a look, each with the one press that
// helps. All of it is worked out from what the list already shows (names, sites, usernames, dates) and from the passwords found
// to be reused while Vault is open (reuse.ts). Vault never sees a saved password, so nothing here says how good one is.
import { changedAgo, isOldLogin } from "./age";
import { changedSince, isKept, keptFor, siteHost } from "./changeCore";
import { siteLabel, type Item } from "./core";

export type TidyKind = "kept" | "twins" | "reused" | "gaps" | "http" | "old";
/** compare: the logins side by side. change: Change password. settings: Edit in Settings. show: the item's own details. */
export type TidyPress = "compare" | "change" | "settings" | "show";
export interface TidyRow {
  /** The same thing found again has the same key, and one more login in it a new one: "Leave it as it is" is about this key. Ids only. */
  key: string;
  kind: TidyKind;
  title: string;
  why: string;
  press: TidyPress;
  /** The item the press is about, or every login of a comparison, the one changed last first. */
  items: Item[];
}
export interface TidyGroup { kind: TidyKind; title: string; rows: TidyRow[] }

/** In the order they are shown: what was left half way first, what can wait last. */
const TITLES: [TidyKind, string][] = [
  ["kept", "Password changes not finished"],
  ["twins", "Same site and username"],
  ["reused", "Same password used twice"],
  ["gaps", "No site or no username"],
  ["http", "Sites saved with http"],
  ["old", "Not changed in over a year"],
];

/** An address in the home or on this computer: there http is usual, and there is often no https to change to. */
function isLocal(host: string): boolean {
  return !host.includes(".") || /\.(local|lan|home|internal|localhost|home\.arpa)$/.test(host) || /^\d+(\.\d+){3}$/.test(host);
}
const hasHttp = (item: Item): boolean => /^http:\/\//i.test(item.site?.trim() ?? "") && !isLocal(siteHost(item.site));

/** Two logins a person would call the same: "www." and capitals aside. Empty when either half is missing. */
function sameLogin(item: Item): string {
  const host = siteHost(item.site).replace(/^www\./, ""), username = item.username?.trim().toLowerCase();
  return host && username ? `${host}\n${username}` : "";
}

/** "Bank", "Bank and Mail", "Bank, Mail and 3 more": by name, never by id. */
export function nameList(names: string[]): string {
  const shown = names.slice(0, 2), more = names.length - shown.length;
  return more > 0 ? `${shown.join(", ")} and ${more} more` : shown.join(" and ");
}
const newestFirst = (items: Item[]) => [...items].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));

/**
 * Everything worth a look, without what the person chose to leave. `reused`: for each login that shares a password with
 * others, the ids of those (ReuseTracker.groups).
 */
export function tidyGroups(items: Item[], reused: ReadonlyMap<string, string[]>, left: ReadonlySet<string>, now = Date.now()): TidyGroup[] {
  const logins = items.filter(item => item.kind === "login");
  const rows: TidyRow[] = [];
  const add = (kind: TidyKind, press: TidyPress, title: string, why: string, about: Item[]) =>
    rows.push({ key: `${kind}:${about.map(item => item.id).sort().join(",")}`, kind, press, title, why, items: about });

  const claimed = new Set<string>();
  for (const login of logins) {
    const copies = keptFor(login, items);
    for (const copy of copies) claimed.add(copy.id);
    const newest = newestFirst(copies)[0];
    if (newest) rows.push({
      key: `kept:${copies.map(copy => copy.id).sort().join(",")}`, kind: "kept", press: "show", title: login.name, items: [login],
      why: changedSince(login, newest) ? "Vault still has a copy of a new password. The login was changed after it, so you may not need the copy." : "A new password was made and is not saved on this login yet. Vault has a copy.",
    });
  }
  // The login it was for is gone, or two have its name: the copy itself says how to read it and when to delete it.
  for (const copy of items) if (isKept(copy) && !claimed.has(copy.id)) add("kept", "show", copy.name, "A copy of a new password from a change that was not finished.", [copy]);

  const same = new Map<string, Item[]>();
  for (const login of logins) { const key = sameLogin(login); if (key) same.set(key, [...(same.get(key) ?? []), login]); }
  for (const group of same.values()) if (group.length > 1) {
    const sorted = newestFirst(group), first = sorted[0] as Item, names = [...new Set(sorted.map(item => item.name))];
    add("twins", "compare", nameList(names), `${group.length} logins for ${siteLabel(first.site ?? "").replace(/^www\./, "")} with the username ${first.username?.trim()}.`, sorted);
  }

  const names = new Map(items.map(item => [item.id, item.name]));
  const shared = new Set<string>();
  for (const login of logins) {
    const others = (reused.get(login.id) ?? []).flatMap(id => names.get(id) ?? []);
    if (!others.length) continue;
    shared.add(login.id);
    add("reused", "change", login.name, `Uses the same password as ${nameList(others)}.`, [login]);
  }

  for (const login of logins) {
    const site = login.site?.trim(), username = login.username?.trim();
    if (!site) add("gaps", "settings", login.name, username ? "No site, so Mini cannot offer it anywhere." : "No site and no username, so Mini cannot offer it anywhere.", [login]);
    else if (!username) add("gaps", "settings", login.name, `No username for ${siteLabel(site)}.`, [login]);
    if (hasHttp(login)) add("http", "settings", login.name, `Saved as http://${siteHost(site)}. Most sites have a safer address that starts with https.`, [login]);
    // Already listed with the same press when its password is reused.
    if (isOldLogin(login, now) && !shared.has(login.id)) add("old", "change", login.name, `Last changed ${changedAgo(login.updatedAt as number, now)}.`, [login]);
  }

  return TITLES.flatMap(([kind, title]) => { const of = rows.filter(row => row.kind === kind && !left.has(row.key)); return of.length ? [{ kind, title, rows: of }] : []; });
}

export const tidyCount = (groups: TidyGroup[]): number => groups.reduce((n, group) => n + group.rows.length, 0);
