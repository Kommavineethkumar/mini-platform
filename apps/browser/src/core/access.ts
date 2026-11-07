// Per-run approval to let the agent use the person's own tabs (B21b). Pure bookkeeping; the question itself is asked in the UI.
//
// Agent actions work on agent tabs. A personal tab needs the person's yes, asked on first access and valid for one run: the
// Agent's task id when the action carries one (`runId`), otherwise one shared "session" that ends after RUN_IDLE_MS of no use or
// when the person presses Stop or revokes it. Private tabs are never available.

export const RUN_IDLE_MS = 15 * 60_000;
export const SESSION_RUN = "session";

export type Grants = Readonly<Record<string, number>>; // run -> last used (ms)

export const runKey = (runId: unknown): string => (typeof runId === "string" && runId.trim() ? runId.trim().slice(0, 80) : SESSION_RUN);

/** True while `run` has a yes that has not gone idle. */
export const allowed = (g: Grants, run: string, now: number): boolean => {
  const at = g[run];
  return typeof at === "number" && now - at < RUN_IDLE_MS;
};
export const grant = (g: Grants, run: string, now: number): Grants => ({ ...prune(g, now), [run]: now });
export const touch = (g: Grants, run: string, now: number): Grants => (allowed(g, run, now) ? { ...g, [run]: now } : g);
export const revokeAll = (): Grants => ({});
export const revoke = (g: Grants, run: string): Grants => { const { [run]: _r, ...rest } = g; return rest; };
export const prune = (g: Grants, now: number): Grants => Object.fromEntries(Object.entries(g).filter(([, at]) => now - at < RUN_IDLE_MS));
export const active = (g: Grants, now: number): string[] => Object.keys(prune(g, now));
