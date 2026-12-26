// What "Password health" lists (Tidy.tsx draws it): things about the saved items that are worth a look, each with the one press
// that helps. All of it is worked out from what the list already shows (names, sites, usernames, dates) and from what Mini says
// about each password (healthCore.ts). Vault never sees a saved password.
import { changedAgo, passwordAt } from "./age";
import { changedSince, isKept, keptFor, siteHost } from "./changeCore";
import { siteLabel, type Item } from "./core";
import { sameLogin, sharedAmong, standing, STRENGTH, WHY, type Rated, type Standing } from "./healthCore";

export type TidyKind = "kept" | "weak" | "reused" | "old" | "twins" | "gaps" | "http";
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
  ["weak", "Weak"],
  ["reused", "Used more than once"],
  ["old", "Not changed in over a year"],
  ["twins", "Same site and username"],
  ["gaps", "No site or no username"],
  ["http", "Sites saved with http"],
];
/** The group of the list that a count at the top of the page is about. */
export const PART_OF: Record<Exclude<Standing, "fine">, TidyKind> = { weak: "weak", shared: "reused", old: "old" };

/** An address in the home or on this computer: there http is usual, and there is often no https to change to. */
function isLocal(host: string): boolean {
  return !host.includes(".") || /\.(local|lan|home|internal|localhost|home\.arpa)$/.test(host) || /^\d+(\.\d+){3}$/.test(host);
}
const hasHttp = (item: Item): boolean => /^http:\/\//i.test(item.site?.trim() ?? "") && !isLocal(siteHost(item.site));

/** "Bank", "Bank and Mail", "Bank, Mail and 3 more": by name, never by id. */
export function nameList(names: string[]): string {
  const shown = names.slice(0, 2), more = names.length - shown.length;
  return more > 0 ? `${shown.join(", ")} and ${more} more` : shown.join(" and ");
}
const newestFirst = (items: Item[]) => [...items].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));

/**
 * Everything worth a look, without what the person chose to leave. `reused`: for each login that shares a password with
 * others, the ids of those. `ratings`: how good each password is, empty while that is not known.
 */
export function tidyGroups(items: Item[], reused: ReadonlyMap<string, string[]>, left: ReadonlySet<string>, now = Date.now(), ratings: ReadonlyMap<string, Rated> = new Map()): TidyGroup[] {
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

  // Each login's password is in one group, the worst that is true of it, and worst first inside the group.
  const names = new Map(items.map(item => [item.id, item.name])), order = new Map(logins.map((item, i) => [item.id, i]));
  const shared = sharedAmong(logins, reused);
  const others = (login: Item) => (shared.get(login.id) ?? []).flatMap(id => names.get(id) ?? []);
  const score = (login: Item) => ratings.get(login.id)?.score ?? 4;
  // Logins with the same password stand together: by the first of them in the list.
  const first = (login: Item) => Math.min(order.get(login.id) ?? 0, ...(shared.get(login.id) ?? []).map(id => order.get(id) ?? 0));
  const how = new Map(logins.map(login => [login.id, standing(login, ratings.get(login.id), shared.has(login.id), now)]));
  const of = (part: Standing) => logins.filter(login => how.get(login.id) === part);
  for (const login of of("weak").sort((a, b) => score(a) - score(b) || others(b).length - others(a).length)) {
    const rated = ratings.get(login.id) as Rated, also = others(login);
    add("weak", "change", login.name, `${STRENGTH[rated.score]}. ${WHY[rated.why ?? "short"]}${also.length ? ` Also used for ${nameList(also)}.` : ""}`, [login]);
  }
  for (const login of of("shared").sort((a, b) => others(b).length - others(a).length || first(a) - first(b))) add("reused", "change", login.name, `Uses the same password as ${nameList(others(login))}.`, [login]);
  for (const login of of("old").sort((a, b) => (passwordAt(a) ?? 0) - (passwordAt(b) ?? 0))) add("old", "change", login.name, `${login.passwordChangedAt ? "Password last changed" : "Last changed"} ${changedAgo(passwordAt(login) as number, now)}.`, [login]);

  for (const login of logins) {
    const site = login.site?.trim(), username = login.username?.trim();
    if (!site) add("gaps", "settings", login.name, username ? "No site, so Mini cannot offer it anywhere." : "No site and no username, so Mini cannot offer it anywhere.", [login]);
    else if (!username) add("gaps", "settings", login.name, `No username for ${siteLabel(site)}.`, [login]);
    if (hasHttp(login)) add("http", "settings", login.name, `Saved as http://${siteHost(site)}. Most sites have a safer address that starts with https.`, [login]);
  }

  return TITLES.flatMap(([kind, title]) => { const of = rows.filter(row => row.kind === kind && !left.has(row.key)); return of.length ? [{ kind, title, rows: of }] : []; });
}

export const tidyCount = (groups: TidyGroup[]): number => groups.reduce((n, group) => n + group.rows.length, 0);
