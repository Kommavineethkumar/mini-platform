// Where a copy from another workspace came from (docs/design/builder-carry.md). By itself, because a draft is read in places that
// copy nothing, with the two words that say whether copying is offered at all.

/** The workspace and the project that a copy was made from, the version it was then, and the sha of the page as it is kept in the copy. */
export interface CarriedFrom { workspace: string; app: string; number: number; version: string }
/** A version of an app in another workspace that a turn took in: `version` is the sha of the page there, `page` its sha as it is kept here
 *  (it is cleaned on the way). It stays with the turn, so that Undo takes it back too. */
export interface Took extends CarriedFrom { page: string }
/** The same, with when it was taken in: the last one that either side still has is what the two had in common last. */
export interface TookAt extends Took { time: number }
export const sameApp = (a: Pick<CarriedFrom, "workspace" | "app"> | undefined, b: { workspace?: unknown; app?: unknown } | null | undefined): boolean => Boolean(a && a.workspace === b?.workspace && a.app === b.app);

const SHA = /^[0-9a-f]{64}$/;
const PROJECT = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,99}$/;
const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 200 && !/\s/.test(v);

/** From storage or from the shell; undefined when any of it is not what it says. */
export function readCarried(raw: unknown): CarriedFrom | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const { workspace, app, number, version } = raw as Record<string, unknown>;
  if (!isId(workspace) || typeof app !== "string" || !PROJECT.test(app)) return undefined;
  if (typeof number !== "number" || !Number.isInteger(number) || number < 1 || number > 99_999) return undefined;
  if (typeof version !== "string" || !SHA.test(version)) return undefined;
  return { workspace, app, number, version };
}

export function readTook(raw: unknown): Took | undefined {
  const from = readCarried(raw), page = (raw as { page?: unknown } | null)?.page;
  return from && typeof page === "string" && SHA.test(page) ? { ...from, page } : undefined;
}
/** From the shell: what the other side took in, and when. */
export const readTooks = (raw: unknown): TookAt[] => (Array.isArray(raw) ? raw.slice(-100) : []).flatMap((r) => {
  const took = readTook(r), time = (r as { time?: unknown } | null)?.time;
  return took && typeof time === "number" && Number.isFinite(time) ? [{ ...took, time }] : [];
});

/** Move or copy an app to another workspace: on for everyone, off only when explicitly turned off in Builder settings. */
export const CARRY_SETTING = "labsCarry";
export const carryOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.[CARRY_SETTING] !== false;

/** The command the shell says "there is another workspace" with (ui/shell/src/frame/carryBuilder.ts). Yes or no, never which. */
export const CARRY_COMMAND = "labs.carry";
export function carryWord(cmd: unknown): boolean | null {
  const c = cmd as { name?: unknown; args?: { on?: unknown } } | null;
  return c && typeof c === "object" && c.name === CARRY_COMMAND ? c.args?.on === true : null;
}
/** Said with that command when the window has moved an app away from here: Builder may have it open, and must not save it again. */
export function carryAway(cmd: unknown): string | undefined {
  const app = carryWord(cmd) !== null && (cmd as { args?: { away?: unknown } }).args?.away;
  return typeof app === "string" && PROJECT.test(app) ? app : undefined;
}
/** Said with that command when the window has changed an app that Builder may have open: look at what is kept. */
export const carryLook = (cmd: unknown): boolean => carryWord(cmd) !== null && (cmd as { args?: { look?: unknown } }).args?.look === true;
