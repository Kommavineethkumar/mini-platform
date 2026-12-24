// Which version of a teammate's app a copy of it started from. By itself, because a draft is read in places that open no team.

/** A version of an app shown to the team: the app's key there, the version's number and the sha of its page. */
export interface TeamBase { app: string; number: number; version: string }

/** The key of an app shown to the team, as core/teamApps.ts makes them: its project, then the account that shows it. */
export const TEAM_KEY = /^app~[a-z0-9-]{1,60}~[^~]{1,80}$/i;

/** From a teammate's entry or from storage; undefined when it is not one. */
export function readBase(raw: unknown): TeamBase | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const { app, number, version } = raw as Record<string, unknown>;
  if (typeof app !== "string" || !TEAM_KEY.test(app) || typeof version !== "string" || !/^[0-9a-f]{64}$/.test(version)) return undefined;
  return { app, number: typeof number === "number" && Number.isInteger(number) && number > 0 && number < 100_000 ? number : 1, version };
}
