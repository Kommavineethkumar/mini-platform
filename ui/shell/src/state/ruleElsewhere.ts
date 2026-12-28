// Rules a team has in another workspace or project, to use here too (frame/RulesTake.tsx). They become this place's own: a change to one
// changes nothing in the other. A column is the one of the same name here, a person has to be here, and a rule that names what is not here
// says so and is not taken. Only places this person can open are looked in, by their own read of each.
import type { CollabScope } from "@mini/types";
import { RULES_MAX, cleanRule, ruleId, ruleValue, rulesOf, waitsFor, withPeople, whenMilestone, whenPerson, type Actor, type Column, type Milestone, type Rule, type Says, type RuleWords, type Step, type When } from "@mini/types/teamRules";
import { readCoreRoom, writeCoreRoom } from "./coreRooms";
import { NotKept, whyNotKept } from "./firstStepsStore";
import { teamOfRow } from "./itemDiscussions";
import { todayKey, type Place } from "./ruleDraft";
import { contexts, toast } from "./store";
import { forgetRules, freeId, rulesSession, sameRule } from "./teamRulesStore";

/** A rule as it would be here, or why it cannot be. */
export type Here = { words: RuleWords; why?: undefined } | { why: string; words?: undefined };
export function fitHere(r: RuleWords, here: Place, have: readonly RuleWords[], word: string): Here {
  let why = "";
  const no = (say: string) => { why ||= say; };
  const col = (c: Column, into: boolean): Column => {
    const it = here.columns.find((x) => x.name.toLowerCase() === c.name.toLowerCase()) ?? here.columns.find((x) => x.id === c.id);
    if (!it) no(`There is no column ${c.name} here.`);
    // Finishing a task is a person's to say, here as there.
    else if (into && it.id === here.done) no(`${it.name} is for finished tasks here, and only a person can finish one.`);
    return it ?? c;
  };
  const who = (a: Actor): Actor => { const it = here.people.find((p) => p.id === a.id); if (!it) no(`${a.name} is not in this ${word}.`); return it ?? a; };
  const mark = (m: Milestone): Milestone => { const it = here.milestones?.find((x) => x.id === m.id || x.name.toLowerCase() === m.name.toLowerCase()); if (!it) no(`There is no milestone ${m.name} here.`); return it ?? m; }, m = whenMilestone(r.when);
  // Its columns are others there and here, so the one of the same name counts.
  const inTable = (t: Column, where: Says | undefined) => {
    const it = here.tables?.find((x) => x.id === t.id) ?? here.tables?.find((x) => x.name.toLowerCase() === t.name.toLowerCase()), under = where && it?.columns.find((x) => x.name.toLowerCase() === where.name.toLowerCase());
    if (!it) no(`There is no table ${t.name} here.`); else if (where && !under) no(`There is no column ${where.name} in ${it.name} here.`);
    return { table: { id: (it ?? t).id, name: (it ?? t).name }, ...(where ? { where: { ...(under ?? where), is: where.is } } : {}) };
  };
  const to = whenPerson(r.when), when = (r.when.on === "row" ? { on: "row", ...inTable(r.when.table, r.when.where) } : m ? { on: "all", milestone: mark(m) } : r.when.on === "moved" || r.when.on === "still" || r.when.on === "free" ? { ...r.when, column: col(r.when.column, false) } : to ? { ...r.when, to: who(to) } : r.when) as When;
  const does = r.does.map((s): Step => (s.do === "move" ? { ...s, column: col(s.column, true) } : withPeople(s, who)));
  // Records are the whole workspace's: a project may not be everybody's, and its rules add nothing there.
  if (!here.whole && (when.on === "record" || does.some((s) => s.do === "record"))) no("It is about an app’s records, which the whole workspace has. A rule for those is the workspace’s.");
  const app = waitsFor(r, here.made);
  if (app) no(`${app} is not in your Mini, or does not share its records.`);
  const words = cleanRule({ when, does });
  if (words && have.some((x) => sameRule(x, words))) no("It is here already.");
  return why || !words ? { why: why || "It does not fit here." } : { words };
}

/** The other places of this team that this person can open: the workspace of a project first. */
export function placesNear(scope: CollabScope): CollabScope[] {
  const org = contexts.peek()?.accounts.find((a) => a.id === scope.account)?.orgs.find((o) => o.id === scope.orgId);
  if (!org || !scope.account) return [];
  const at = (workspaceId: string, projectId: string | null) => teamOfRow({ account: scope.account as string, org: org.id, note: { workspaceId, projectId } as never });
  const all = [...org.workspaces].sort((a, b) => Number(b.id === scope.workspaceId) - Number(a.id === scope.workspaceId)).flatMap((w) => [at(w.id, null), ...w.projects.map((p) => at(w.id, p.id))]);
  return all.filter((s): s is CollabScope => !!s && s.key !== scope.key && s.capabilities.canRead);
}

/** Many places are looked in a few at a time, and only so many. */
const LOOK_MAX = 40, LOOK_AT_ONCE = 6;
export interface Near { scope: CollabScope; rules: Rule[] }
export async function rulesNear(scope: CollabScope): Promise<Near[]> {
  const places = placesNear(scope).slice(0, LOOK_MAX), found: Near[] = [];
  let failed = 0;
  for (let i = 0; i < places.length; i += LOOK_AT_ONCE) {
    const some = await Promise.all(places.slice(i, i + LOOK_AT_ONCE).map((s) => readCoreRoom(s, "rules").then((r) => ({ scope: s, rules: rulesOf(r?.entries ?? []).filter((x) => !x.newer) }), () => { failed++; return null; })));
    found.push(...some.filter((n): n is Near => !!n && n.rules.length > 0));
  }
  if (places.length && failed === places.length) throw new NotKept("Mini could not reach your team.");
  return found;
}

const HAVE_THESE = "Your team has these rules already.";
/** Add several at once, switched on. Gives back what takes them out again. */
export async function takeRules(scope: CollabScope, all: readonly RuleWords[]): Promise<{ n: number; undo: () => Promise<void> }> {
  try {
    // Teammates may have added some since this was opened.
    const entries = (await readCoreRoom(scope, "rules"))?.entries ?? [], rules = rulesOf(entries), add = all.filter((w) => !rules.some((r) => sameRule(r, w)));
    if (!add.length) throw new NotKept(HAVE_THESE);
    if (rules.length + add.length > RULES_MAX) throw new NotKept(`${RULES_MAX} rules are the most in one place, and there are ${rules.length} here. Choose fewer.`);
    const by = { id: scope.self?.id ?? "", name: scope.self?.name || "A teammate" }, pos = Math.max(0, ...rules.map((r) => r.pos)), ids = add.map((w) => ruleId(freeId(entries, w)));
    const r = await writeCoreRoom(scope, "rules", rulesSession, add.map((w, i) => ({ op: "set" as const, id: ids[i] ?? "", value: ruleValue({ ...w, on: true, by, pos: pos + i + 1 }, todayKey()), ifSeq: 0 })));
    const made = (r?.applied ?? []).flatMap((a) => { const id = ids[a.i]; return id ? [{ id, seq: a.seq }] : []; });
    if (!made.length) throw new NotKept(r ? HAVE_THESE : "That was not kept. Try again.");
    return { n: made.length, undo: () => putOut(scope, made) };
  } catch (e) { throw whyNotKept(e, scope); } finally { forgetRules(scope.key); }
}
async function putOut(scope: CollabScope, made: readonly { id: string; seq: number }[]): Promise<void> {
  try {
    const r = await writeCoreRoom(scope, "rules", rulesSession, made.map((m) => ({ op: "del" as const, id: m.id, ifSeq: m.seq }))), left = made.length - (r?.applied.length ?? 0);
    toast(left ? "Taken out, except what somebody has changed since" : "The rules are as they were");
  } catch (e) { toast(whyNotKept(e, scope).message, { icon: "warn" }); } finally { forgetRules(scope.key); }
}
