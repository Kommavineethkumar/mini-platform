// What a team's rules do (docs/design/team-rules.md). A rule runs in the Mini of the person who did what starts it, a few seconds after,
// as them and with their rights, and only in the workspace or project they did it in. So it cannot reach what they could not, and
// everything it does can be seen in the list of what rules did, with who set it off.
//
// Once for each thing done: whoever writes the run's entry first goes on (`ifSeq: 0`), so a person with Mini open on two computers has
// it done once. What a rule writes says "via Team rule", and nothing that says so starts a rule: there is no chain and no circle.
//
// A task starts one by the Portal's events (`heard`). Anything else, a note put on the shelf or a page that looks good to somebody, by
// what this window saw them do (`happened`). A day that passes is nobody's doing: teamRulesLate.ts.
import type { CollabScope, MiniEvent } from "@mini/types";
import { TEAMBOARD_APP } from "./inboxLogic";
import { LATE_MS, RULE_VIA, fits, hasLabel, fitsMoment, madeTitle, needless, offFor, oldRuns, ruleLine, rulesOf, ruleWords, saidBody, runId, runValue, runsOf, undoable, type Actor, type Back, type Moment, type Rule, type Run, type RunItem, type Step, type StepDone, type TaskDid, type When } from "@mini/types/teamRules";
import { HostError, api, explain } from "../api/client";
import { readCoreRoom, writeCoreRoom } from "./coreRooms";
import { teamOfRow } from "./itemDiscussions";
import { TASK_TITLE_MAX } from "./itemTask";
import { answerThread, handQuietly, newClientId } from "./itemThread";
import { sharedRef, type DoneItem } from "./sharedItems";
import { dayKey } from "./starterSets";
import { itemLink } from "@mini/types/itemLink";
import { placePath } from "./starters";
import { toast } from "./store";
import { openRules } from "./teamRulesOpen";
import { dropMade, startEvent, startNote } from "./teamRulesMake";
import { forgetRules, rulesIn, rulesSession } from "./teamRulesStore";
import { dropQuietly, keepQuietly, loadShelf, keptEntry } from "./teamShelf";

/** A task is often moved twice in a row: the rules look once it has come to rest. */
export const SETTLE_MS = 2500;
const SETTLE_MAX_MS = 12_000;
/** The same rule does the same thing to the same task no sooner than this, when it goes back and forth. */
const APART_MS = 10 * 60_000;
/** A person who moves a whole board does not want a hundred things done by themselves. */
const PER_MINUTE = 20;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

// ---------------------------------------------------------------- what this person did

/** The Portal's events about one task, until it has come to rest. */
interface Doing { account: string; org: string; workspace: string; project: string; task: string; added?: Seen; moved?: Seen; given?: Seen; since: number; timer?: ReturnType<typeof setTimeout> }
interface Seen { seq: number; ts: number }
const doing = new Map<string, Doing>();

/** Something this person did to a task. */
export function heard(ev: MiniEvent): void {
  const e = ev as unknown as Record<string, unknown>, d = isObj(e.detail) ? e.detail : {}, ts = num(e.ts);
  const at: Seen = { seq: num(e.seq), ts }, account = str(e.account), task = str(e.targetId), workspace = str(e.workspaceId);
  if (!account || !task || !workspace || !ts || Date.now() - ts > LATE_MS) return;
  const key = JSON.stringify([account, task]), it = doing.get(key) ?? { account, org: str(e.orgId), workspace, project: str(e.projectId), task, since: Date.now() };
  if (e.action === "task.created") { it.added = at; if (d.assignee) it.given = at; }
  if (e.action === "task.assigned") it.given = at;
  // Moved within its column, it only has another place in the order.
  if ((e.action === "task.moved" || (e.action === "task.updated" && Array.isArray(d.fields) && d.fields.includes("column"))) && d.from !== d.to) it.moved = at;
  if (!it.added && !it.moved && !it.given) return;
  clearTimeout(it.timer);
  it.timer = setTimeout(() => { doing.delete(key); void look(it); }, Math.max(0, Math.min(SETTLE_MS, it.since + SETTLE_MAX_MS - Date.now())));
  doing.set(key, it);
}
const cause = (w: When, it: Doing): Seen | undefined => (w.on === "added" ? it.added : w.on === "given" ? it.given : w.on === "done" || w.on === "moved" ? it.moved : undefined);

const labelsOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((l): l is string => typeof l === "string" && !!l) : []);
interface TaskNow { id: string; title: string; column: string; assignee: string | null; bot: string | null; words: string | null; updatedAt: number; createdAt: number; comments: number; done: boolean; projectId: string; labels: string[]; due: string | null; made: boolean }
export async function readTask(account: string, id: string): Promise<TaskNow | null> {
  const r = await api.portal<unknown>(account, "GET", `tasks/${encodeURIComponent(id)}`), t = isObj(r) && isObj(r.task) ? r.task : null, standing = isObj(r) && isObj(r.standing) ? r.standing : {};
  if (!t || !str(t.id) || !str(t.title)) return null;
  const who = str(t.assignee);
  return { id: str(t.id), title: str(t.title), column: str(t.column), assignee: who.startsWith("user:") ? who.slice(5) : null, bot: who.startsWith("bot:") ? who : null, words: who ? null : str(t.assigneeLabel) || null, updatedAt: num(t.updatedAt), createdAt: num(t.createdAt), comments: num(t.commentCount), done: standing.done === true, projectId: str(t.projectId), labels: labelsOf(t.labels), due: str(t.due) || null, made: t.via === RULE_VIA };
}

/** The rules of a place that are on, when this person may act there and has not switched them off for themselves. */
export async function rulesFor(scope: CollabScope | null | undefined): Promise<Rule[]> {
  if (!scope?.self || !scope.capabilities.canWrite) return [];
  const entries = await rulesIn(scope);
  return offFor(entries, scope.self.id) ? [] : rulesOf(entries).filter((r) => r.on && !r.newer);
}
/** What a rule acts on: the item, what its new tasks are named after, and how the task is now when it is one. */
interface About { item: RunItem; /** The item itself, or the line that was decided about it. */ words: string; now: TaskDid["now"] | null; /** It has no discussion, so nothing can be written on it. */ mute?: true; /** Its day passed: nobody did anything. */ late?: true }
/** Do what one rule says, if nobody has yet, and say whether it was done now. `what` names what started it, the same in each Mini that hears of it. */
export async function runRule(scope: CollabScope, rule: Rule, what: string, about: About, again = false): Promise<boolean> {
  const steps = rule.does.filter((s) => !needless(s, about.now)), { now } = about;
  const run = steps.length ? await once(scope, rule, what, about, again) : null;
  if (!run) return false;
  const done: StepDone[] = [];
  for (const s of steps) {
    const r = await step(scope, s, about);
    if (now && r.ok && (s.do === "give" || s.do === "hand")) { now.assignee = s.to.id; now.bot = now.words = null; }
    if (now && r.ok && s.do === "move") now.column = s.column.id;
    done.push(r);
  }
  tell(scope, await settle(scope, { ...run, steps: done, state: "done" }));
  return true;
}

async function look(it: Doing): Promise<void> {
  try {
    const scope = teamOfRow({ account: it.account, org: it.org, note: { workspaceId: it.workspace, projectId: it.project || null } as never });
    // A rule is for what is done after it was set, or switched on.
    const may = (await rulesFor(scope)).filter((r) => { const c = cause(r.when, it); return c && r.at <= c.ts; });
    if (!scope || !may.length) return;
    const task = await readTask(it.account, it.task);
    if (!task) return;
    // A task that is put back after it was deleted is made anew on the Portal, and is not new to anybody.
    const added = !!it.added && Math.abs(it.added.ts - task.createdAt) < 60_000;
    const did: TaskDid = { added, moved: !!it.moved, given: !!it.given, now: task }, item: RunItem = { app: TEAMBOARD_APP, key: task.id, title: task.title };
    const about: About = { item, words: item.title, now: { ...did.now } };
    for (const rule of may.filter((r) => fits(r.when, did))) {
      const c = cause(rule.when, it);
      if (c) await runRule(scope, rule, `${it.org}\u0000${c.seq}\u0000${c.ts}`, about);
    }
  } catch { /* the Portal did not answer: nothing was begun, or its entry says how far it came */ }
}

/** What was done about an item, until it has come to rest: an answer is often changed a second later, and a thing put on the shelf taken off. */
const soonAbout = new Map<string, ReturnType<typeof setTimeout>>();
/** What a rule is doing right now, by item: handing it over is not this person's doing. */
const byRule = new Set<string>();
/** Something this person did about an item in this window. Null: what they said of its look is taken back. */
export function happened(item: DoneItem, moment: Moment | null): void {
  const ref = sharedRef(item.scope.key, item.appId, item.key), kind = !moment || moment.m === "good" || moment.m === "changes" ? "look" : moment.m, key = `${kind} ${ref}`, at = Date.now();
  if (byRule.has(ref)) return;
  clearTimeout(soonAbout.get(key));
  soonAbout.delete(key);
  if (moment) soonAbout.set(key, setTimeout(() => { soonAbout.delete(key); void lookAbout(item, moment, at); }, SETTLE_MS));
}
async function lookAbout(it: DoneItem, moment: Moment, at: number): Promise<void> {
  try {
    const { scope } = it, may = (await rulesFor(scope)).filter((r) => fitsMoment(r.when, moment) && r.at <= at);
    if (!may.length) return;
    if (moment.m === "kept") { await loadShelf(scope); if (!keptEntry(it)) return; }
    const task = it.appId === TEAMBOARD_APP ? await readTask(scope.account ?? "", it.key) : null;
    const item: RunItem = { app: it.appId, key: it.key, title: it.title };
    const about: About = { item, words: (moment.m === "decided" && ruleLine(moment.text, TASK_TITLE_MAX)) || it.title, now: task && { ...task, made: false }, ...(it.discussion === false ? { mute: true as const } : {}) };
    // Two things decided about one item are two things to see to, however close together.
    for (const rule of may) await runRule(scope, rule, `${moment.m}\u0000${scope.key}\u0000${it.appId}\u0000${it.key}\u0000${at}`, about, moment.m === "decided");
  } catch { /* as above */ }
}

// ---------------------------------------------------------------- once, and written down

let lately: number[] = [], warned = 0;
/** Begin a run, if nobody has. Null when it was begun already, was done a moment ago (unless it may run `again`), or too much is going on. */
async function once(scope: CollabScope, rule: Rule, what: string, { item, late }: About, again: boolean): Promise<Run | null> {
  const now = Date.now(), me = scope.self;
  lately = lately.filter((t) => now - t < 60_000);
  if (!me) return null;
  if (lately.length >= PER_MINUTE) {
    if (now - warned > 60_000) { warned = now; toast("That is a lot at once, so your team’s rules are resting for a minute. What you do now, they leave alone", { icon: "info" }); }
    return null;
  }
  const entries = (await readCoreRoom(scope, "ruleruns"))?.entries ?? [];
  if (!again && runsOf(entries).some((r) => r.rule === rule.id && r.item.app === item.app && r.item.key === item.key && now - r.at < APART_MS)) return null;
  const id = runId(rule.id, what), run: Omit<Run, "id" | "seq"> = { rule: rule.id, words: ruleWords(rule), item, steps: [], state: "doing", who: { id: me.id, name: me.name || "A teammate" }, at: now, ...(late ? { late } : {}) };
  const r = await writeCoreRoom(scope, "ruleruns", rulesSession, [{ op: "set", id, value: runValue(run), ifSeq: 0 }, ...oldRuns(entries, now).map((e) => ({ op: "del" as const, id: e.id, ifSeq: e.seq }))]);
  const mine = r?.applied.find((a) => a.i === 0);
  if (!mine) return null;
  lately.push(now);
  return { ...run, id, seq: mine.seq };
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
const enc = encodeURIComponent;
/** What stands beside a hand-over: the team decided it, not the person whose name is on it. */
const HANDED_BY_RULE = "a team rule passed this on.";

/** Somebody else changed it between the look and the write. */
const crossed = (e: unknown): boolean => e instanceof HostError && isObj(e.detail) && e.detail.reason === "field_conflict";
/** Who has a task, as it was seen. Sent with a change, the Portal takes it only while that is still so. */
const holder = (now: Pick<TaskDid["now"], "assignee" | "bot" | "words">): object => ({ assignee: now.assignee ? `user:${now.assignee}` : now.bot ?? null, assigneeLabel: now.words ?? null });
/** Give a task to somebody, unless a teammate gave it to another person in the meantime. */
async function give(account: string, task: string, to: Actor, now: TaskDid["now"] | null): Promise<StepDone> {
  try { await api.portal(account, "PATCH", task, { assignee: `user:${to.id}`, via: RULE_VIA, ...(now ? { base: holder(now) } : {}) }); }
  catch (e) { if (crossed(e)) return { ok: false, words: `Not given to ${to.name}: somebody else passed it on meanwhile` }; throw e; }
  return { ok: true, words: `Gave it to ${to.name}`, back: { kind: "give", was: now?.assignee ?? now?.bot ?? null, to: to.id } };
}
/** The Portal takes a task's labels all at once: a teammate's newest ones stay, also one that arrives between the look and the write. */
async function relabel(account: string, id: string, next: (labels: string[]) => string[] | null): Promise<boolean> {
  for (let i = 0; ; i++) {
    const have = (await readTask(account, id))?.labels ?? [], labels = next(have);
    if (!labels) return false;
    try { await api.portal(account, "PATCH", `tasks/${enc(id)}`, { labels, base: { labels: have }, via: RULE_VIA }); return true; }
    catch (e) { if (!crossed(e) || i > 2) throw e; }
  }
}

/** Where a task that came of an item leads back to it. The board's own words for a link between two tasks are not a rule's to write. */
const fromWords = (scope: CollabScope, item: RunItem): string => {
  const link = itemLink({ app: item.app, key: item.key, ...(scope.workspaceId ? { workspace: scope.workspaceId } : {}), ...(scope.projectId ? { project: scope.projectId } : {}) });
  return link ? `About “${item.title}”: ${link}` : `About “${item.title}”`;
};

/** Do one step, as this person. It never throws: a step that did not go through is told, and the next one still goes. */
async function step(scope: CollabScope, s: Step, { item, words, now, mute }: About): Promise<StepDone> {
  const account = scope.account ?? "", me = scope.self, isTask = item.app === TEAMBOARD_APP, task = `tasks/${enc(item.key)}`;
  try {
    switch (s.do) {
      case "task": {
        const title = madeTitle(s.title, words, TASK_TITLE_MAX), to = s.to === "who" ? me : s.to === "none" ? null : s.to;
        const r = await api.portal<{ task?: { id?: unknown; updatedAt?: unknown } }>(account, "POST", `${placePath(scope)}/tasks`, { title, via: RULE_VIA, ...(isTask && words === item.title ? {} : { notes: fromWords(scope, item) }), ...(to ? { assignee: `user:${to.id}` } : {}), ...(s.days !== undefined ? { due: dayIn(s.days) } : {}) });
        const id = str(r?.task?.id);
        return { ok: true, words: `Added the task “${title}”${to ? ` for ${to.name || "you"}` : ""}`, ...(id ? { back: { kind: "task", id, at: num(r?.task?.updatedAt) } } : {}) };
      }
      case "shelf": {
        await loadShelf(scope);
        if (keptEntry({ scope, appId: item.app, key: item.key })) return { ok: true, words: "It was on the team shelf already" };
        return (await keepQuietly(scope, { appId: item.app, viewId: "main", key: item.key, title: item.title, via: RULE_VIA })) ? { ok: true, words: "Put it on the team shelf", back: { kind: "shelf" } } : { ok: false, words: "Not put on the team shelf: it is full, or Mini could not reach your team" };
      }
      case "say": {
        const body = saidBody(s);
        if (!isTask && mute) return { ok: false, words: "Nothing was written on it: it has no discussion" };
        const not = isTask ? void await api.portal(account, "POST", `${task}/comments`, { body, via: RULE_VIA }) : await answerThread({ scope, appId: item.app, key: item.key, title: item.title }, body, newClientId(), RULE_VIA);
        if (not) return { ok: false, words: `Nothing was written on it: ${lower(not)}` };
        return { ok: true, words: `Wrote “${s.text}” on it${s.to ? ` and told ${s.to.name}` : ""}` };
      }
      case "hand": {
        if (!isTask) {
          if (mute) return { ok: false, words: `Not handed to ${s.to.name}: it has no discussion` };
          const ref = sharedRef(scope.key, item.app, item.key);
          byRule.add(ref);
          try {
            const r = await handQuietly({ scope, appId: item.app, key: item.key, title: item.title }, s.to, HANDED_BY_RULE, newClientId(), RULE_VIA);
            return r.ok ? { ok: !r.warning, words: r.warning ? `Handed to ${s.to.name}. ${r.warning}` : `Handed it to ${s.to.name}` } : { ok: false, words: `Not handed to ${s.to.name}: ${lower(r.message)}` };
          } finally { byRule.delete(ref); }
        }
        return await give(account, task, s.to, now);
      }
      case "give": return await give(account, task, s.to, now);
      case "move":
        try { await api.portal(account, "PATCH", task, { column: s.column.id, via: RULE_VIA, ...(now ? { base: { column: now.column } } : {}) }); }
        catch (e) { if (crossed(e)) return { ok: false, words: `Not moved to ${s.column.name}: somebody else moved it meanwhile` }; throw e; }
        return { ok: true, words: `Moved it to ${s.column.name}`, ...(now ? { back: { kind: "move", was: now.column, to: s.column.id } } : {}) };
      case "label": {
        if (!await relabel(account, item.key, (l) => (hasLabel(l, s.label) ? null : [...l, s.label]))) return { ok: true, words: `It had the label ${s.label} already` };
        return { ok: true, words: `Added the label ${s.label}`, back: { kind: "label", label: s.label } };
      }
      case "note": return await startNote(scope, s, item, words);
      case "event": return await startEvent(scope, s, item, words);
    }
  } catch (e) {
    const not = { task: "The task was not added", shelf: "Not put on the team shelf", say: "Nothing was written on it", give: `Not given to ${s.do === "give" ? s.to.name : ""}`, move: `Not moved to ${s.do === "move" ? s.column.name : ""}`, hand: `Not handed to ${s.do === "hand" ? s.to.name : ""}`, label: "The label was not added", note: "The note was not started", event: "Nothing was put on the Schedule" }[s.do];
    return { ok: false, words: `${not}: ${why(e)}` };
  }
}

// ---------------------------------------------------------------- taking it back

/** Take back what a run of this person's did. What somebody has worked on since stays, and what was written stays: it was read. */
export async function undoRun(scope: CollabScope, run: Run): Promise<string> {
  const stays: string[] = [], steps = [...run.steps];
  let back = 0, away = false;
  for (const [i, s] of [...run.steps.entries()].reverse()) {
    if (!s.ok) continue;
    if (!s.back) { if (/^Wrote /.test(s.words)) stays.push("what was written"); else if (/^Handed /.test(s.words)) stays.push("who it was handed to"); continue; }
    try { if (await takeBack(scope, run.item, s.back)) back++; else stays.push("what somebody has changed since"); }
    catch (e) {
      if (!(e instanceof HostError) || e.status >= 500 || !e.status) { away = true; continue; }
      stays.push(crossed(e) ? "what somebody has changed since" : "what you may not change any more");
    }
    steps[i] = { ok: s.ok, words: s.words };
  }
  // What is still to be taken back can be asked for again; what is not there to take back is not said to be.
  if (away && !back) return "Nothing was taken back: Mini could not reach your team. Try again";
  await settle(scope, { ...run, steps, state: back && !away ? "undone" : "done" });
  if (away) return "Only part of it was taken back: Mini could not reach your team. Take back the rest from the list of what rules did";
  if (!back) return "Nothing was taken back: somebody has changed it since";
  return stays.length ? `Taken back, except ${new Intl.ListFormat("en").format([...new Set(stays.reverse())])}` : "What the rule did is taken back";
}
async function takeBack(scope: CollabScope, item: RunItem, b: Back): Promise<boolean> {
  const account = scope.account ?? "";
  if (b.kind === "shelf") return dropQuietly(scope, { appId: item.app, key: item.key });
  if ("seq" in b) return dropMade(scope, b);
  const now = await readTask(account, b.kind === "task" ? b.id : item.key).catch((e) => { if (e instanceof HostError && e.status === 404) return null; throw e; });
  if (!now) return b.kind === "task";
  if (b.kind === "task") { if (now.updatedAt !== b.at || now.comments) return false; await api.portal(account, "DELETE", `tasks/${enc(b.id)}`); return true; }
  if (b.kind === "give") { if (now.assignee !== b.to) return false; await api.portal(account, "PATCH", `tasks/${enc(item.key)}`, { assignee: b.was && !b.was.includes(":") ? `user:${b.was}` : b.was, base: holder(now), via: RULE_VIA }); return true; }
  if (b.kind === "label") return relabel(account, item.key, (all) => (hasLabel(all, b.label) ? all.filter((l) => !hasLabel([l], b.label)) : null));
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
    toast(`Team rule for “${one.item.title}”: ${lower(one.steps.map((s) => s.words).join(". "))}`, { icon: bad ? "warn" : "zap", private: true, ...(undoable(one) ? { action: "Undo", undo: true, onAction: () => { void undoRun(last.scope, one).then((t) => toast(t)); }, second: show } : { action: show.label, onAction: show.run }) });
  }, 900);
}

/** For tests: forget everything this window holds. */
export function resetRulesForTests(): void { forgetRules(); for (const d of doing.values()) clearTimeout(d.timer); doing.clear(); for (const t of soonAbout.values()) clearTimeout(t); soonAbout.clear(); byRule.clear(); clearTimeout(soon); news = []; lately = []; warned = 0; }
