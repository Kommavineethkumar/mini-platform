// Somebody covers for the one who runs a shared recipe (teamRuns.ts) while they are away. Three presses, each on its own person's
// Mini: the one who runs it asks for cover until a day; a teammate says yes, which turns on a routine of the teammate's own, with
// their own copy, answers and rights; then the first one skips their own runs until that day. In that order there is no moment at
// which nobody runs it, and both are told while both do. Both ends are the same instant: the cover's routine starts nothing from
// then on (`Routine.endsAt`), and the skipped one goes on by itself (`skipUntil`), whether or not either is connected.
//
// Entries of the shared recipes' room (teamRecipes.ts), which an older Recipes leaves out as something it does not know:
//   offer~<shared recipe>~<who runs it>~<who offers>   "I can cover for you": it turns nothing on
//   cover~<shared recipe>~<who runs it>                 the ask: until when, and the times it runs at
//   covers~<shared recipe>~<who runs it>                the yes. One for each ask, so of two at once the portal takes the first
// Whose an entry is goes by the portal's word (`entry.by`). Pure: nothing here is stored or sent.
import type { CollabEntry } from "@mini/types";
import { type Recipe, type Routine, type ScheduleForm, validZone } from "./core";
import { readRoutineStart } from "./offer";
import { isRecord, personName } from "./suggestions";
import type { TeamLinks, TeamRecipe } from "./teamRecipes";
import { recipesFor, whenOf } from "./teamRuns";

const ASK = "cover~", YES = "covers~", OFFER = "offer~";
const HOUR = 3_600_000;
/** An offer that nobody took up is over by itself. */
const OFFER_MS = 14 * 24 * HOUR;
const FAR_MS = 367 * 24 * HOUR;
const ITEM = /^[a-z0-9-]+~./, ID = /^[\w-]{1,40}$/;

/** When a covered recipe runs: the asker's own times, with the zone they are in. */
export interface Times { schedule: ScheduleForm; tz: number }
export interface CoverValue extends Times {
  v: 1; kind: "cover"; id: string; by: string;
  /** The moment their own runs go on again: `day` ("2026-12-28") as it begins where they are. */
  until: number; day: string;
  /** Their own runs are skipped until then. */
  skips?: true;
}
export interface CoversValue { v: 1; kind: "covers"; by: string; /** The ask's id. */ to: string }
export interface OfferValue { v: 1; kind: "offer"; by: string }

export interface Cover extends Times {
  item: string;
  /** Who asks. */
  person: string; by: string; mine: boolean;
  id: string; until: number; day: string; skips: boolean;
  /** Who said yes. */
  who?: { person: string; by: string; mine: boolean };
}
export interface CoverOffer { item: string; to: string; person: string; by: string; mine: boolean }

export const coverId = (item: string, person: string): string => `${ASK}${item}~${person}`;
export const coversId = (item: string, person: string): string => `${YES}${item}~${person}`;
export const offerId = (item: string, to: string, person: string): string => `${OFFER}${item}~${to}~${person}`;

/** Times that anyone can run at: what waits for an event, runs once or has a pattern of its own is not one. */
function timesOf(schedule: unknown, tz: unknown): Times | null {
  const form = readRoutineStart({ schedule })?.schedule, zone = isRecord(schedule) && typeof schedule.timeZone === "string" && validZone(schedule.timeZone) ? schedule.timeZone : undefined;
  if (!form || ["cron", "once", "event"].includes(form.kind) || typeof tz !== "number" || !Number.isInteger(tz) || Math.abs(tz) > 14 * 60) return null;
  return { schedule: { ...form, ...(zone ? { timeZone: zone } : {}) }, tz };
}
/** "Every Monday at 9:00 AM (India Standard Time)". */
export const timesWords = (t: Times): string => whenOf([{ enabled: true, schedule: t.schedule, tzOffsetMinutes: t.tz }]);

// ---------------------------------------------------------------- the entries

export function readCover(v: unknown): CoverValue | null {
  if (!isRecord(v) || v.v !== 1 || v.kind !== "cover" || typeof v.id !== "string" || !ID.test(v.id) || typeof v.until !== "number" || typeof v.day !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.day), utc = m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : NaN, times = timesOf(v.schedule, v.tz);
  // The day people read and the moment it ends have to be the same thing, somewhere on earth.
  if (!times || !(v.until - utc >= -14 * HOUR && v.until - utc <= 12 * HOUR) || new Date(utc).toISOString().slice(0, 10) !== v.day) return null;
  return { v: 1, kind: "cover", id: v.id, by: personName(v.by) || "A teammate", until: v.until, day: v.day, ...times, ...(v.skips === true ? { skips: true } : {}) };
}
export const readCovers = (v: unknown): CoversValue | null =>
  (isRecord(v) && v.v === 1 && v.kind === "covers" && typeof v.to === "string" && ID.test(v.to) ? { v: 1, kind: "covers", by: personName(v.by) || "A teammate", to: v.to } : null);
export const readOffer = (v: unknown): OfferValue | null =>
  (isRecord(v) && v.v === 1 && v.kind === "offer" ? { v: 1, kind: "offer", by: personName(v.by) || "A teammate" } : null);

/** The asks that are not over, each with who said yes. */
export function coverList(entries: readonly CollabEntry<unknown>[], me: string, now = Date.now()): Cover[] {
  const byId = new Map(entries.map((e) => [e.id, e]));
  return entries.flatMap((e): Cover[] => {
    const item = e.id.slice(ASK.length, -e.by.length - 1);
    const c = ITEM.test(item) && e.id === coverId(item, e.by) ? readCover(e.value) : null;
    if (!c || c.until <= now || c.until > now + FAR_MS) return [];
    const yes = byId.get(coversId(item, e.by)), said = yes && yes.by !== e.by ? readCovers(yes.value) : null;
    return [{
      item, person: e.by, by: c.by, mine: e.by === me, id: c.id, until: c.until, day: c.day, schedule: c.schedule, tz: c.tz, skips: !!c.skips,
      ...(yes && said?.to === c.id ? { who: { person: yes.by, by: said.by, mine: yes.by === me } } : {}),
    }];
  });
}

/** Who offers to cover for whom, whoever offered first first. */
export function offerList(entries: readonly CollabEntry<unknown>[], me: string, now = Date.now()): CoverOffer[] {
  return entries.filter((e) => e.id.startsWith(OFFER) && e.id.endsWith(`~${e.by}`) && (e.pending || e.at > now - OFFER_MS)).sort((a, b) => a.seq - b.seq).flatMap((e): CoverOffer[] => {
    // A recipe's id and a person's have no "~" in them.
    const [recipe, author, to, ...rest] = e.id.slice(OFFER.length).split("~"), item = `${recipe}~${author}`, o = readOffer(e.value);
    return o && to && rest.length === 1 && to !== e.by && ITEM.test(item) ? [{ item, to, person: e.by, by: o.by, mine: e.by === me }] : [];
  });
}

/** This person's own entries of these kinds that nothing needs any more. */
export function spentCover(entries: readonly CollabEntry<unknown>[], me: string, shared: ReadonlySet<string>, now = Date.now()): string[] {
  const asks = new Map(coverList(entries, me, now).map((c) => [coversId(c.item, c.person), c])), offers = new Set(offerList(entries, me, now).filter((o) => shared.has(o.item)).map((o) => offerId(o.item, o.to, o.person)));
  return entries.filter((e) => e.by === me && (
    (e.id.startsWith(ASK) && e.id.endsWith(`~${me}`) && (!shared.has(e.id.slice(ASK.length, -me.length - 1)) || (readCover(e.value)?.until ?? 0) <= now))
    || (e.id.startsWith(YES) && !asks.get(e.id)?.who?.mine)
    || (e.id.startsWith(OFFER) && !offers.has(e.id)))).map((e) => e.id);
}

// ---------------------------------------------------------------- the routines on both sides

/** This person's routine that runs a shared recipe, when somebody else could run it for them: there is one, and it runs at set times. */
export function coverable<R extends Routine>(item: Pick<TeamRecipe, "key" | "mine">, recipes: readonly Recipe[], links: TeamLinks, routines: readonly R[]): { routine: R; times: Times } | null {
  const own = recipesFor(item, recipes, links), rows = routines.filter((r) => r.enabled && !r.cover && own.has(r.recipeId)), [routine] = rows;
  const times = routine && rows.length === 1 && !routine.triggerOnEvent ? timesOf(routine.schedule, routine.tzOffsetMinutes) : null;
  return routine && times ? { routine, times } : null;
}
/** The routine with which this person covers, while it is on. */
export const coveringWith = <R extends Pick<Routine, "enabled" | "cover" | "endsAt">>(routines: readonly R[], id: string, now = Date.now()): R | undefined =>
  routines.find((r) => r.enabled && r.cover?.ask === id && (r.endsAt ?? 0) > now);

/** "Monday, December 28": a day of the calendar, the same one for every reader. */
export function dayWords(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y ?? 0, (m ?? 1) - 1, d).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
}
