// The apps made from an app's own things (builder.origin.apps.v1): a session in Creative says which app came of it, because the person
// sent its words here from there with "Make an app from this". It is asked by the ids of the way back the words came with
// (madeFrom.ts). Answered only to the app itself and to the person. Nothing but what the app is called, its version, and whether people
// have it leaves; not what was asked, its code or its records. Headless, as appChange.ts is.
import { rowOf } from "./appChange";
import { type MadeFromBook, ORIGINS_KEY, readOrigins } from "./madeFrom";
import type { KvLike } from "./persist";
import { projectKey, projectRows, PROJECTS_KEY } from "../widgets";

export const ORIGIN_APPS = "builder.origin.apps.v1";
/** How many apps one answer holds, and how long a name or a value of `params` can be. */
export const MAX_APPS = 20;
const MAX_PARAMS = 4, MAX_KEY = 64, MAX_VALUE = 256;

export interface OriginApp {
  /** The project in Builder: `{ project: id }` opens it there. */
  id: string; name: string;
  /** The version on screen in Builder, 1 for the first. */
  version: number;
  /** A version of it is in this Mini, shared or saved as a file; `appId` is what Mini knows it by then. */
  published?: true; appId?: string;
  params: Record<string, string>;
}

type Asker = { kind?: string; appId?: string };
/** The app itself, or the person. Never another app, and never an assistant working for either. */
export const mayAskOrigin = (actor: Asker | null | undefined, app: unknown, task?: string): boolean =>
  !task && typeof app === "string" && (actor?.kind === "user" || (actor?.kind === "app" && actor.appId === app));

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isText = (x: unknown, max: number): x is string => typeof x === "string" && x !== "" && x.length <= max;
const invalid = (message: string) => Object.assign(new Error(message), { code: "invalid_input" });

/** The apps of `book` made from the thing that `input` names, the one made last first. */
export function madeOf(book: MadeFromBook, input: unknown): MadeFromBook {
  const i = isRecord(input) ? input : {}, params = isRecord(i.params) ? Object.entries(i.params) : [];
  if (!isText(i.app, 100)) throw invalid('"app" must be the id of the app that asks.');
  if (!params.length || params.length > MAX_PARAMS || !params.every(([k, v]) => isText(k, MAX_KEY) && isText(v, MAX_VALUE))) {
    throw invalid(`"params" must hold 1 to ${MAX_PARAMS} short texts, as in the way back the words were sent with.`);
  }
  return book.filter(([, from]) => from.app === i.app && params.every(([k, v]) => Object.hasOwn(from.params, k) && from.params[k] === v)).reverse();
}

export async function originApps(kv: KvLike, input: unknown): Promise<{ apps: OriginApp[] }> {
  const found = madeOf(readOrigins(await kv.get(ORIGINS_KEY)), input), apps: OriginApp[] = [];
  if (!found.length) return { apps };
  const rows = new Map(projectRows(await kv.get(PROJECTS_KEY)).map((p) => [p.id, p]));
  // One at a time: a draft can be most of a megabyte, and the worker has little memory.
  for (const [project, { params }] of found) {
    const row = rows.get(project);
    if (!row) continue;
    const raw = await kv.get(projectKey(project)), { name, version, published } = rowOf(row, raw, "");
    // Deleted, or nothing is made yet.
    if (!version) continue;
    const appId = published && isRecord(raw) && isText(raw.id, 100) ? raw.id : undefined;
    apps.push({ id: project, name, version, ...(published ? { published } : {}), ...(appId ? { appId } : {}), params });
    if (apps.length === MAX_APPS) break;
  }
  return { apps };
}
