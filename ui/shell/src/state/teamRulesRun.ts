// What a team's rules do (docs/design/team-rules.md). A rule runs in the Mini of the person who did what starts it, a few seconds after,
// as them and with their rights, and only in the workspace or project they did it in. So it cannot reach what they could not, and
// everything it does can be seen in the list of what rules did, with who set it off.
//
// Once for each thing done: whoever writes the run's entry first goes on (`ifSeq: 0`), so a person with Mini open on two computers has
// it done once. What a rule writes says "via Team rule", and nothing that says so starts a rule: there is no chain and no circle.
//
// A task starts one by the Portal's events (`heard`), and so does a record of an app made in Builder (teamRulesRecords.ts). Anything else, a note put on the shelf or a page that looks good to somebody, by
// what this window saw them do (`happened`). A day that passes is nobody's doing: teamRulesLate.ts.
import type { CollabScope, MiniEvent } from "@mini/types";
import { TEAMBOARD_APP, bare } from "./inboxLogic";
import { RULE_VIA, fits, whenLabel, whenMilestone, wholeSet, hasLabel, fitsMoment, LEFT_MS, leftHalf, madeTitle, needless, offFor, oldRuns, recordParts, ruleLine, rulesOf, ruleWords, saidBody, runId, runValue, runsOf, undoable, type Actor, type Back, type Moment, type Rule, type Run, type RunItem, type Step, type StepDone, type TaskDid, type When } from "@mini/types/teamRules";
import { lookedOver, looksGoodNote } from "@mini/briefs/handover";
import { HostError, api, explain } from "../api/client";
import { readCoreRoom, writeCoreRoom } from "./coreRooms";
import { teamOfRow } from "./itemDiscussions";
import { unnoteMade } from "./pollsStore";
import { TASK_TITLE_MAX } from "./itemTask";
import { answerThread, handQuietly, newClientId } from "./itemThread";
import { sharedRef, type DoneItem } from "./sharedItems";
import { dayKey } from "./starterSets";
import { itemLink } from "@mini/types/itemLink";
import { membersIn } from "./firstDayStore";
import { mayTake } from "./firstDay";
import { placeOf } from "./ruleDraft";
import { placePath } from "./starters";
import { contexts, toast } from "./store";
import { openRules } from "./teamRulesOpen";
import { askEverybody, dropAsked, dropLookBack, dropMade, startEvent, startLookBack, startNote } from "./teamRulesMake";
import { forgetRules, offHere, rulesIn, rulesSession } from "./teamRulesStore";
import { owe, owedNow, owes, paid, type Owed } from "./teamRulesOwed";
import { addFor, recordFor, setOn, undoRecord } from "./teamRulesRecordSteps";
import { fieldWords } from "@mini/types/ruleRecords";
import { namesRecords, renamed } from "@mini/types/ruleRenamed";
import { upper } from "@mini/sdk/madeRecords";
import { type MadeWork, recordScope, recordsOfTask, sayOnRecord, sharedTables } from "./madeRecords";
// These two use what is here in turn: only once something is seen to, never while they load.
import { type Moved, lookFollow, otherOn, undoCount } from "./teamRulesAmounts";
import { cameToLine, lookRecord } from "./teamRulesRecords";
import { recordOfKey } from "@mini/types/recordLinks";
import { dropQuietly, keepQuietly, loadShelf, keptEntry } from "./teamShelf";

/** A task is often moved twice in a row: the rules look once it has come to rest. */
export const SETTLE_MS = 2500;
export const SETTLE_MAX_MS = 12_000;
/** What was done while Mini was away from the Portal is still seen to for this long. */
const LATE_MS = 24 * 3600_000;
/** The Portal did not answer: look again after these, and after that when the Portal is back or Mini opens (teamRulesOwed.ts). */
const AGAIN_MS = [5000, 20_000, 60_000, 300_000];
/** The same rule does the same thing to the same task no sooner than this, when it goes back and forth. */
const APART_MS = 10 * 60_000;
/** A person who moves a whole board does not want a hundred things done by themselves. */
const PER_MINUTE = 20;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

// ---------------------------------------------------------------- what this person did

/** The Portal's events about one task, until it has come to rest. */
interface Doing { account: string; org: string; workspace: string; project: string; task: string; added?: Seen; moved?: Seen; given?: Seen; /** Written on, with the names of the comments. */ said?: Seen; since: number; timer?: ReturnType<typeof setTimeout> }
/** `to`: the column it was moved to by its name, or whom it was given to. */
interface Seen { seq: number; ts: number; to?: string }
const doing = new Map<string, Doing>();
/** Whom a rule in this window has just given a task to: a Portal from before 25 December does not say that a rule did it. */
const gave = new Map<string, { to: string; at: number }>();

/** Something this person did to a task. */
export function heard(ev: MiniEvent): void {
  const e = ev as unknown as Record<string, unknown>, d = isObj(e.detail) ? e.detail : {}, ts = num(e.ts);
  const at: Seen = { seq: num(e.seq), ts }, account = str(e.account), task = str(e.targetId), workspace = str(e.workspaceId);
  if (!account || !task || !workspace || !ts || Date.now() - ts > LATE_MS) return;
  const key = JSON.stringify([account, task]), it = doing.get(key) ?? { account, org: str(e.orgId), workspace, project: str(e.projectId), task, since: Date.now() };
  if (e.action === "task.created") { it.added = at; if (d.assignee) it.given = { ...at, to: str(d.assignee) }; }
  if (e.action === "task.assigned") { const g = gave.get(key); if (!g || g.to !== d.assignee || Date.now() - g.at > 60_000) it.given = { ...at, to: str(d.assignee) }; }
  // Moved within its column, it only has another place in the order.
  if ((e.action === "task.moved" || (e.action === "task.updated" && Array.isArray(d.fields) && d.fields.includes("column"))) && d.from !== d.to) it.moved = { ...at, to: str(d.to) };
  if (e.action === "task.commented" && !d.from && str(d.commentId)) it.said = { ...at, to: [...(it.said?.to?.split(" ") ?? []).slice(-9), str(d.commentId)].join(" ") };
  if (!it.added && !it.moved && !it.given && !it.said) return;
  clearTimeout(it.timer);
  it.timer = setTimeout(() => { doing.delete(key); void see({ id: `task ${key}`, at: it.since, task: it }); }, Math.max(0, Math.min(SETTLE_MS, it.since + SETTLE_MAX_MS - Date.now())));
  doing.set(key, it);
  const { timer: _, ...kept } = it;
  owe({ id: `task ${key}`, at: it.since, task: kept });
}
const cause = (w: When, it: Doing): Seen | undefined => (w.on === "added" ? it.added : w.on === "given" ? it.given : w.on === "done" || w.on === "all" || w.on === "moved" ? it.moved : w.on === "good" || w.on === "changes" ? it.said : undefined);
/** What this person said of the task's look, on the board or in the inbox, by the last of these comments that says so. */
function saidOfIt(comments: readonly Record<string, unknown>[], it: Doing): Moment | null {
  const mine = (it.said?.to ?? "").split(" "), said = comments.filter((c) => mine.includes(str(c.id))).sort((a, b) => num(b.createdAt) - num(a.createdAt));
  for (const c of said) {
    const note = { id: str(c.id), author: { id: "", name: "" }, body: str(c.body), createdAt: 0 };
    if (looksGoodNote(note) !== undefined) return { m: "good" };
    if (lookedOver(note)?.word === "missing") return { m: "changes" };
  }
  return null;
}

const labelsOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((l): l is string => typeof l === "string" && !!l) : []);
interface TaskNow { id: string; title: string; column: string; columnName: string; assignee: string | null; bot: string | null; words: string | null; updatedAt: number; createdAt: number; comments: number; done: boolean; projectId: string; labels: string[]; milestone: string | null; due: string | null; made: boolean; /** When somebody last wrote on it, and no rule; 0 when nobody did. */ said: number; written: Record<string, unknown>[] }
export async function readTask(account: string, id: string): Promise<TaskNow | null> {
  const r = await api.portal<unknown>(account, "GET", `tasks/${encodeURIComponent(id)}`), t = isObj(r) && isObj(r.task) ? r.task : null, standing = isObj(r) && isObj(r.standing) ? r.standing : {};
  if (!t || !str(t.id) || !str(t.title)) return null;
  const written = isObj(r) && Array.isArray(r.comments) ? r.comments.filter(isObj) : [];
  const who = str(t.assignee);
  return { id: str(t.id), title: str(t.title), column: str(t.column), columnName: str(standing.columnName), assignee: who.startsWith("user:") ? who.slice(5) : null, bot: who.startsWith("bot:") ? who : null, words: who ? null : str(t.assigneeLabel) || null, updatedAt: num(t.updatedAt), createdAt: num(t.createdAt), comments: num(t.commentCount), done: standing.done === true, projectId: str(t.projectId), labels: labelsOf(t.labels), milestone: str(t.milestoneId) || null, due: str(t.due) || null, made: t.via === RULE_VIA, said: Math.max(0, ...written.map((c) => (c.via === RULE_VIA ? 0 : num(c.createdAt)))), written };
}

/** The rules of a place that are on, when this person may act there and has not switched them off for themselves. */
export async function rulesFor(scope: CollabScope | null | undefined): Promise<Rule[]> {
  if (!scope?.self || !scope.capabilities.canWrite) return [];
  const entries = await rulesIn(scope);
  const rules = offHere(scope) || offFor(entries, scope.self.id) ? [] : rulesOf(entries).filter((r) => r.on && !r.newer);
  if (!rules.some(namesRecords)) return rules;
  // A made app may have given its fields other names since.
  const made = await sharedTables().catch(() => []);
  return rules.map((r) => renamed(r, made));
}
/** What a rule acts on: the item, what its new tasks are named after, and how the task is now when it is one. */
interface About { item: RunItem; /** The item itself, or the line that was decided about it. */ words: string; now: TaskDid["now"] | null; /** All tasks of a set are finished. */ set?: true; /** It has no discussion, so nothing can be written on it. */ mute?: true; /** It is late, due soon or standing still, or a day came: nobody did anything. */ day?: Run["day"]; since?: number; /** Whoever saved the rule had it do this for what was there already, */ asked?: true; /** and this person has it. */ holder?: Actor; /** What a look back is about, when that is not the item. */ span?: string; /** When it comes round again: a question asked now is over by then. */ again?: number; /** Where it came from, for what is made of it. */ tell?: string; /** The records its task was made from. */ records?: readonly MadeWork[]; /** The record that started it, as it was then. */ from?: Readonly<Record<string, unknown>>; /** Told of a task that was added. */ made?: (task: { id: string; title: string }) => Promise<unknown> }
/** Do what one rule says, if nobody has yet, and say whether it was done now. `what` names what started it, the same in each Mini that hears of it. */
export async function runRule(scope: CollabScope, rule: Rule, what: string, about: About, again = false): Promise<boolean> {
  const { now, item } = about;
  // A task that was made from no record of that app has none to change, so there is nothing to do and nothing to tell.
  if (item.app === TEAMBOARD_APP && rule.does.some((s) => s.do === "set")) about = { ...about, records: await recordsOfTask(scope, item.key) };
  const steps = [...rule.does.entries()].filter(([, s]) => !needless(s, now) && (s.do !== "set" || recordFor(s, item, about.records) !== null));
  const begun = steps.length ? await once(scope, rule, what, about, again) : null;
  if (!begun) return false;
  // Another Mini is at it, or was a moment ago. A look that comes round finds out later; what this person did stays written down until it is known.
  if (begun === "busy") { if (again) return false; throw new Error("A rule is being seen to"); }
  let { run } = begun;
  const moved: Moved[] = [];
  const done: StepDone[] = [...run.steps], from = run.next ?? 0, todo = steps.filter(([i]) => i >= from);
  for (const [n, [i, s]] of todo.entries()) {
    // Mini may have been closed right after the task was added, and before that was written down.
    const r = (begun.since && i === from && s.do === "task" && (await wasAdded(scope, s, about, begun.since))) || (s.do === "other" ? await other(scope, s, rule, about, moved) : await step(scope, s, about, `${run.id.replace("run-", "")}${i}`));
    if (now && r.ok && (s.do === "give" || s.do === "hand")) { now.assignee = s.to.id; now.bot = now.words = null; }
    if (now && r.ok && s.do === "move") { now.column = s.column.id; now.done = false; }
    done.push(r);
    if (n < todo.length - 1) run = await settle(scope, { ...run, steps: [...done], next: i + 1 });
  }
  tell(scope, await settle(scope, { ...run, steps: done, state: "done" }));
  await reached(scope, moved);
  return true;
}
/** A step in another made app. What it moved is looked at once the run is written down. */
async function other(scope: CollabScope, s: Extract<Step, { do: "other" }>, rule: Rule, { item, from, holder }: About, moved: Moved[]): Promise<StepDone> {
  try {
    const { moved: m, ...r } = await otherOn(scope, s, rule, { app: item.app, key: item.key }, from ?? {}, holder ?? scope.self ?? NOBODY);
    if (m) moved.push(...m);
    return r;
  } catch (e) { return { ok: false, words: `${upper(fieldWords(s.words))} in ${s.app.name} was not changed yet: ${why(e)}` }; }
}
/** A rule's own change starts no rule, but for one: a number it brought to its line. Such a rule changes no other app's records, so it ends there. */
async function reached(scope: CollabScope, moved: readonly Moved[]): Promise<void> {
  if (moved.length) await cameToLine(scope, moved).catch(() => undefined);
}
/** Something more that a rule did about an item, long after its run: a number followed a correction. */
export async function tellMore(scope: CollabScope, rule: Rule, what: string, item: RunItem, { moved, ...step }: StepDone & { moved?: readonly Moved[] }): Promise<void> {
  const me = scope.self;
  if (!me) return;
  const run: Run = { id: runId(rule.id, what), seq: 0, rule: rule.id, words: ruleWords(rule), item, steps: [step], state: "done", who: { id: me.id, name: me.name || "A teammate" }, at: Date.now() };
  tell(scope, await settle(scope, run));
  await reached(scope, moved ?? []);
}

/** Do each of these, also when one of them could not be begun: then the Portal did not answer, and it is thrown at the end, to look again. */
export async function eachRule<R>(rules: readonly R[], run: (r: R) => Promise<unknown>): Promise<void> {
  let not: unknown;
  for (const r of rules) try { await run(r); } catch (e) { not ??= e; }
  if (not !== undefined) throw not;
}
async function look(it: Omit<Doing, "timer">): Promise<void> {
  const scope = teamOfRow({ account: it.account, org: it.org, note: { workspaceId: it.workspace, projectId: it.project || null } as never });
  // A rule is for what is done after it was set, or switched on.
  const may = (await rulesFor(scope)).filter((r) => { const c = cause(r.when, it); return c && r.at <= c.ts; });
  if (!scope || !may.length) return;
  const task = await readTask(it.account, it.task);
  if (!task) return;
  // A task that is put back after it was deleted is made anew on the Portal, and is not new to anybody.
  const added = !!it.added && Math.abs(it.added.ts - task.createdAt) < 60_000;
  // Somebody else moved it or gave it on since: that was theirs, and their Mini sees to it.
  const moved = !!it.moved && (!it.moved.to || !task.columnName || it.moved.to === task.columnName), given = !!it.given && (!it.given.to || it.given.to === `user:${task.assignee}`);
  const word = it.said && may.some((r) => r.when.on === "good" || r.when.on === "changes") ? saidOfIt(task.written, it) : null;
  const did: TaskDid = { added, moved, given, now: task }, item: RunItem = { app: TEAMBOARD_APP, key: task.id, title: task.title };
  const about: About = { item, words: item.title, now: { ...did.now } };
  let board: unknown;
  await eachRule(may.filter((r) => fits(r.when, did) || (word && fitsMoment(r.when, word, TEAMBOARD_APP))), async (rule) => {
    const c = cause(rule.when, it);
    if (rule.when.on === "all") {
      if (!board) board = await api.portal<unknown>(it.account, "GET", `${placePath(scope)}/board`);
      const set = wholeSet(rule.when, board);
      // The same tasks are finished once, also when two people finish the last two in one moment, or one is opened and finished again.
      if (set) await runRule(scope, rule, `all\u0000${set.join(" ")}`, { set: true, item, words: whenLabel(rule.when) ?? whenMilestone(rule.when)?.name ?? item.title, now: null });
      return;
    }
    if (c) await runRule(scope, rule, `${it.org}\u0000${c.seq}\u0000${c.ts}`, about);
  });
}

/** What was done about an item, until it has come to rest: an answer is often changed a second later, and a thing put on the shelf taken off. */
const soonAbout = new Map<string, ReturnType<typeof setTimeout>>();
/** Something this person did about an item in this window. Null: what they said of its look is taken back. */
export function happened(item: DoneItem, moment: Moment | null): void {
  const ref = sharedRef(item.scope.key, item.appId, item.key), kind = !moment || moment.m === "good" || moment.m === "changes" ? "look" : moment.m, key = `${kind} ${ref}`, at = Date.now();
  clearTimeout(soonAbout.get(key));
  soonAbout.delete(key);
  paid(key);
  if (!moment) return;
  const { scope, appId, title, discussion } = item, owed: Owed = { id: key, at, item: { account: scope.account ?? "", org: scope.orgId ?? "", workspace: bare(scope.workspaceId ?? ""), project: bare(scope.projectId ?? ""), app: appId, key: item.key, title, moment, ...(discussion === false ? { mute: true as const } : {}) } };
  owe(owed);
  soonAbout.set(key, setTimeout(() => { soonAbout.delete(key); void see(owed); }, SETTLE_MS));
}
async function lookAbout(it: NonNullable<Owed["item"]>, at: number): Promise<void> {
  const { moment } = it, scope = teamOfRow({ account: it.account, org: it.org, note: { workspaceId: it.workspace, projectId: it.project || null } as never });
  const may = (await rulesFor(scope)).filter((r) => fitsMoment(r.when, moment, it.app) && r.at <= at);
  if (!scope || !may.length) return;
  if (moment.m === "kept") { await loadShelf(scope); if (!keptEntry({ scope, appId: it.app, key: it.key })) return; }
  const task = it.app === TEAMBOARD_APP ? await readTask(scope.account ?? "", it.key) : null;
  const item: RunItem = { app: it.app, key: it.key, title: it.title };
  const about: About = { item, words: (moment.m === "decided" && ruleLine(moment.text, TASK_TITLE_MAX)) || it.title, now: task && { ...task, made: false }, ...(it.mute ? { mute: true as const } : {}) };
  // Two things decided about one item are two things to see to, however close together.
  await eachRule(may, (rule) => runRule(scope, rule, `${moment.m}\u0000${scope.key}\u0000${it.app}\u0000${it.key}\u0000${at}`, about, moment.m === "decided"));
}

/** The Portal said no, and will say it again. Anything else is a Portal that did not answer. */
const refusal = (e: unknown): boolean => e instanceof HostError && e.code !== "upstream_error" && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429;
const seeing = new Set<string>();
let turn = 0;
/** Look at something this person did, now and again until the Portal answers. Until then it stays written down here. */
export async function see(it: Owed): Promise<void> {
  const mine = turn, key = `${it.id} ${it.at}`;
  if (seeing.has(key)) return;
  seeing.add(key);
  try {
    for (const wait of [...AGAIN_MS, 0]) {
      try { if (it.task) await look(it.task); else if (it.item) await lookAbout(it.item, it.at); else if (it.record) await lookRecord(it.record); else if (it.follow) await lookFollow(it.follow, it.at); paid(it.id, it.at); return; }
      catch (e) { if (refusal(e)) { paid(it.id, it.at); return; } }
      if (!wait) return;
      await new Promise((ok) => setTimeout(ok, wait));
      if (mine !== turn || !owes(it)) return;
    }
  } finally { seeing.delete(key); }
}
/** See to what is still written down: Mini was closed right after it was done, or the Portal did not answer. */
export function resumeRules(): void {
  if (!contexts.peek()) return;
  const now = Date.now();
  for (const it of owedNow(now - LATE_MS)) if (now - it.at > SETTLE_MAX_MS) void see(it);
}

// ---------------------------------------------------------------- once, and written down

let lately: number[] = [], warned = 0;
/** Begin a run, if nobody has, or go on with one that was left half done (`since`: when it was begun). "busy" while somebody is at it. Null when it was seen to, was done a moment ago (unless it may run `again`), or too much is going on. */
async function once(scope: CollabScope, rule: Rule, what: string, { item, day, since, asked, set }: About, again: boolean): Promise<{ run: Run; since?: number } | "busy" | null> {
  const now = Date.now(), me = scope.self;
  lately = lately.filter((t) => now - t < 60_000);
  if (!me) return null;
  if (lately.length >= PER_MINUTE) {
    if (now - warned > 60_000) { warned = now; toast("That is a lot at once, so your team’s rules are resting for a minute. What you do now, they leave alone", { icon: "info" }); }
    return null;
  }
  // Its place is taken before anything is waited for: a whole board that is moved comes here all at once.
  lately.push(now);
  let begun = false;
  try {
    const entries = (await readCoreRoom(scope, "ruleruns"))?.entries ?? [];
    const id = runId(rule.id, what), runs = runsOf(entries), there = runs.find((r) => r.id === id);
    if (there && (there.state !== "doing" || (leftHalf(there, now) && there.words !== ruleWords(rule)))) return null;
    if (there && !leftHalf(there, now)) return "busy";
    if (!again && runs.some((r) => r !== there && r.rule === rule.id && r.item.app === item.app && r.item.key === item.key && now - r.at < APART_MS)) return null;
    const run: Omit<Run, "id" | "seq"> = { rule: rule.id, words: ruleWords(rule), item, steps: there?.steps ?? [], ...(there?.next ? { next: there.next } : {}), state: "doing", who: { id: me.id, name: me.name || "A teammate" }, at: now, ...(day ? { day } : {}), ...(since ? { since } : {}), ...(asked ? { asked } : {}), ...(set ? { set } : {}) };
    const r = await writeCoreRoom(scope, "ruleruns", rulesSession, [{ op: "set", id, value: runValue(run), ifSeq: there?.seq ?? 0 }, ...oldRuns(entries, now).filter((e) => e.id !== id).map((e) => ({ op: "del" as const, id: e.id, ifSeq: e.seq }))]);
    const mine = r?.applied.find((a) => a.i === 0);
    if (!mine) return "busy";
    begun = true;
    return { run: { ...run, id, seq: mine.seq }, ...(there ? { since: there.at } : {}) };
  } finally { if (!begun) { const i = lately.indexOf(now); if (i >= 0) lately.splice(i, 1); } }
}
/** Write down how it went. What was done is done, whether or not this arrives. */
async function settle(scope: CollabScope, run: Run): Promise<Run> {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await writeCoreRoom(scope, "ruleruns", rulesSession, [{ op: "set", id: run.id, value: runValue(run), ifSeq: run.seq }]), mine = r?.applied[0];
      return mine ? { ...run, seq: mine.seq } : run;
    } catch { await new Promise((ok) => setTimeout(ok, 1500 * (i + 1))); }
  }
  return run;
}

// ---------------------------------------------------------------- the steps

const lower = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1).replace(/\.$/, "");
const why = (e: unknown): string => (e instanceof HostError && e.status === 403 ? "you may not do that here" : e instanceof HostError && e.code !== "upstream_error" ? explain(e).replace(/\.$/, "") : "Mini could not reach your team");
const dayIn = (days: number): string => { const d = new Date(); d.setDate(d.getDate() + days); return dayKey(d.getTime()); };
const dayWords = (day: string): string => new Date(`${day}T00:00`).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
const enc = encodeURIComponent;
const NOBODY: Actor = { id: "", name: "" };
/** What stands beside a hand-over: the team decided it, not the person whose name is on it. */
const HANDED_BY_RULE = "a team rule passed this on.";

/** Where a task that came of an item leads back to it. The board's own words for a link between two tasks are not a rule's to write. */
const fromWords = (scope: CollabScope, item: RunItem): string => {
  const link = itemLink({ app: item.app, key: item.key, ...(scope.workspaceId ? { workspace: scope.workspaceId } : {}), ...(scope.projectId ? { project: scope.projectId } : {}) });
  return link ? `About “${item.title}”: ${link}` : `About “${item.title}”`;
};

/** Somebody else changed it between the look and the write. */
const crossed = (e: unknown): boolean => e instanceof HostError && isObj(e.detail) && e.detail.reason === "field_conflict";
type Had = Pick<TaskDid["now"], "assignee" | "bot" | "words">;
/** Give a task to somebody, a bot or nobody, while whoever `had` it still has it. The Portal says so to this window too, and that is not this person's doing. */
async function give(account: string, id: string, to: string | null, had: Had | null): Promise<void> {
  if (to) gave.set(JSON.stringify([account, id]), { to, at: Date.now() });
  await api.portal(account, "PATCH", `tasks/${enc(id)}`, { assignee: to, ...(had ? { base: { assignee: had.assignee ? `user:${had.assignee}` : had.bot ?? null, assigneeLabel: had.words ?? null } } : {}), via: RULE_VIA });
}
/** A rule gives it to somebody: whoever a teammate gave it to in the meantime keeps it. */
async function giveTo(account: string, id: string, to: Actor, now: Had | null): Promise<StepDone> {
  try { await give(account, id, `user:${to.id}`, now); }
  catch (e) { if (crossed(e)) return { ok: false, words: `Not given to ${to.name}: somebody else passed it on meanwhile` }; throw e; }
  return { ok: true, words: `Gave it to ${to.name}`, back: { kind: "give", was: now?.assignee ?? now?.bot ?? null, to: to.id } };
}
/** Change a task's labels from those it has now. The Portal takes them all at once, and refuses when a teammate was quicker: then from theirs. False when there was nothing to change. */
async function relabel(account: string, id: string, to: (has: string[]) => string[] | null): Promise<boolean> {
  for (let i = 0; ; i++) {
    const has = (await readTask(account, id))?.labels ?? [], labels = to(has);
    if (!labels) return false;
    try { await api.portal(account, "PATCH", `tasks/${enc(id)}`, { labels, base: { labels: has }, via: RULE_VIA }); return true; }
    catch (e) { if (i > 1 || !(e instanceof HostError && e.status === 409)) throw e; }
  }
}

/** The task a rule adds, when it is there already: it was, by a Mini that was closed before it could say so. */
async function wasAdded(scope: CollabScope, s: Extract<Step, { do: "task" }>, { words, made }: About, since: number): Promise<StepDone | null> {
  const title = madeTitle(s.title, words, TASK_TITLE_MAX), r = await api.portal<unknown>(scope.account ?? "", "GET", `${placePath(scope)}/board`).catch(() => null);
  const t = (isObj(r) && Array.isArray(r.tasks) ? r.tasks : []).filter(isObj).find((x) => x.title === title && x.via === RULE_VIA && Math.abs(num(x.createdAt) - since) < LEFT_MS), id = str(t?.id);
  if (!t || !id) return null;
  await made?.({ id, title });
  return { ok: true, words: `Added the task “${title}”`, back: { kind: "task", id, at: num(t.updatedAt) } };
}

/** Whether somebody still has a place. Its board names who may change it; who may only look stands among its members, or among its
 *  workspace's. When that cannot be read they are taken to be here: the Portal has the last word. */
async function stillHere(scope: CollabScope, id: string): Promise<boolean> {
  try {
    const { people } = placeOf(await api.portal<unknown>(scope.account ?? "", "GET", `${placePath(scope)}/board?assignee=me`));
    if (!people.length || people.some((p) => p.id === id)) return true;
    if ((await membersIn(scope, placePath(scope))).some((m) => m.userId === id)) return true;
    return scope.kind === "project" && (await membersIn(scope, `workspaces/${enc(bare(scope.workspaceId ?? ""))}`)).some((m) => m.userId === id && !mayTake(m));
  } catch { return true; }
}

/** Do one step, as this person. `mark` is this step's of this run alone. It never throws: a step that did not go through is told, and the next one still goes. */
async function step(scope: CollabScope, s: Step, { item, words, now, mute, day, span, again, holder, tell, records, made, from }: About, mark: string): Promise<StepDone> {
  const account = scope.account ?? "", me = scope.self, isTask = item.app === TEAMBOARD_APP, task = `tasks/${enc(item.key)}`;
  try {
    switch (s.do) {
      case "task": {
        const title = madeTitle(s.title, words, TASK_TITLE_MAX), to = s.to === "who" ? holder ?? me : s.to === "none" ? null : s.to;
        const r = await api.portal<{ task?: { id?: unknown; updatedAt?: unknown } }>(account, "POST", `${placePath(scope)}/tasks`, { title, via: RULE_VIA, ...(tell ? { notes: tell } : day === "time" || (isTask && words === item.title) ? {} : { notes: fromWords(scope, item) }), ...(to ? { assignee: `user:${to.id}` } : {}), ...(s.days !== undefined ? { due: dayIn(s.days) } : {}) });
        const id = str(r?.task?.id);
        if (id) await made?.({ id, title });
        return { ok: true, words: `Added the task “${title}”${to ? ` for ${to.name || "you"}` : ""}`, ...(id ? { back: { kind: "task", id, at: num(r?.task?.updatedAt) } } : {}) };
      }
      case "shelf": {
        await loadShelf(scope);
        if (keptEntry({ scope, appId: item.app, key: item.key })) return { ok: true, words: "It was on the team shelf already" };
        const put = await keepQuietly(scope, { appId: item.app, viewId: "main", key: item.key, title: item.title, via: RULE_VIA });
        return put === "there" ? { ok: true, words: "It was on the team shelf already" } : put ? { ok: true, words: "Put it on the team shelf", back: { kind: "shelf" } } : { ok: false, words: "Not put on the team shelf: it is full, or Mini could not reach your team" };
      }
      case "say": {
        // Somebody who may not see it any more is told nothing, and is not said to be.
        const left = !!s.to && !(await stillHere(scope, s.to.id)), body = saidBody(left ? { text: s.text } : s);
        if (!isTask && mute && !recordOfKey(item.key)) return { ok: false, words: "Nothing was written on it: it has no discussion" };
        const not = recordOfKey(item.key) ? await sayOnRecord(recordScope(scope) ?? scope, item.app, item.key, `${s.to && !left ? `@${s.to.name} ` : ""}${saidBody({ text: s.text })}`)
          : isTask ? void await api.portal(account, "POST", `${task}/comments`, { body, via: RULE_VIA }) : await answerThread({ scope, appId: item.app, key: item.key, title: item.title }, body, newClientId(), RULE_VIA);
        if (not) return { ok: false, words: `Nothing was written on it: ${lower(not)}` };
        return left ? { ok: false, words: `Wrote “${s.text}” on it, and told nobody: ${s.to?.name} is no longer here` } : { ok: true, words: `Wrote “${s.text}” on it${s.to ? ` and told ${s.to.name}` : ""}` };
      }
      case "hand": {
        if (!isTask) {
          if (mute) return { ok: false, words: `Not handed to ${s.to.name}: it has no discussion` };
          const r = await handQuietly({ scope, appId: item.app, key: item.key, title: item.title }, s.to, HANDED_BY_RULE, newClientId(), RULE_VIA);
          return r.ok ? { ok: !r.warning, words: r.warning ? `Handed to ${s.to.name}. ${r.warning}` : `Handed it to ${s.to.name}` } : { ok: false, words: `Not handed to ${s.to.name}: ${lower(r.message)}` };
        }
        return await giveTo(account, item.key, s.to, now);
      }
      case "give": return await giveTo(account, item.key, s.to, now);
      case "move":
        try { await api.portal(account, "PATCH", task, { column: s.column.id, ...(now ? { base: { column: now.column } } : {}), via: RULE_VIA }); }
        catch (e) { if (crossed(e)) return { ok: false, words: `Not moved to ${s.column.name}: somebody else moved it meanwhile` }; throw e; }
        // Only a person can say that a task is finished, so one that was is not put back there by Undo.
        return { ok: true, words: `Moved it to ${s.column.name}`, ...(now && !now.done ? { back: { kind: "move", was: now.column, to: s.column.id } } : {}) };
      case "label": {
        if (!(await relabel(account, item.key, (has) => (hasLabel(has, s.label) ? null : [...has, s.label])))) return { ok: true, words: `It had the label ${s.label} already` };
        return { ok: true, words: `Added the label ${s.label}`, back: { kind: "label", label: s.label } };
      }
      case "due": {
        // Somebody may have given it one since.
        if ((await readTask(account, item.key))?.due) return { ok: true, words: "It has a day already" };
        const due = dayIn(s.days);
        await api.portal(account, "PATCH", task, { due, base: { due: null }, via: RULE_VIA });
        return { ok: true, words: `Made it due ${dayWords(due)}`, back: { kind: "due", to: due } };
      }
      case "look": return await startLookBack(scope, span ?? words);
      case "ask": return await askEverybody(scope, s, again);
      case "note": return await startNote(scope, s, item, words, tell);
      case "event": return await startEvent(scope, s, item, words);
      case "record": return await addFor(scope, s, words, holder ?? me ?? NOBODY, mark, item, from);
      case "set": return await setOn(scope, s, recordFor(s, item, records) ?? "", holder ?? me ?? NOBODY, from);
      // Done where the rule is known (`other`).
      case "other": return { ok: false, words: "Nothing was changed" };
    }
  } catch (e) {
    const not = { task: "The task was not added", shelf: "Not put on the team shelf", say: "Nothing was written on it", give: `Not given to ${s.do === "give" ? s.to.name : ""}`, move: `Not moved to ${s.do === "move" ? s.column.name : ""}`, hand: `Not handed to ${s.do === "hand" ? s.to.name : ""}`, label: "The label was not added", due: "No day was set", look: "No look back was started", ask: "Nobody was asked", note: "The note was not started", event: "Nothing was put on the Schedule", record: `No ${s.do === "record" ? s.one : "record"} was added`, set: `Its ${s.do === "set" ? s.words : "record"} was not changed`, other: "Nothing was changed" }[s.do];
    return { ok: false, words: `${not}: ${why(e)}` };
  }
}

// ---------------------------------------------------------------- taking it back

const NOT_REACHED = "Mini could not reach your team";
/** Take back what a run of this person's did. What somebody has worked on since stays, and what was written stays: it was read. What Mini
 *  could not reach can still be taken back later. */
export async function undoRun(scope: CollabScope, run: Run): Promise<string> {
  const stays: string[] = [], steps = [...run.steps];
  let back = 0, left = false;
  for (const [i, s] of [...run.steps.entries()].reverse()) {
    if (!s.ok) continue;
    if (!s.back) { const w = Object.entries(STAYS).find(([k]) => s.words.startsWith(k)); if (w) stays.push(w[1]); continue; }
    try {
      if (await takeBack(scope, run.item, s.back)) { back++; if (run.day === "closed" && s.back.kind === "task") await unnoteMade(scope, run.item.key, s.back.id).catch(() => undefined); steps[i] = { ok: true, words: s.words }; } else stays.push("what somebody has changed since");
    } catch (e) { if (crossed(e)) stays.push("what somebody has changed since"); else if (refusal(e)) stays.push("what you may no longer change"); else left = true; }
  }
  // This person's other window may have taken it back a moment ago: then it was not somebody's change that stood in the way.
  if (!back && stays.length && runsOf((await readCoreRoom(scope, "ruleruns").catch(() => null))?.entries ?? []).find((r) => r.id === run.id)?.state === "undone") return "It is taken back already";
  if (left && !back) return `Nothing was taken back: ${NOT_REACHED}. Try again in a moment`;
  // Where nothing was taken back, it is not said to be.
  await settle(scope, { ...run, ...(left ? { steps } : back ? { state: "undone" as const } : { steps: run.steps.map(({ ok, words }) => ({ ok, words })) }) });
  if (left) return `Only part of it was taken back: ${NOT_REACHED}. Take back the rest in a moment`;
  if (!back) return stays.every((s) => s === "what somebody has changed since") ? "Nothing was taken back: somebody has changed it since" : `Nothing was taken back. It leaves ${listOf(stays)}`;
  return stays.length ? `Taken back, except ${listOf(stays)}` : "What the rule did is taken back";
}
/** What Undo leaves, by how the step that did it is told. */
const STAYS = { "Wrote ": "what was written", "Handed ": "who it was handed to", "Moved ": "the move out of the finished column" };
const listOf = (stays: string[]): string => new Intl.ListFormat("en").format([...new Set([...stays].reverse())]);
async function takeBack(scope: CollabScope, item: RunItem, b: Back): Promise<boolean> {
  const account = scope.account ?? "";
  if (b.kind === "shelf") return dropQuietly(scope, { appId: item.app, key: item.key, via: RULE_VIA });
  if (b.kind === "count") return undoCount(scope, b);
  if (b.kind === "record" || b.kind === "set") return undoRecord(scope, b);
  if ("seq" in b) return dropMade(scope, b);
  if (b.kind === "look") return dropLookBack(scope, b.id);
  if (b.kind === "ask") return dropAsked(scope, b.id);
  const now = await readTask(account, b.kind === "task" ? b.id : item.key).catch((e) => { if (e instanceof HostError && e.status === 404) return null; throw e; });
  if (!now) return b.kind === "task";
  if (b.kind === "task") { if (now.updatedAt !== b.at || now.comments) return false; await api.portal(account, "DELETE", `tasks/${enc(b.id)}`); return true; }
  if (b.kind === "give") { if (now.assignee !== b.to) return false; await give(account, item.key, b.was && !b.was.includes(":") ? `user:${b.was}` : b.was, now); return true; }
  if (b.kind === "label") return relabel(account, item.key, (has) => (hasLabel(has, b.label) ? has.filter((l) => !hasLabel([l], b.label)) : null));
  if (b.kind === "due") { if (now.due !== b.to) return false; await api.portal(account, "PATCH", `tasks/${enc(item.key)}`, { due: null, base: { due: b.to }, via: RULE_VIA }); return true; }
  if (now.column !== b.to) return false;
  await api.portal(account, "PATCH", `tasks/${enc(item.key)}`, { column: b.was, base: { column: now.column }, via: RULE_VIA });
  return true;
}

// ---------------------------------------------------------------- telling the person

let news: { scope: CollabScope; run: Run }[] = [], soon: ReturnType<typeof setTimeout> | undefined;
/** Several at once are one notice. */
function tell(scope: CollabScope, run: Run): void {
  news.push({ scope, run });
  clearTimeout(soon);
  soon = setTimeout(() => {
    const all = news;
    news = [];
    const last = all.at(-1);
    if (!last) return;
    const show = { label: "Show rules", run: () => openRules(last.scope, true) };
    if (all.length > 1) { const bad = all.filter((n) => n.run.steps.some((s) => !s.ok)).length; toast(`Your team’s rules did ${all.length} things${bad ? `, and ${bad} did not go through` : ""}`, { icon: bad ? "warn" : "zap", private: true, action: "Show rules", onAction: show.run }); return; }
    const { run: one } = last, bad = one.steps.find((s) => !s.ok);
    toast(`Team rule${one.day === "time" ? "" : ` for “${one.item.title}”`}: ${lower(one.steps.map((s) => s.words).join(". "))}`, { icon: bad ? "warn" : "zap", private: true, ...(undoable(one) ? { action: "Undo", undo: true, onAction: () => { void undoRun(last.scope, one).then((t) => toast(t)); }, second: show } : { action: show.label, onAction: show.run }) });
  }, 900);
}

/** For tests: forget everything this window holds. */
export function resetRulesForTests(): void { forgetRules(); for (const d of doing.values()) clearTimeout(d.timer); doing.clear(); for (const t of soonAbout.values()) clearTimeout(t); soonAbout.clear(); gave.clear(); seeing.clear(); turn++; clearTimeout(soon); news = []; lately = []; warned = 0; }
