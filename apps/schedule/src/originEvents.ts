// The events made from an app's own things (schedule.origin.events.v1): a session in Creative says when its follow-up is, because the
// person sent it here from there. Pure. The app names its thing by the way back it gave when it sent it (`back.params`, origin.ts).
//
// Where an event was made from is read only where nobody else writes it: on the event itself when it is this person's alone, else in
// what this device kept beside it. An event others see never says it itself. The app can also name events it heard of from the
// person's teammates by their ids. Nothing but when they are leaves, and the title of one that is not Only me.
import { eventWhen } from "./eventWhen";
import type { Stored } from "./model";
import { isRecord, readOrigin, type Origin, type Origins } from "./origin";

const refuse = (message: string): Error => Object.assign(new Error(message), { code: "invalid_input" });

/** How many events one answer holds, how many ids one ask names, and how long a name or a value of `params` can be. */
export const MAX_EVENTS = 20;
export const MAX_IDS = 50;
const MAX_PARAMS = 4, MAX_KEY = 64, MAX_VALUE = 256;

export interface OriginEvent {
  id: string; start: number; end: number;
  /** Left out for an Only me event, which says `private` instead. */
  title?: string;
  repeats?: true; private?: true;
  /** What the way back it was made with holds; left out for one only its id was known of. */
  params?: Record<string, string>;
}
export interface OriginEvents {
  events: OriginEvent[];
  /** There may be more: not every event could be read or listed, or this device has not heard of one that was named. */
  incomplete?: true;
}

const isText = (x: unknown, max: number): x is string => typeof x === "string" && x !== "" && x.length <= max;

function readAsk(input: unknown): { app: string; params: [string, string][]; ids: ReadonlySet<string> } {
  const i = isRecord(input) ? input : {}, params = isRecord(i.params) ? Object.entries(i.params) : [];
  if (!isText(i.app, 100)) throw refuse('"app" must be the id of the app that asks.');
  if (!params.length || params.length > MAX_PARAMS || !params.every((p): p is [string, string] => isText(p[0], MAX_KEY) && isText(p[1], MAX_VALUE))) {
    throw Object.assign(new Error(`"params" must hold 1 to ${MAX_PARAMS} short texts, as in the way back the events were made with.`), { code: "invalid_input" });
  }
  if (i.ids !== undefined && !(Array.isArray(i.ids) && i.ids.length <= MAX_IDS && i.ids.every((x) => isText(x, MAX_VALUE)))) throw refuse(`"ids" must be at most ${MAX_IDS} ids of events.`);
  return { app: i.app, params, ids: new Set(i.ids as string[] | undefined) };
}

/** The texts of the way back, when it is this app's and holds everything that was asked for. */
function matched(from: Origin | null | undefined, app: string, params: readonly [string, string][]): Record<string, string> | null {
  const back = from?.app === app ? from.back?.params : undefined;
  if (!back || !params.every(([k, v]) => Object.hasOwn(back, k) && back[k] === v)) return null;
  return Object.fromEntries(Object.entries(back).filter((e): e is [string, string] => typeof e[1] === "string"));
}

/**
 * `origins`: what this device kept of the events others see. `onlyMe`: the Only me events, which a personal workspace's own schedule
 * is not. `known`: this device has heard of that shared event, also of one that was deleted.
 */
export function originEvents(events: readonly Stored[], input: unknown, now: number, o: { origins: Origins; onlyMe: ReadonlySet<Stored>; known: (id: string) => boolean; incomplete?: boolean; /** Without the way back, for who only asks when it is. */ brief?: boolean }): OriginEvents {
  const { app, params, ids } = readAsk(input), kept = new Map(o.origins);
  const found = events.flatMap((s): OriginEvent[] => {
    const at = matched(s.private ? readOrigin(s.value.from) : kept.get(s.id), app, params);
    if (!at && (s.private || !ids.has(s.id))) return [];
    const { start, end, title, repeats, private: mine } = eventWhen([{ ...s, private: o.onlyMe.has(s) }], { id: s.id }, now, { includePrivate: false });
    if (start === undefined || end === undefined || end <= now) return [];
    return [{ id: s.id, start, end, ...(title && !(o.brief && s.private) ? { title } : {}), ...(repeats ? { repeats } : {}), ...(mine ? { private: mine } : {}), ...(at && !o.brief ? { params: at } : {}) }];
  }).sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : 1));
  const more = o.incomplete || found.length > MAX_EVENTS || [...ids].some((id) => !o.known(id));
  return { events: found.slice(0, MAX_EVENTS), ...(more ? { incomplete: true } : {}) };
}
