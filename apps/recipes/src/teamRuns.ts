// Who runs a shared recipe for the team: someone with a routine for it says so, in one line that they saw before it went, so that
// nobody else schedules the same thing without knowing. The line holds their name and when it runs, in words. Nothing else of the
// routine goes: not its name, inputs, runs or ids. It never follows the routine by itself: the app says when it no longer fits,
// and the person presses to change it or take it away.
//
// An entry of the shared recipes' room (teamRecipes.ts), which an older Recipes leaves out as something it does not know:
//   runs~<shared recipe>~<who runs it>
// Whose it is goes by the portal's word (`entry.by`). Pure: nothing here is stored or sent.
import type { CollabEntry } from "@mini/types";
import { type Recipe, type Routine, effectiveZone } from "./core";
import { seen } from "./recipeFile";
import { startWords } from "./routineWords";
import { namesOf } from "./runDid";
import { RUNS, isRecord, personName } from "./suggestions";
import type { TeamLinks, TeamRecipe } from "./teamRecipes";

const WHEN_MOST = 400;
/** So many of a person's times are said; whoever has more runs it "at other times" too. */
const TIMES_MOST = 3;

// ---------------------------------------------------------------- when, in words

type Runs = Pick<Routine, "schedule" | "triggerOnEvent" | "after" | "record" | "tzOffsetMinutes">;
const cleanWhen = (v: unknown): string => (typeof v === "string" ? [...seen(v.slice(0, WHEN_MOST * 4)).replace(/\s+/g, " ").trim()].slice(0, WHEN_MOST).join("") : "");
/** As it stands inside a sentence: "every Monday at 9:00 AM". */
export const inside = (when: string): string => when.charAt(0).toLowerCase() + when.slice(1);

/** "09:00" as people write it: "9:00 AM". */
function clock(at: string | undefined): string {
  const [h, m] = (at ?? "").split(":").map(Number);
  return h === undefined || m === undefined || Number.isNaN(h + m) ? at ?? "" : new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

/** "India Standard Time"; for a schedule that knows only how far it is from UTC, "UTC+5:30". */
function zoneWords(r: Runs): string {
  const zone = effectiveZone(r.schedule);
  try {
    const name = zone && new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longGeneric" }).formatToParts(0).find((p) => p.type === "timeZoneName")?.value;
    if (name) return /^GMT[+-]00:00$/.test(name) ? "UTC" : name;
  } catch { /* a runtime without these names */ }
  if (zone) return zone;
  const off = Math.abs(r.tzOffsetMinutes), min = off % 60;
  return off === 0 ? "UTC" : `UTC${r.tzOffsetMinutes < 0 ? "-" : "+"}${Math.floor(off / 60)}${min ? `:${String(min).padStart(2, "0")}` : ""}`;
}

/** When these routines run: "Every Monday at 9:00 AM (India Standard Time)". Empty when none of them runs by itself. */
export function whenOf(routines: readonly (Runs & Pick<Routine, "enabled">)[]): string {
  const rows = routines.filter((r) => r.enabled && (r.schedule.kind !== "event" || (r.triggerOnEvent && !r.after?.gone))).map((r) => ({
    // The recipe it runs after is the person's own, so its name stays out; and the words are read by others.
    words: startWords({ ...r, after: undefined, schedule: { ...r.schedule, at: clock(r.schedule.at), ...(r.schedule.kind === "cron" ? { cron: "" } : {}) } }).replace("On its own schedule", "On a custom schedule").replace("hands you something", "hands something over"),
    // Every 5 minutes is the same everywhere, and a custom schedule names no time.
    zone: ["minutes", "hours", "event", "cron"].includes(r.schedule.kind) ? "" : zoneWords(r),
  }));
  const zones = [...new Set(rows.flatMap((r) => r.zone || []))];
  const times = [...new Set(rows.map((r) => (r.zone && zones.length > 1 ? `${r.words} (${r.zone})` : r.words)))].sort();
  const said = times.slice(0, TIMES_MOST).map((t, i) => (i ? inside(t) : t));
  return cleanWhen(`${namesOf(times.length > TIMES_MOST ? [...said, "at other times"] : said)}${zones.length === 1 ? ` (${zones[0]})` : ""}`);
}

/** The person's own recipe behind a shared one, or the copies they added of it. */
export const recipesFor = (item: Pick<TeamRecipe, "key" | "mine">, recipes: readonly Recipe[], links: TeamLinks): ReadonlySet<string> =>
  new Set(recipes.filter((r) => !r.builtin && (links[r.id]?.key === item.key || (item.mine && item.key.startsWith(`${r.id}~`)))).map((r) => r.id));

/** When this person runs a shared recipe: the routines of their own recipe, or of the copies they added. What they run for somebody else is not theirs. */
export function myWhen(item: Pick<TeamRecipe, "key" | "mine">, recipes: readonly Recipe[], links: TeamLinks, routines: readonly Routine[]): string {
  const own = recipesFor(item, recipes, links);
  return whenOf(routines.filter((r) => own.has(r.recipeId) && !r.cover));
}

// ---------------------------------------------------------------- the entries

export interface RunsValue { v: 1; kind: "runs"; by: string; when: string }

export interface TeamRunner {
  /** The shared recipe's key. */
  item: string;
  person: string;
  by: string;
  when: string;
  mine: boolean;
  at: number;
  /** Not at the portal yet. */
  waiting?: true;
}

export const runsId = (item: string, person: string): string => `${RUNS}${item}~${person}`;

/** An entry checked and cleaned, or null for what is not one. */
export function readRuns(v: unknown): RunsValue | null {
  const when = isRecord(v) && v.v === 1 && v.kind === "runs" ? cleanWhen(v.when) : "";
  return when && isRecord(v) ? { v: 1, kind: "runs", by: personName(v.by) || "A teammate", when } : null;
}

/** Who says they run what, whoever said so last first. A line under someone else's name is not theirs, whoever wrote it. */
export function runnerList(entries: readonly CollabEntry<unknown>[], me: string, now = Date.now()): TeamRunner[] {
  return entries.flatMap((e): TeamRunner[] => {
    const item = e.id.slice(RUNS.length, -e.by.length - 1);
    const r = e.id === runsId(item, e.by) && /^[a-z0-9-]+~./.test(item) ? readRuns(e.value) : null;
    return r ? [{ item, person: e.by, by: r.by, when: r.when, mine: e.by === me, at: e.pending ? now : e.at, ...(e.pending ? { waiting: true as const } : {}) }] : [];
  }).sort((a, b) => b.at - a.at || a.person.localeCompare(b.person));
}
