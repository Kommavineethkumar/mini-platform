// What this person did that a team's rules have still to look at (teamRulesRun.ts), kept on this device until they have: Mini is often
// closed right after the last task is finished, or the Portal is away for a while. Each thing leaves the list once it was looked at,
// whether or not a rule was for it.
import type { Moment } from "@mini/types/teamRules";

export const OWED_KEY = "mini.rules.owed";
const MOST = 50;
interface Seen { seq: number; ts: number; to?: string }
export interface Owed {
  id: string; /** When it was done: the same thing done again is another one. */ at: number;
  task?: { account: string; org: string; workspace: string; project: string; task: string; added?: Seen; moved?: Seen; given?: Seen; since: number };
  item?: { account: string; org: string; workspace: string; project: string; app: string; key: string; title: string; moment: Moment; mute?: true };
  /** A record was changed or removed, and a number in another app may have to follow it (teamRulesAmounts.ts). */
  follow?: { account: string; org: string; workspace: string; app: string; table: string; id: string; /** This rule could not reach the team when it was its turn, and has still to do it. */ late?: string };
  /** A record of a made app was added or changed. `was`: what the fields said before that rules ask for; null when there was none, left out when that is not known. */
  record?: { account: string; org: string; workspace: string; app: string; table: string; id: string; seq: number; ts: number; was?: Record<string, unknown> | null };
}

const good = (v: unknown): v is Owed => !!v && typeof v === "object" && typeof (v as Owed).id === "string" && typeof (v as Owed).at === "number" && (!!(v as Owed).task || !!(v as Owed).item || !!(v as Owed).record || !!(v as Owed).follow);
function all(): Owed[] {
  try { const v: unknown = JSON.parse(localStorage.getItem(OWED_KEY) ?? "[]"); return Array.isArray(v) ? v.filter(good) : []; } catch { return []; }
}
function keep(list: Owed[]): void {
  try { if (list.length) localStorage.setItem(OWED_KEY, JSON.stringify(list.slice(-MOST))); else localStorage.removeItem(OWED_KEY); } catch { /* private mode: only this window knows */ }
}
export const owe = (it: Owed): void => keep([...all().filter((o) => o.id !== it.id), it]);
/** It was looked at, or taken back. With `at`, only if it is still that one: something newer about the same item stays. */
export function paid(id: string, at?: number): void {
  const now = all(), rest = now.filter((o) => o.id !== id || (at !== undefined && o.at !== at));
  if (rest.length < now.length) keep(rest);
}
export const owes = (it: Owed): boolean => all().some((o) => o.id === it.id && o.at === it.at);
/** What is left from no longer ago than `since`. The rest is let go. */
export function owedNow(since: number): Owed[] {
  const now = all(), left = now.filter((o) => o.at >= since);
  if (left.length < now.length) keep(left);
  return left;
}
