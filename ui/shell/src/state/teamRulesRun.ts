// What a team's rules do (docs/design/team-rules.md). A rule runs in the Mini of the person who did what starts it, a few seconds after,
// as them and with their rights, and only in the workspace or project they did it in. So it cannot reach what they could not, and
// everything it does can be seen in the list of what rules did, with who set it off.
//
// Once for each thing done: whoever writes the run's entry first goes on (`ifSeq: 0`), so a person with Mini open on two computers has
// it done once. What a rule writes says "via Team rule", and nothing that says so starts a rule: there is no chain and no circle.
import type { CollabScope, MiniEvent } from "@mini/types";
import { TEAMBOARD_APP } from "./inboxLogic";
import { RULE_VIA, fits, madeTitle, needless, offFor, oldRuns, saidBody, rulesOf, ruleWords, runId, runValue, runsOf, undoable, type Back, type Rule, type Run, type RunItem, type Step, type StepDone, type TaskDid, type When } from "@mini/types/teamRules";
import { HostError, api, explain } from "../api/client";
import { readCoreRoom, writeCoreRoom } from "./coreRooms";
import { teamOfRow } from "./itemDiscussions";
import { TASK_TITLE_MAX } from "./itemTask";
import { dayKey } from "./starterSets";
import { placePath } from "./starters";
import { toast } from "./store";
import { openRules } from "./teamRulesOpen";
import { forgetRules, rulesIn, rulesSession } from "./teamRulesStore";
import { dropQuietly, keepQuietly, loadShelf, keptEntry } from "./teamShelf";

/** A task is often moved twice in a row: the rules look once it has come to rest. */
export const SETTLE_MS = 2500;
const SETTLE_MAX_MS = 12_000;
/** What was done while Mini was away from the Portal is still seen to for this long. */
const LATE_MS = 24 * 3600_000;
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
const cause = (w: When, it: Doing): Seen | undefined => (w.on === "added" ? it.added : w.on === "given" ? it.given : it.moved);

interface TaskNow { id: string; title: string; column: string; assignee: string | null; bot: string | null; updatedAt: number; createdAt: number; comments: number; done: boolean; projectId: string }
async function readTask(account: string, id: string): Promise<TaskNow | null> {
  const r = await api.portal<unknown>(account, "GET", `tasks/${encodeURIComponent(id)}`), t = isObj(r) && isObj(r.task) ? r.task : null, standing = isObj(r) && isObj(r.standing) ? r.standing : {};
  if (!t || !str(t.id) || !str(t.title)) return null;
  const who = str(t.assignee);
  return { id: str(t.id), title: str(t.title), column: str(t.column), assignee: who.startsWith("user:") ? who.slice(5) : null, bot: who.startsWith("bot:") ? who : null, updatedAt: num(t.updatedAt), createdAt: num(t.createdAt), comments: num(t.commentCount), done: standing.done === true, projectId: str(t.projectId) };
}

async function look(it: Doing): Promise<void> {
  try {
    const scope = teamOfRow({ account: it.account, org: it.org, note: { workspaceId: it.workspace, projectId: it.project || null } as never });
    const me = scope?.self;
    if (!scope || !me || !scope.capabilities.canWrite) return;
    const entries = await rulesIn(scope);
    if (offFor(entries, me.id)) return;
    // A rule is for what is done after it was set, or switched on.
    const may = rulesOf(entries).filter((r) => { const c = cause(r.when, it); return r.on && !r.newer && c && r.at <= c.ts; });
    if (!may.length) return;
    const task = await readTask(it.account, it.task);
    if (!task) return;
    // A task that is put back after it was deleted is made anew on the Portal, and is not new to anybody.
    const added = !!it.added && Math.abs(it.added.ts - task.createdAt) < 60_000;
    const did: TaskDid = { added, moved: !!it.moved, given: !!it.given, now: task }, item: RunItem = { app: TEAMBOARD_APP, key: task.id, title: task.title };
    const now = { ...did.now };
    for (const rule of may.filter((r) => fits(r.when, did))) {
      const c = cause(rule.when, it), steps = rule.does.filter((s) => !needless(s, now));
      if (!c || !steps.length) continue;
      const run = await once(scope, rule, `${it.org}\u0000${c.seq}\u0000${c.ts}`, item);
      if (!run) continue;
      const done: StepDone[] = [];
      for (const s of steps) {
        const r = await step(scope, s, item, now);
        if (r.ok && s.do === "give") { now.assignee = s.to.id; now.bot = null; }
        if (r.ok && s.do === "move") now.column = s.column.id;
        done.push(r);
      }
      tell(scope, await settle(scope, { ...run, steps: done, state: "done" }));
    }
  } catch { /* the Portal did not answer: nothing was begun, or its entry says how far it came */ }
}

// ---------------------------------------------------------------- once, and written down

let lately: number[] = [], warned = 0;
/** Begin a run, if nobody has. Null when it was begun already, was done a moment ago, or too much is going on. */
async function once(scope: CollabScope, rule: Rule, what: string, item: RunItem): Promise<Run | null> {
  const now = Date.now(), me = scope.self;
  lately = lately.filter((t) => now - t < 60_000);
  if (!me) return null;
  if (lately.length >= PER_MINUTE) {
    if (now - warned > 60_000) { warned = now; toast("That is a lot at once, so your team’s rules are resting for a minute. What you do now, they leave alone", { icon: "info" }); }
    return null;
  }
  const entries = (await readCoreRoom(scope, "ruleruns"))?.entries ?? [];
  if (runsOf(entries).some((r) => r.rule === rule.id && r.item.app === item.app && r.item.key === item.key && now - r.at < APART_MS)) return null;
  const id = runId(rule.id, what), run: Omit<Run, "id" | "seq"> = { rule: rule.id, words: ruleWords(rule), item, steps: [], state: "doing", who: { id: me.id, name: me.name || "A teammate" }, at: now };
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

const why = (e: unknown): string => (e instanceof HostError && e.status === 403 ? "you may not do that here" : e instanceof HostError && e.code !== "upstream_error" ? explain(e).replace(/\.$/, "") : "Mini could not reach your team");
const dayIn = (days: number): string => { const d = new Date(); d.setDate(d.getDate() + days); return dayKey(d.getTime()); };
const enc = encodeURIComponent;

/** Do one step, as this person. It never throws: a step that did not go through is told, and the next one still goes. */
async function step(scope: CollabScope, s: Step, item: RunItem, now: TaskDid["now"]): Promise<StepDone> {
  const account = scope.account ?? "", me = scope.self, task = `tasks/${enc(item.key)}`;
  try {
    switch (s.do) {
      case "task": {
        const title = madeTitle(s.title, item.title, TASK_TITLE_MAX), to = s.to === "who" ? me : s.to === "none" ? null : s.to;
        const r = await api.portal<{ task?: { id?: unknown; updatedAt?: unknown } }>(account, "POST", `${placePath(scope)}/tasks`, { title, via: RULE_VIA, ...(to ? { assignee: `user:${to.id}` } : {}), ...(s.days !== undefined ? { due: dayIn(s.days) } : {}) });
        const id = str(r?.task?.id);
        return { ok: true, words: `Added the task “${title}”${to ? ` for ${to.name || "you"}` : ""}`, ...(id ? { back: { kind: "task", id, at: num(r?.task?.updatedAt) } } : {}) };
      }
      case "shelf": {
        await loadShelf(scope);
        if (keptEntry({ scope, appId: item.app, key: item.key })) return { ok: true, words: "It was on the team shelf already" };
        return (await keepQuietly(scope, { appId: item.app, viewId: "main", key: item.key, title: item.title, via: RULE_VIA })) ? { ok: true, words: "Put it on the team shelf", back: { kind: "shelf" } } : { ok: false, words: "Not put on the team shelf: it is full, or Mini could not reach your team" };
      }
      case "say":
        await api.portal(account, "POST", `${task}/comments`, { body: saidBody(s), via: RULE_VIA });
        return { ok: true, words: `Wrote “${s.text}” on it${s.to ? ` and told ${s.to.name}` : ""}` };
      case "give":
        await api.portal(account, "PATCH", task, { assignee: `user:${s.to.id}`, via: RULE_VIA });
        return { ok: true, words: `Gave it to ${s.to.name}`, back: { kind: "give", was: now.assignee ?? now.bot ?? null, to: s.to.id } };
      case "move":
        await api.portal(account, "PATCH", task, { column: s.column.id, via: RULE_VIA });
        return { ok: true, words: `Moved it to ${s.column.name}`, back: { kind: "move", was: now.column, to: s.column.id } };
    }
  } catch (e) {
    const not = { task: "The task was not added", shelf: "Not put on the team shelf", say: "Nothing was written on it", give: `Not given to ${s.do === "give" ? s.to.name : ""}`, move: `Not moved to ${s.do === "move" ? s.column.name : ""}` }[s.do];
    return { ok: false, words: `${not}: ${why(e)}` };
  }
}

// ---------------------------------------------------------------- taking it back

/** Take back what a run of this person's did. What somebody has worked on since stays, and what was written stays: it was read. */
export async function undoRun(scope: CollabScope, run: Run): Promise<string> {
  const stays: string[] = [];
  let back = 0;
  for (const s of [...run.steps].reverse()) {
    if (!s.ok) continue;
    if (!s.back) { if (/^Wrote /.test(s.words)) stays.push("what was written"); continue; }
    try { if (await takeBack(scope, run.item, s.back)) back++; else stays.push("what somebody has changed since"); }
    catch { stays.push("what Mini could not reach"); }
  }
  await settle(scope, { ...run, state: "undone" });
  if (!back) return "Nothing was taken back: somebody has changed it since";
  return stays.length ? `Taken back, except ${new Intl.ListFormat("en").format([...new Set(stays)])}` : "What the rule did is taken back";
}
async function takeBack(scope: CollabScope, item: RunItem, b: Back): Promise<boolean> {
  const account = scope.account ?? "";
  if (b.kind === "shelf") return dropQuietly(scope, { appId: item.app, key: item.key });
  const now = await readTask(account, b.kind === "task" ? b.id : item.key).catch((e) => { if (e instanceof HostError && e.status === 404) return null; throw e; });
  if (!now) return b.kind === "task";
  if (b.kind === "task") { if (now.updatedAt !== b.at || now.comments) return false; await api.portal(account, "DELETE", `tasks/${enc(b.id)}`); return true; }
  if (b.kind === "give") { if (now.assignee !== b.to) return false; await api.portal(account, "PATCH", `tasks/${enc(item.key)}`, { assignee: b.was && !b.was.includes(":") ? `user:${b.was}` : b.was, via: RULE_VIA }); return true; }
  if (now.column !== b.to) return false;
  await api.portal(account, "PATCH", `tasks/${enc(item.key)}`, { column: b.was, via: RULE_VIA });
  return true;
}

// ---------------------------------------------------------------- telling the person

const lower = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);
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
export function resetRulesForTests(): void { forgetRules(); for (const d of doing.values()) clearTimeout(d.timer); doing.clear(); clearTimeout(soon); news = []; lately = []; warned = 0; }
