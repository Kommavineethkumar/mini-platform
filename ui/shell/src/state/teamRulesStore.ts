// The rules of a workspace or project (sdk/types/teamRules.ts has what they may say): reading them with the board's columns and people,
// keeping one, switching one off, and what they did. Every change can be taken back from its notice, and one a teammate has changed
// since is left as it is, and said. Loaded with the dialog or the first rule that may run.
import type { CollabScope, MiniEvent } from "@mini/types";
import * as MINI from "@mini/types/appIds";
import type { CoreEntry, CoreOp } from "@mini/types/coreRoom";
import { RULES_MAX, RUNS_MAX, cleanRule, firstFrom, offFor, offId, ruleId, ruleValue, rulesOf, runsOf, sameId, type Rule, type RuleWords, type Run } from "@mini/types/teamRules";
import { api } from "../api/client";
import { readCoreRoom, readTeamRoom, writeCoreRoom } from "./coreRooms";
import { NotKept, whyNotKept } from "./firstStepsStore";
import { appsOf, milestonesOf, placeOf, tablesOf, todayKey, type Place } from "./ruleDraft";
import { sharedTables } from "./madeRecords";
import { eventIn } from "./itemDiscussions";
import { randomWord } from "./starterValues";
import { renamed } from "@mini/types/ruleRenamed";
import { placePath } from "./starters";
import { apps, toast } from "./store";
import { TABLE_ROOM } from "./teamRulesOpen";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object";
export const rulesSession = `rules-${randomWord(12)}`;

// Its answer has the columns and people beside its tasks: asked with a filter, it brings only a few of those.
export async function readPlace(scope: CollabScope): Promise<Place> {
  const get = (what: string) => api.portal<unknown>(scope.account ?? "", "GET", `${placePath(scope)}/${what}`);
  // Without its milestones or its tables the rest still works.
  const [board, milestones, tables, made] = await Promise.all([get("board?assignee=me"), get("milestones").then(milestonesOf, () => undefined), readTeamRoom(scope, MINI.tables, TABLE_ROOM).then(tablesOf, () => undefined), sharedTables().catch(() => undefined)]);
  return { ...placeOf(board), apps: appsOf(apps.peek().filter((a) => a.enabled).map((a) => ({ id: a.id, name: a.manifest.name }))), ...(milestones ? { milestones } : {}), ...(tables ? { tables } : {}), ...(made ? { made } : {}), whole: scope.kind === "workspace" };
}
/** The board with its tasks: only the form asks for them, for their labels and for what a rule would find there. */
export const readBoard = (scope: CollabScope): Promise<unknown> => api.portal<unknown>(scope.account ?? "", "GET", `${placePath(scope)}/board`);

export interface Rules { rules: Rule[]; runs: Run[]; /** This person has rules off for what they do. */ off: boolean; place: Place }
export async function readRules(scope: CollabScope): Promise<Rules> {
  const [rules, runs, place] = await Promise.all([readCoreRoom(scope, "rules"), readCoreRoom(scope, "ruleruns"), readPlace(scope)]);
  const entries = rules?.entries ?? [];
  return { rules: rulesOf(entries).map((r) => renamed(r, place.made ?? [])), runs: runsOf(runs?.entries ?? []).slice(0, RUNS_MAX), off: offHere(scope) || !!offFor(entries, scope.self?.id ?? ""), place };
}

const HAVE = "Your team has this rule already.";
const CHANGED = "A teammate changed this rule while you had it open. Save again to put yours in its place, or go back to leave theirs.";
export interface Kept { id: string; seq: number; was: unknown }
async function write(scope: CollabScope, id: string, op: CoreOp, was: unknown, crossed = CHANGED): Promise<Kept> {
  try {
    forgetRules(scope.key);
    const mine = (await writeCoreRoom(scope, "rules", rulesSession, [op]))?.applied.find((a) => a.i === 0);
    if (!mine) throw new NotKept(crossed);
    // Taken out, it counts as not there: the Portal puts a rule back over 0.
    return { id, seq: op.op === "set" ? mine.seq : 0, was };
  } catch (e) { throw whyNotKept(e, scope); }
}
/** They do the same, whoever added them. */
export const sameRule = (a: RuleWords, b: RuleWords): boolean => JSON.stringify([a.when, a.does]) === JSON.stringify([b.when, b.does]);
/** The id for a new rule: the one its words give, or any when a rule that has been changed since has that. */
export const freeId = (entries: readonly CoreEntry[], r: RuleWords): string => { const id = sameId(r); return entries.some((e) => e.id === ruleId(id)) ? randomWord(12) : id; };
/** Keep a rule, switched on: a new one, or `was` with other words. Throws `NotKept` with the reason. */
export async function keepRule(scope: CollabScope, words: RuleWords, was: Rule | null): Promise<Kept> {
  const clean = cleanRule(words);
  if (!clean) throw new NotKept("Say what starts the rule and what it does.");
  if (was) return write(scope, was.id, { op: "set", id: ruleId(was.id), value: ruleValue({ ...clean, on: was.on, by: was.by, pos: was.pos }, todayKey()), ifSeq: was.seq }, was.value);
  try {
    // Teammates may have added some since this was opened.
    const entries = (await readCoreRoom(scope, "rules"))?.entries ?? [], rules = rulesOf(entries);
    if (rules.some((r) => sameRule(r, clean))) throw new NotKept(HAVE);
    if (rules.length >= RULES_MAX) throw new NotKept(`${RULES_MAX} rules are the most in one place. Take one out first.`);
    const id = freeId(entries, clean), by = { id: scope.self?.id ?? "", name: scope.self?.name || "A teammate" };
    return await write(scope, id, { op: "set", id: ruleId(id), value: ruleValue({ ...clean, on: true, by, pos: Math.max(0, ...rules.map((r) => r.pos)) + 1 }, todayKey()), ifSeq: 0 }, null, HAVE);
  } catch (e) { throw whyNotKept(e, scope); }
}
/** Switch a rule on or off for everybody. What it says stays as it was kept, a part this Mini does not know too. */
export const turnRule = (scope: CollabScope, r: Rule, on: boolean): Promise<Kept> => write(scope, r.id, { op: "set", id: ruleId(r.id), value: { ...(r.value as object), on, ...(on ? firstFrom(r.when, todayKey()) : {}) }, ifSeq: r.seq }, r.value);
export const dropRule = (scope: CollabScope, r: Rule): Promise<Kept> => write(scope, r.id, { op: "del", id: ruleId(r.id), ifSeq: r.seq }, r.value);
/** Put a rule back as it was, unless somebody has changed it since. */
export async function undoRule(scope: CollabScope, kept: Kept): Promise<void> {
  forgetRules(scope.key);
  try {
    const id = ruleId(kept.id), r = await writeCoreRoom(scope, "rules", rulesSession, [kept.was ? { op: "set", id, value: kept.was, ifSeq: kept.seq } : { op: "del", id, ifSeq: kept.seq }]);
    toast(r?.applied.length ? "The rules are as they were" : "Somebody has changed this rule since, so it stays as it is");
  } catch (e) { toast(whyNotKept(e, scope).message, { icon: "warn" }); }
}
/** Their "not for what I do" is kept on this device as well as in the room, and either is enough: what a person does not want run stays that way
 *  until they say so here. */
const offKey = (scope: CollabScope): string => `mini.rules.off.${scope.key}.${scope.self?.id ?? ""}`;
export const offHere = (scope: CollabScope): boolean => { try { return localStorage.getItem(offKey(scope)) === "1"; } catch { return false; } };
/** Rules for what this person does, on or off. Only their own word counts, and only for them. */
export async function rulesForMe(scope: CollabScope, on: boolean): Promise<void> {
  const id = offId(scope.self?.id ?? "");
  forgetRules(scope.key);
  try {
    if (!(await writeCoreRoom(scope, "rules", rulesSession, [on ? { op: "del", id } : { op: "set", id, value: { v: 1, off: true } }]))) throw new NotKept("That was not kept. Try again.");
    try { if (on) localStorage.removeItem(offKey(scope)); else localStorage.setItem(offKey(scope), "1"); } catch { /* private mode: the room has it */ }
    void import("./teamRulesRows").then((m) => m.rowsAnew(scope), () => undefined);
  } catch (e) { throw whyNotKept(e, scope); }
}

// ---------------------------------------------------------------- for the rules that run

/** Read again after this long even when nothing was heard of a change. */
const FRESH_MS = 10 * 60_000;
const known = new Map<string, { scope: CollabScope; at: number; entries: Promise<CoreEntry[]> }>();
/** The entries of the rules' room, as last read. */
export function rulesIn(scope: CollabScope): Promise<CoreEntry[]> {
  const have = known.get(scope.key);
  if (have && Date.now() - have.at < FRESH_MS) return have.entries;
  const entries = readCoreRoom(scope, "rules").then((r) => r?.entries ?? []), now = { scope, at: Date.now(), entries };
  known.set(scope.key, now);
  entries.catch(() => { if (known.get(scope.key) === now) known.delete(scope.key); });
  return entries;
}
export function forgetRules(key?: string): void { if (key) known.delete(key); else known.clear(); }
/** Somebody changed the rules of a place, or may have. */
export function rulesChanged(ev: MiniEvent): void {
  for (const [key, k] of known) if (ev.type === "events.lagged" || (ev.type === "portal.resync" ? !ev.account || ev.account === k.scope.account : isObj(ev.target) && ev.target.id === "core/rules" && eventIn(ev, k.scope))) known.delete(key);
}
