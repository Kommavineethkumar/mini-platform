// The part of a team's rules every window has: the way in, and the ear for what this person does. What a rule says, reads and does
// is loaded when there is something to look at (teamRulesRun.ts, frame/RulesDialog.tsx).
import { effect, signal } from "@preact/signals";
import type { CollabScope, MiniEvent } from "@mini/types";
import * as MINI from "@mini/types/appIds";
import { parseCoreDoc } from "@mini/types/coreRoom";
import { RULES_LEAVE, RULE_VIA, type Moment } from "@mini/types/teamRules";
import { activeTeamScope } from "./itemDiscussions";
import { PREVIEW } from "./packPreview";
import { momentTaps, type DoneItem } from "./sharedItems";
import { contexts, eventTaps, isRuntimeWindow } from "./store";
import { OWED_KEY } from "./teamRulesOwed";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** Whose rules the dialog shows, and whether it opens at what they did; null when it is closed. */
export const rulesSheet = signal<{ scope: CollabScope; did?: boolean } | null>(null);
export function openRules(scope = activeTeamScope.peek(), did = false): void { if (scope?.self) rulesSheet.value = { scope, ...(did ? { did } : {}) }; }
/** An app asked for them, as the Board does: `settings {section: "team-rules", did?}`. An older shell opens Settings. False: there is no team in front. */
export function openRulesFor(params: unknown): boolean {
  if (!isObj(params) || params.section !== "team-rules" || !activeTeamScope.peek()?.self) return false;
  openRules(undefined, params.did === true);
  return true;
}
export const closeRules = (): void => { rulesSheet.value = null; };

const TASK = /^task\.(created|moved|updated|assigned|commented)$/;
/** This person did something to a task that a rule may start with. What a rule did never starts one. */
export const ruleMayStart = (ev: MiniEvent): boolean => {
  const e = ev as unknown as Record<string, unknown>;
  return ev.type === "portal.event" && e.mine === true && typeof e.action === "string" && TASK.test(e.action) && typeof e.targetId === "string" && !(isObj(e.detail) && e.detail.via === RULE_VIA);
};
/** The rules of a place were changed, or may have been while nobody listened. */
const rulesMayDiffer = (ev: MiniEvent): boolean => ev.type === "portal.resync" || ev.type === "events.lagged" || (ev.type === "portal.collab.ops" && isObj(ev.target) && /^core\/(rules|ruleruns)$/.test(String(ev.target.id)));

/** This person closed or asked a poll, said a goal is reached, or changed a rule: something may be over here now, or in a while, that a rule waits for. */
export function mayEnd(ev: MiniEvent): boolean {
  const room = ev.type === "portal.collab.ops" && isObj(ev.target) ? /^core\/(goals|asked|rules)$/.exec(String(ev.target.id))?.[1] : undefined;
  const me = room && contexts.peek()?.accounts.find((a) => a.id === ev.account)?.user.id;
  return !!me && parseCoreDoc(ev.data).entries.some((e) => e.by === me && (room === "goals" ? isObj(e.value) && !!e.value.reached : e.id.startsWith(room === "asked" ? "poll:" : "rule-")));
}

/** Who is in a place may have changed, or somebody set a rule for whoever joins. */
export const mayJoin = (ev: MiniEvent): boolean => (ev.type === "portal.invalidate" ? Array.isArray(ev.scopes) && ev.scopes.includes("members")
  : ev.type === "portal.collab.ops" && isObj(ev.target) && ev.target.id === "core/rules" && parseCoreDoc(ev.data).entries.some((e) => e.id.startsWith("rule-") && isObj(e.value) && isObj(e.value.when) && e.value.when.on === "joined"));

/** What this device has seen of the tables that rules wait for (teamRulesRows.ts), and the room that lists the tables of a place. */
export const ROWS_KEY = "mini.rules.rows", TABLE_ROOM = "tables";
/** Somebody wrote in a table that a rule waits for, or set a rule for rows; or may have while this Mini could not hear it, as after a computer slept. */
export function mayRow(ev: MiniEvent): boolean {
  if (ev.type === "portal.resync" || ev.type === "events.lagged") return !!localStorage.getItem(ROWS_KEY);
  if (ev.type !== "portal.collab.ops" || !isObj(ev.target)) return false;
  if (ev.target.id === "core/rules") return parseCoreDoc(ev.data).entries.some((e) => e.id.startsWith("rule-") && isObj(e.value) && isObj(e.value.when) && e.value.when.on === "row");
  const [app, room = ""] = String(ev.target.id).split("/"), table = app === MINI.tables ? /^table-([0-9a-z]{4,20})$/.exec(room)?.[1] : undefined;
  return !!table && !!localStorage.getItem(ROWS_KEY)?.includes(JSON.stringify(table));
}
/** A table of an app made in Builder was written in. What others wrote is news only where a rule waits for what comes next. */
export const mayBeRecord = (ev: MiniEvent): boolean => ev.type === "portal.collab.ops" && isObj(ev.target) && isObj(ev.scope) && ev.scope.kind === "workspace" && /^(?!core\/|dev\.mini\.)[^/]+\/[a-z0-9]{2,16}\.t-[a-z][a-z0-9_]*$/.test(String(ev.target.id));
/** Somebody set or switched a rule that starts with a record. */
const recordRuleSet = (ev: MiniEvent): boolean => ev.type === "portal.collab.ops" && isObj(ev.target) && ev.target.id === "core/rules" && parseCoreDoc(ev.data).entries.some((e) => isObj(e.value) && isObj(e.value.when) && e.value.when.on === "record");
/** On this device while a team of this person's has such a rule. */
export const RECORD_RULES_KEY = "mini.rules.records";

/** Goes up when the rules, or what they did, may be others than a list on show has. */
export const rulesHeard = signal(0);

const engine = () => import("./teamRulesRun"), store = () => import("./teamRulesStore");
let loaded: Awaited<ReturnType<typeof store>> | null = null, records = false;
/** What records said before is known from here on. `anew`: the feed was away. */
function readyForRecords(anew = false): void {
  if (contexts.peek()?.accounts.some((a) => a.orgs.length)) void Promise.all([import("./teamRulesRecords"), store()]).then(([m, s]) => { loaded = s; records = true; return m.readyForRecords(anew); }).catch(() => undefined);
}
function onEvent(ev: MiniEvent): void {
  if (rulesMayDiffer(ev)) { loaded?.rulesChanged(ev); rulesHeard.value++; }
  if (!isRuntimeWindow && mayEnd(ev)) void Promise.all([import("./teamRulesEnds"), store()]).then(([m, s]) => { loaded = s; m.endHeard(ev); }, () => undefined);
  if (!isRuntimeWindow && mayJoin(ev)) void Promise.all([import("./teamRulesJoined"), store()]).then(([m, s]) => { loaded = s; m.joinHeard(ev); }, () => undefined);
  if (!isRuntimeWindow && mayRow(ev)) void Promise.all([import("./teamRulesRows"), store()]).then(([m, s]) => { loaded = s; m.rowsHeard(ev); }, () => undefined);
  if (!isRuntimeWindow && mayBeRecord(ev) && (records || ev.mine === true)) void Promise.all([import("./teamRulesRecords"), store()]).then(([m, s]) => { loaded = s; records = true; return m.recordsWritten(ev); }, () => undefined);
  // A number in another app may have it in it (teamRulesAmounts.ts).
  if (!isRuntimeWindow && ev.mine === true && mayBeRecord(ev)) void Promise.all([import("./teamRulesAmounts"), store()]).then(([m, s]) => { loaded = s; return m.followHeard(ev); }).catch(() => undefined);
  if (!isRuntimeWindow && (recordRuleSet(ev) || (records && (ev.type === "portal.resync" || ev.type === "events.lagged")))) readyForRecords(ev.type !== "portal.collab.ops");
  // The Portal is back: what it did not answer about is looked at now.
  if (ev.type === "portal.resync" || (ev.type === "portal.feed" && (ev as { open?: unknown }).open === true)) resume();
  // A second window hears the same events: the main one sees to them.
  else if (!isRuntimeWindow && ruleMayStart(ev)) void Promise.all([engine(), store()]).then(([m, s]) => { loaded = s; m.heard(ev); }, () => undefined);
}
/** What this person did about an item in this window: it is told nowhere else, so this window sees to it. */
function onMoment(item: DoneItem, moment: Moment | null): void {
  if (item.scope.kind === "personal" || RULES_LEAVE.has(item.appId)) return;
  void Promise.all([engine(), store()]).then(([m, s]) => { loaded = s; m.happened(item, moment); }, () => undefined);
}
/** A task becomes late by itself, a day comes, and nobody takes a task, so the main window looks: soon after it opens, then each hour. */
const LATE_FIRST_MS = 20_000, LATE_EVERY_MS = 3600_000;
/** What waits for somebody waits for days, what is over, or written in a table, was mostly seen to by whoever did it, and all of them take a look at every place: once in so many looks. */
const FREE_EVERY = 4;
let looks = 0;
function lookAtDays(): void {
  if (contexts.peek()?.accounts.some((a) => a.orgs.length)) void Promise.all([import("./teamRulesLate"), import("./teamRulesTime"), import("./teamRulesEnds"), import("./teamRulesJoined"), import("./teamRulesRows"), store()]).then(async ([late, time, ends, joined, rows, s]) => { loaded = s; await late.lookForLate(); await time.lookForDays(); if (looks++ % FREE_EVERY === 0) { await joined.lookForJoined(); await rows.lookForRows(); await ends.lookForEnds(); await late.lookForFree(); } }).catch(() => undefined);
}
/** What was done just before Mini was closed, or while the Portal was away. Most often there is nothing, and nothing is loaded. */
function resume(): void {
  if (!isRuntimeWindow && localStorage.getItem(OWED_KEY)) void Promise.all([engine(), store()]).then(([m, s]) => { loaded = s; m.resumeRules(); }, () => undefined);
}
let wired = false;
/** Once in every window. */
export function wireRules(): void {
  if (wired || PREVIEW) return;
  wired = true;
  eventTaps.add(onEvent);
  momentTaps.add(onMoment);
  if (isRuntimeWindow) return;
  // Where a rule waits for what a record becomes, how it stands is read as soon as there is a team to ask.
  if (localStorage.getItem(RECORD_RULES_KEY)) { const stop = effect(() => { if (contexts.value?.accounts.some((a) => a.orgs.length)) queueMicrotask(() => { stop(); readyForRecords(); }); }); }
  setTimeout(() => { resume(); lookAtDays(); readyForRecords(); }, LATE_FIRST_MS); setInterval(() => { resume(); lookAtDays(); }, LATE_EVERY_MS);
}
