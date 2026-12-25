// Rules for somebody who joins (docs/design/team-rules.md). The Portal says who is in a place, not since when, so each Mini that may change
// things there remembers who was in it when it last looked, where a rule waits for that. Whoever is new since then is seen to by the first
// Mini that notices, once for the whole team. Home's own news of who joined (firstDay.ts) is for people to act on, and goes on by itself.
import type { CollabScope, MiniEvent } from "@mini/types";
import { CORE_APP } from "@mini/types/coreRoom";
import { JOINED_DAYS, runId, runsOf } from "@mini/types/teamRules";
import { readCoreRoom } from "./coreRooms";
import { mayTake } from "./firstDay";
import { crewChanged, membersIn } from "./firstDayStore";
import { bareId, eventIn } from "./itemDiscussions";
import { placePath } from "./starters";
import { rulesFor, runRule } from "./teamRulesRun";
import { places } from "./teamRulesTime";

/** As for what is late: when a whole class joins at once, they are seen to over a few looks. */
const AT_ONCE = 10;
/** Whoever is added by mistake is taken out again within this, and one who is added to three projects is heard of three times. */
export const JOIN_SETTLE_MS = 20_000;
const SPREAD_MS = 10_000;
const KEY = "mini.rules.crew", PLACES = 40;

/** Who may change things in a place, when this device read that, and the rules that waited for somebody new then. */
interface Crew { at: number; ids: string[]; rules: string[] }
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((i): i is string => typeof i === "string") : []);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
function crews(): Record<string, Crew> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return Object.fromEntries(Object.entries(isObj(v) ? v : {}).flatMap(([k, c]) => (isObj(c) && typeof c.at === "number" ? [[k, { at: c.at, ids: texts(c.ids), rules: texts(c.rules) }]] : [])));
  } catch { return {}; }
}
function keep(place: string, crew: Crew): void {
  const { [place]: _old, ...rest } = crews();
  try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries([...Object.entries(rest), [place, crew] as const].slice(-PLACES)))); } catch { /* the next look only learns who is there */ }
}

const placeKey = (s: CollabScope): string => `${s.key} ${s.self?.id ?? ""}`;

/** One look at a time, so that a place is not looked at twice at once. */
let turn: Promise<void> = Promise.resolve();
/** See to who joined, in this place or in every one this person may change things in. */
export function lookForJoined(only?: CollabScope): Promise<void> {
  turn = turn.then(async () => {
    const more = { left: AT_ONCE };
    // A place that cannot be reached does not keep the others waiting.
    for (const s of only ? [only] : places()) if (more.left > 0) await inPlace(s, more).catch(() => undefined);
  });
  return turn;
}
const known = (r: { id: string; at: number }): string => `${r.id} ${r.at}`;
async function inPlace(scope: CollabScope, more: { left: number }): Promise<void> {
  const rules = (await rulesFor(scope)).filter((r) => r.when.on === "joined"), me = scope.self?.id;
  if (!rules.length || !me) return;
  // Those who were added to this very place: a project that is open to its workspace has the others too, and nobody added them here.
  // Whoever may only look can take no task: they are new here once they may change things.
  const now = Date.now(), here = (await membersIn(scope, placePath(scope))).filter((m) => mayTake(m) && m.name.trim()), place = placeKey(scope), was = crews()[place];
  // What was done about somebody is remembered for as long as a look may be ago: after that nobody could tell whether it was done.
  const fresh = was && now - was.at < JOINED_DAYS * 864e5 ? here.filter((m) => !was.ids.includes(m.userId)) : [];
  // A rule is for who comes after it was set, or switched on: so the last look has to have known it as it is now.
  const due = fresh.flatMap((m) => rules.flatMap((rule) => (was?.rules.includes(known(rule)) ? [{ rule, m, what: `joined\u0000${m.userId}` }] : [])));
  let all = true;
  if (due.length) {
    const seen = new Set(runsOf((await readCoreRoom(scope, "ruleruns"))?.entries ?? []).map((r) => r.id));
    for (const { rule, m, what } of due) {
      if (seen.has(runId(rule.id, what))) continue;
      const name = m.name.trim(), about = { item: { app: CORE_APP, key: `member:${m.userId}`, title: name }, words: name, tell: `${name} joined.`, holder: { id: m.userId, name }, now: null, day: "joined" as const };
      // Not done now: another Mini was quicker, or too much is going on. The next look tells which.
      if (more.left > 0 && (await runRule(scope, rule, what, about, true))) more.left--; else all = false;
    }
  }
  if (all) keep(place, { at: now, ids: here.map((m) => m.userId), rules: rules.map(known) });
  else if (more.left <= 0) lookAgain(scope, 60_000);
}

const waiting = new Map<string, ReturnType<typeof setTimeout>>();
function lookAgain(scope: CollabScope, ms: number): void {
  if (!waiting.has(scope.key)) waiting.set(scope.key, setTimeout(() => { waiting.delete(scope.key); void lookForJoined(scope); }, ms));
}
/** Who is in a place may have changed, or somebody set such a rule: then each Mini learns who is there now. */
export function joinHeard(ev: MiniEvent): void {
  // Every Mini of the team hears it: they look one after another, and only where a rule waits for somebody.
  const waits = crews(), about = [ev.workspaceIds, ev.projectIds].flatMap((v) => texts(v).map(bareId));
  const meant = (s: CollabScope): boolean => crewChanged(ev, s) && !!waits[placeKey(s)] && (!about.length || about.includes(bareId(s.workspaceId ?? "")) || about.includes(bareId(s.projectId ?? "")));
  for (const s of places()) if (eventIn(ev, s) || meant(s)) lookAgain(s, JOIN_SETTLE_MS + Math.random() * SPREAD_MS);
}
/** For tests: forget what is waited for. */
export function resetJoinedForTests(): void { for (const t of waiting.values()) clearTimeout(t); waiting.clear(); turn = Promise.resolve(); }
