// Which version of a teammate's app a copy of it started from. By itself, because a draft is read in places that open no team.

/** A version of an app shown to the team: the app's key there, the version's number and the sha of its page. */
export interface TeamBase { app: string; number: number; version: string }

/** What a copy started from, or the last version of that app that it took in. The ones it took in say in which version of the copy they
 *  are (`at`, its sha), because Undo goes back to one without them; `before` is what the copy had until then. `page` is the maker's page:
 *  the copy need not have it among its own versions, and the next one is put together from it. */
export interface TeamOrigin extends TeamBase { page?: string; at?: string; before?: TeamOrigin }
/** How many versions taken in a copy remembers, for Undo. */
export const MAX_BEFORE = 8;

/** The key of an app shown to the team, as core/teamApps.ts makes them: its project, then the account that shows it. */
export const TEAM_KEY = /^app~[a-z0-9-]{1,60}~[^~]{1,80}$/i;

const SHA = /^[0-9a-f]{64}$/;
/** The most an app's page holds (app/history.ts MAX_SOURCE_BYTES). */
const MAX_PAGE = 160 * 1024;
/** From a teammate's entry or from storage; undefined when it is not one. */
export function readBase(raw: unknown): TeamBase | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const { app, number, version } = raw as Record<string, unknown>;
  if (typeof app !== "string" || !TEAM_KEY.test(app) || typeof version !== "string" || !SHA.test(version)) return undefined;
  return { app, number: typeof number === "number" && Number.isInteger(number) && number > 0 && number < 100_000 ? number : 1, version };
}
/** From storage. */
export function readOrigin(raw: unknown, deep = MAX_BEFORE): TeamOrigin | undefined {
  const base = readBase(raw);
  if (!base) return undefined;
  const { page, at, before } = raw as Record<string, unknown>, first = deep > 0 ? readOrigin(before, deep - 1) : undefined;
  return { ...base, ...(typeof page === "string" && page.length <= MAX_PAGE ? { page } : {}), ...(typeof at === "string" && SHA.test(at) ? { at } : {}), ...(first ? { before: first } : {}) };
}
