// Password health, without the screen (Health.tsx draws it). Mini rates each saved password where it is kept and answers with a
// score, a word for why a weak one is weak, and which logins share a password, all by item id (`vault/health`,
// crates/mini-caps/src/vault_health.rs). Vault never sees a password, and nothing here is stored: it is worked out again from
// what Mini says each time the list changes.
import { isOldLogin } from "./age";
import type { Item } from "./core";
import { siteHost } from "./changeCore";

export type Why = "common" | "own" | "pattern" | "digits" | "few_words" | "short";
/** 0 to 4, in the words of `vault/checkPassword`. `why` comes with a weak one only. */
export interface Rated { score: 0 | 1 | 2 | 3 | 4; why?: Why }
export interface Health {
  ratings: ReadonlyMap<string, Rated>;
  /** For a login that shares its password: the ids of the others. */
  shared: ReadonlyMap<string, string[]>;
}

export const STRENGTH = ["Very weak", "Weak", "Fair", "Strong", "Very strong"] as const;
/** To follow a name, or "Easy to guess: " once its first letter is small. */
export const WHY: Record<Why, string> = {
  common: "A common word with little added.",
  own: "Made from the site or your name there.",
  pattern: "Keys that follow one another, or something repeated.",
  digits: "Only numbers.",
  few_words: "All its words are from a short list that an earlier Vault picked from.",
  short: "Too short to be hard to guess.",
};
const isWhy = (why: unknown): why is Why => typeof why === "string" && Object.hasOwn(WHY, why);

/** What Mini answered, or null when it is not such an answer or the vault is locked. */
export function readHealth(answer: unknown): Health | null {
  const a = answer as { locked?: unknown; logins?: unknown; reused?: unknown } | null | undefined;
  if (!a || a.locked !== false || !Array.isArray(a.logins) || !Array.isArray(a.reused)) return null;
  const ratings = new Map<string, Rated>(), shared = new Map<string, string[]>();
  for (const login of a.logins as { id?: unknown; score?: unknown; why?: unknown }[]) {
    if (typeof login?.id !== "string" || ![0, 1, 2, 3, 4].includes(login.score as number)) continue;
    ratings.set(login.id, { score: login.score as Rated["score"], ...(isWhy(login.why) ? { why: login.why } : {}) });
  }
  for (const group of a.reused) {
    if (!Array.isArray(group)) continue;
    const ids = group.filter((id): id is string => typeof id === "string");
    if (ids.length > 1) for (const id of ids) shared.set(id, ids.filter(other => other !== id));
  }
  return { ratings, shared };
}

/** Two logins a person would call the same: "www." and capitals aside. Empty when either half is missing. */
export function sameLogin(item: Item): string {
  const host = siteHost(item.site).replace(/^www\./, ""), username = item.username?.trim().toLowerCase();
  return host && username ? `${host}\n${username}` : "";
}

/**
 * Who shares a password with whom, among the logins that are here. Two copies of one login have the same password because they are the
 * same thing, so they do not count against each other.
 */
export function sharedAmong(logins: Item[], shared: ReadonlyMap<string, string[]>): Map<string, string[]> {
  const byId = new Map(logins.map(login => [login.id, login]));
  const out = new Map<string, string[]>();
  for (const login of logins) {
    const mine = sameLogin(login);
    const others = (shared.get(login.id) ?? []).filter(id => { const other = byId.get(id); return !!other && !(mine && sameLogin(other) === mine); });
    if (others.length) out.set(login.id, others);
  }
  return out;
}

/** The worst thing about a login's password, and only that: each login is in one place. */
export type Standing = "weak" | "shared" | "old" | "fine";
export function standing(login: Item, rated: Rated | undefined, shares: boolean, now = Date.now()): Standing {
  if (rated && rated.score < 2) return "weak";
  if (shares) return "shared";
  return isOldLogin(login, now) ? "old" : "fine";
}

export type Tone = "ok" | "warn" | "danger";
export interface Overall { /** 0 to 100. 100 only when nothing is weak, shared or old. */ score: number; tone: Tone; counts: Record<Standing, number>; logins: number; /** Logins Mini could not read. */ unread: number }

/** What one login takes off: a password anyone can guess takes the most, one that is only old next to nothing. */
const TAKES = { veryWeak: 1, weak: 0.8, shared: 0.6, old: 0.1 };
/** Below 1, a few bad ones still show in a long list: 3 of 200 make 95, not 99. */
const BEND = 0.7;

/** How the whole vault stands, or null with no login that could be rated. */
export function overall(logins: Item[], health: Health, now = Date.now()): Overall | null {
  const counts: Overall["counts"] = { weak: 0, shared: 0, old: 0, fine: 0 };
  const shares = sharedAmong(logins, health.shared);
  let takes = 0, rated = 0;
  for (const login of logins) {
    const rating = health.ratings.get(login.id);
    if (!rating) continue;
    rated++;
    const how = standing(login, rating, shares.has(login.id), now);
    counts[how]++;
    takes += how === "weak" ? (rating.score === 0 ? TAKES.veryWeak : TAKES.weak) : how === "shared" ? TAKES.shared : how === "old" ? TAKES.old : 0;
  }
  if (!rated) return null;
  const exact = 100 * (1 - (takes / rated) ** BEND);
  const score = takes ? Math.min(99, Math.round(exact)) : 100;
  return { score, tone: score >= 80 ? "ok" : score >= 50 ? "warn" : "danger", counts, logins: rated, unread: logins.length - rated };
}

const some = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** "2 weak, 3 used more than once and 1 old". Empty when there is nothing to change. */
export function countWords({ weak, shared, old }: Overall["counts"]): string {
  const parts = [weak && `${weak} weak`, shared && `${shared} used more than once`, old && `${old} not changed in a year`].filter(Boolean) as string[];
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0] ?? "";
}
/** The one sentence about the whole vault. */
export function headline({ score, counts, logins }: Overall): string {
  const change = counts.weak + counts.shared;
  if (score === 100) return logins === 1 ? "Your password is in good shape" : "Your passwords are in good shape";
  if (!change) return `${some(counts.old, "password has", "passwords have")} not been changed in a year`;
  return `${some(change, "password is", "passwords are")} worth changing`;
}
