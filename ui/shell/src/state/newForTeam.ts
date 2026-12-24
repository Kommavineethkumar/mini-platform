// What an update brought for a team, in the "What's new" note (frame/WhatsNew.tsx): a few of the jobs of "What your team can do"
// (canDoStore.ts), each one press from what does it. Only somebody who comes from a Mini that had none of them reads it, and only
// where there is a team: a person on their own finds the note as it always was.
import { teamJobs, type Job } from "./canDoStore";

/** The last Mini that had none of these. Whoever updates from a later one has seen them. */
export const LAST_WITHOUT = "0.1.1-beta.2";
/** The jobs the note names, the first ones first. At most this many of them: the rest are in the list itself. */
const NAMED = ["here", "changed", "poll", "rules", "ask", "see"];
export const NEW_MOST = 4;

const partsOf = (v: string): { core: number[]; pre: number[] | null } => {
  const [core = "", pre] = (v.split("+")[0] ?? "").split(/-(.*)/s);
  return { core: core.split(".").map((n) => Number.parseInt(n, 10) || 0), pre: pre === undefined ? null : (pre.match(/\d+/g) ?? []).map(Number) };
};
const order = (a: readonly number[], b: readonly number[]): number => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (a[i] ?? 0) - (b[i] ?? 0); if (d) return d; }
  return 0;
};
/** Whether `version` is this one or came before it. A pre-release comes before the version it is for. */
export function notAfter(version: string, last: string): boolean {
  const a = partsOf(version), b = partsOf(last), d = order(a.core, b.core);
  if (d || !a.pre || !b.pre) return d ? d < 0 : !!a.pre || !b.pre;
  return order(a.pre, b.pre) <= 0;
}

/** What is new for the team in front, for somebody who had Mini `from`. Empty when there is nothing to say. */
export function newForTeam(from: string): Job[] {
  if (!notAfter(from, LAST_WITHOUT)) return [];
  const jobs = teamJobs.value.flatMap((g) => g.jobs);
  return NAMED.flatMap((id) => jobs.find((j) => j.id === id) ?? []).slice(0, NEW_MOST);
}
