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
// A yes also says whether the cover still runs (`tells`), as its sheet said before the press: that it is on, that its last run did
// not go as it should or that it is paused, and that it stopped. A stopped one answers no ask (`to: "off"`), so that an older Recipes
// reads that nobody covers. All of it comes from the covering person's own Mini, while Recipes is open there: silence means only that.
// Whose an entry is goes by the portal's word (`entry.by`). Pure: nothing here is stored or sent.
import type { CollabEntry } from "@mini/types";
import { type Recipe, type Routine, type RunRecord, type ScheduleForm, validZone } from "./core";
import { readRoutineStart } from "./offer";
import { runsMonthsApart } from "./recipeFile";
import { isRecord, personName } from "./suggestions";
import type { TeamLinks, TeamRecipe } from "./teamRecipes";
import { recipesFor, whenOf } from "./teamRuns";

const ASK = "cover~", YES = "covers~", OFFER = "offer~";
const HOUR = 3_600_000;
/** An offer that nobody took up is over by itself. */
const OFFER_MS = 14 * 24 * HOUR;
const FAR_MS = 367 * 24 * HOUR;
/** A cover that is on says so again after this long, when Recipes is open; without a word for `QUIET_MS` nobody knows. */
const AGAIN_MS = 20 * HOUR, QUIET_MS = 3 * 24 * HOUR;
const OFF = "off";
const ITEM = /^[a-z0-9-]+~./, ID = /^[\w-]{1,40}$/;

/** When a covered recipe runs: the asker's own times, with the zone they are in. */
export interface Times { schedule: ScheduleForm; tz: number }
export interface CoverValue extends Times {
  /** 2 only for one every 2, 3, 6 or 12 months: an older Recipes would cover it every month, so it does not see the ask. */
  v: 1 | 2; kind: "cover"; id: string; by: string;
  /** The moment their own runs go on again: `day` ("2026-12-28") as it begins where they are. */
  until: number; day: string;
  /** Their own runs are skipped until then. */
  skips?: true;
}
/** What is wrong with a cover that is on: its last run did not go as it should, or it is paused for now. */
export type Trouble = "fails" | "paused";
export interface CoversValue {
  v: 1; kind: "covers"; by: string;
  /** The ask's id; "off" once the cover for `off` stopped. */
  to: string; off?: string;
  /** Whoever said yes agreed that this follows their routine. */
  tells?: true;
  trouble?: Trouble;
  /** When it stopped, where that is known. */
  at?: number;
}
/** What the covering person's Mini has to tell now. */
export type CoverWord = { on: true; trouble?: Trouble } | { on: false; trouble?: Trouble; at: number };
export interface OfferValue { v: 1; kind: "offer"; by: string }

export interface Cover extends Times {
  item: string;
  /** Who asks. */
  person: string; by: string; mine: boolean;
  id: string; until: number; day: string; skips: boolean;
  /** Who said yes. */
  who?: { person: string; by: string; mine: boolean };
  /** What is known of the cover: `heard` is when its Mini last said so. */
  word?: { heard: number; tells: boolean; trouble?: Trouble };
  /** Whoever covered and stopped, while nobody else has said yes. `at` is missing where only the word of it has a time. */
  stopped?: { person: string; by: string; mine: boolean; heard: number; at?: number; trouble?: Trouble };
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
  if (!isRecord(v) || (v.v !== 1 && v.v !== 2) || v.kind !== "cover" || typeof v.id !== "string" || !ID.test(v.id) || typeof v.until !== "number" || typeof v.day !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.day), utc = m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : NaN, times = timesOf(v.schedule, v.tz);
  const v2 = !!times && runsMonthsApart(times.schedule);
  if (v.v === 2 && !v2) return null;
  // The day people read and the moment it ends have to be the same thing, somewhere on earth.
  if (!times || !(v.until - utc >= -14 * HOUR && v.until - utc <= 12 * HOUR) || new Date(utc).toISOString().slice(0, 10) !== v.day) return null;
  return { v: v2 ? 2 : 1, kind: "cover", id: v.id, by: personName(v.by) || "A teammate", until: v.until, day: v.day, ...times, ...(v.skips === true ? { skips: true } : {}) };
}
export function readCovers(v: unknown): CoversValue | null {
  if (!isRecord(v) || v.v !== 1 || v.kind !== "covers" || typeof v.to !== "string" || !ID.test(v.to)) return null;
  return {
    v: 1, kind: "covers", by: personName(v.by) || "A teammate", to: v.to,
    ...(v.to === OFF && typeof v.off === "string" && ID.test(v.off) ? { off: v.off, ...(typeof v.at === "number" && Number.isFinite(v.at) ? { at: v.at } : {}) } : {}),
    ...(v.tells === true ? { tells: true } : {}), ...(v.trouble === "fails" || v.trouble === "paused" ? { trouble: v.trouble } : {}),
  };
}
/** The yes to an ask as it is told. */
export const coversValue = (by: string, ask: string, w: CoverWord): CoversValue =>
  ({ v: 1, kind: "covers", by, ...(w.on ? { to: ask } : { to: OFF, off: ask, at: w.at }), tells: true, ...(w.trouble ? { trouble: w.trouble } : {}) });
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
    const heard = !yes || yes.pending ? now : yes.at, trouble = said?.trouble ? { trouble: said.trouble } : {}, from = yes && said && { person: yes.by, by: said.by, mine: yes.by === me };
    return [{
      item, person: e.by, by: c.by, mine: e.by === me, id: c.id, until: c.until, day: c.day, schedule: c.schedule, tz: c.tz, skips: !!c.skips,
      ...(from && said?.to === c.id ? { who: from, word: { heard, tells: !!said.tells, ...trouble } } : {}),
      // Their clock may be off: a cover can't have stopped after the word of it came.
      ...(from && said?.off === c.id ? { stopped: { ...from, heard, ...trouble, ...(said.at !== undefined && said.at <= heard && said.at > heard - FAR_MS ? { at: said.at } : {}) } } : {}),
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
    || (e.id.startsWith(YES) && !(asks.get(e.id)?.who ?? asks.get(e.id)?.stopped)?.mine)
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

type CoverRow = Pick<Routine, "enabled" | "cover" | "endsAt" | "updatedAt" | "pausedReason" | "skipUntil"> & { held?: unknown; history?: readonly Pick<RunRecord, "status" | "at">[] };
/**
 * What the team should hear of a cover this person said yes to, or null while what it has still holds. Only from the computer the
 * routine is on, or was: `deleted` is what Recipes there still keeps. Another computer of theirs knows nothing of it.
 */
export function coverWord(c: Cover, rows: readonly CoverRow[], deleted: readonly { cover?: Routine["cover"]; keptAt: number }[], now = Date.now()): CoverWord | null {
  if (!c.who?.mine || !c.word?.tells) return null;
  // Said yes to a second time, there are two of them here: the later one counts.
  const row = coveringWith(rows as (CoverRow & Routine)[], c.id, now) ?? rows.filter((r) => r.cover?.ask === c.id).sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const last = row?.history?.[0], kept = Math.max(0, ...deleted.filter((k) => k.cover?.ask === c.id).map((k) => k.keptAt));
  const failed = last?.status === "error" || last?.status === "partial" || last?.status === "skipped" ? { trouble: "fails" as const } : {};
  if (row?.enabled) {
    const word: CoverWord = { on: true, ...(row.held || (row.skipUntil ?? 0) > now ? { trouble: "paused" } : failed) };
    return word.trouble === c.word.trouble && now - c.word.heard < AGAIN_MS ? null : word;
  }
  // One that Mini turned off after its runs failed went off with the last of them.
  if (row && row.updatedAt >= kept) return { on: false, at: Math.min(now, Math.max(row.updatedAt, row.pausedReason && last ? last.at : 0)), ...(row.pausedReason ? failed : {}) };
  return kept ? { on: false, at: Math.min(now, kept) } : null;
}
/** Nothing was heard of this cover for so long that nobody can say whether it runs. */
export const quiet = (c: Cover, now = Date.now()): boolean => !!c.word && now - c.word.heard > QUIET_MS;

/** "Monday, December 28": a day of the calendar, the same one for every reader. */
export function dayWords(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y ?? 0, (m ?? 1) - 1, d).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
}
