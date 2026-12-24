// What an app was made from: the session, the card or the frame whose "Make an app from this" its words came by (handoff.ts). Kept
// for every such app, so that the app it came from can say what became of it (originApps.ts). Ids only, and on this device alone:
// beside the apps, never in one, so that a copy, a file and a shared app say nothing of it. The path that Trail (Labs) keeps and
// shows is another thing (trail.ts).
import type { Back } from "./handoff";

export const ORIGINS_KEY = "builder:origins";
/** The newest that are kept. */
export const MAX_ORIGINS = 200;

/** `app`: whose thing it is, by its id in Mini. `params`: which one, as that app's way back names it. */
export interface MadeFrom { app: string; params: Record<string, string> }
/** By project, the one made last at the end. */
export type MadeFromBook = readonly (readonly [project: string, from: MadeFrom])[];

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** The ids of a way back; its words (a session's title and kind) are the other app's to know. */
export function madeFrom(back: Back): MadeFrom {
  const app = `dev.mini.${back.app}`;
  if (back.app === "canvas") return { app, params: { ...back.params } };
  const { session, card } = back.params;
  return { app, params: { session, ...(card ? { card } : {}) } };
}

/** The book as stored; what is no entry of it is left out. */
export function readOrigins(stored: unknown): MadeFromBook {
  return (Array.isArray(stored) ? stored : []).flatMap((e: unknown): MadeFromBook => {
    const [project, from] = Array.isArray(e) ? (e as unknown[]) : [];
    if (typeof project !== "string" || !project || !isRecord(from) || typeof from.app !== "string" || !isRecord(from.params)) return [];
    const params = Object.entries(from.params).filter((p): p is [string, string] => typeof p[1] === "string");
    return params.length ? [[project, { app: from.app, params: Object.fromEntries(params) }]] : [];
  });
}

/** The book with this app in it. `kept`: Builder still has that project; one deleted since goes here, so a delete can be undone until then. */
export const withOrigin = (stored: unknown, project: string, from: MadeFrom, kept: (project: string) => boolean): MadeFromBook =>
  [...readOrigins(stored).filter(([p]) => p !== project && kept(p)), [project, from] as const].slice(-MAX_ORIGINS);
