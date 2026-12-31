import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { startsRoutines, tellRoutines } from "@mini/sdk/routineEvents";
import { restoreProblem, stateBefore, undoCancel, undoEnd, undoExtend, undoPause, undoRename, undoRestore, undoResume, undoStart } from "./undo";
import { digestText } from "./digestText";
import { cleanTitle } from "./blockPlan";
import { focusScreen } from "./launcherScreen";
import { mayAskTaskTime, taskTime } from "./taskTime";
import { BLOCK_MAX, BLOCK_MIN, endAsked, endProblem, extendProblem, lengthUntil, MORE_MIN } from "./moreTime";
import { blockOrigin, packFrom, readFrom } from "./sentIn";
import { changeKey, readKey } from "./store";
import { BROWSER_APP, KEPT_KEY, keptFrom, packKept, packSitesOver, parseKept, parseSites, pruneKept, SITES_KEY, tieOpen, waitsNow, withKept, withoutKept } from "./waitingSites";
import { placeOf, type TaskPlace } from "./focusTasks";
import { taskIdOf } from "./planned";
import { KEPT_BLOCKS } from "./spentTime";
import { aboutChoices, focusWidget, lengthChoices, minutesText, startChoice } from "./widget";
import { lastDays } from "./widgetWeek";
import { AWAY_LAB, labOn } from "./labs";
import { packPauses, parsePauses, pauseOf, PAUSES_KEY, withPause } from "./pauses";
import { DAY_RUN_KEY, daysBefore, parseDayRun, withDay } from "./dayRun";
import { showBlock } from "./blockActivity";
import { BREAK_KEY, breakNow, endBreak, startBreak } from "./takeBreak";
import { tellTimes, timeToStart, togetherAnswered, togetherDue } from "./togetherStart";
import { minutesLeft } from "./focusTogether";

type Input = Record<string, unknown>;
type Action = { input: Input; output: unknown };
type Actions = Record<"focus.session.start.v1" | "focus.session.status.v1" | "focus.session.pause.v1" | "focus.session.resume.v1" | "focus.session.complete.v1" | "focus.session.cancel.v1" | "focus.session.restore.v1" | "focus.session.extend.v1" | "focus.session.rename.v1" | "focus.session.alarm.v1" | "focus.session.digest.v1" | "focus.digest.list.v1" | "focus.task.time.v1" | "focus.presets.list.v1" | "focus.presets.save.v1" | "focus.widget.active.v1" | "focus.widget.lengths.v1" | "focus.widget.abouts.v1" | "focus.launcher.timer.v1" | "focus.sites.now.v1" | "focus.sites.keep.v1" | "focus.together.times.v1" | "focus.together.due.v1" | "focus.together.start.v1" | "focus.break.start.v1" | "focus.break.end.v1", Action>;
type Session = { title: string; linkedHourId?: string; linkedTaskId?: string; /** The board that task is on: the one in front when the block was started. */ linkedPlace?: TaskPlace; linkedNoteId?: string; category?: string; startedAt: string; endsAt: string; durationMin: number; status: "active" | "paused" | "completed" | "cancelled"; remainingMs?: number; /** When a paused block was paused. */ pausedAt?: string; completedAt?: string; notifiedAt?: string; /** Started by a recipe or an agent: its end starts no routine. */ unattended?: true };
type Preset = { title: string; minutes: number };
const PRESETS_KEY = "focus.presets";
const validPresets = (value: unknown): value is Preset[] => Array.isArray(value) && value.every(p =>
  p && typeof p.title === "string" && Number.isInteger(p.minutes) && p.minutes >= BLOCK_MIN && p.minutes <= BLOCK_MAX);
const presetConflict = () => Object.assign(new Error("Saved presets changed. Check them before trying again."), { code: "conflict" });
// Shortest first, so the lengths read in order; 25 minutes is still the one picked when nothing is chosen.
const defaults = [{minutes:15,title:"Short block"},{minutes:25,title:"Deep block"},{minutes:50,title:"Long block"},{minutes:60,title:"Full hour"}];
function guard(i: Input, c: WorkerCtx) { if (i.expectedWorkspace !== undefined && i.expectedWorkspace !== c.context.workspace) throw Object.assign(new Error("Workspace changed; reopen Focus."), { code: "conflict" }); }
// The host answers a key that was never written with `value: null`, so null is read as "nothing stored".
async function get<T>(c: WorkerCtx, key: string): Promise<T | undefined> { return (await c.cap<{value?: T | null}>("storage.kv", "get", {key}))?.value ?? undefined; }
async function set(c: WorkerCtx, key: string, value: unknown, i: Input) {
  guard(i,c);
  if (i.expectedWorkspace === undefined) return c.cap("storage.kv", "set", {key,value});
  try { return await c.cap("storage.kv", "setGuarded", {key,value,expectedWorkspace:i.expectedWorkspace}); }
  catch (e) { if (!(e instanceof Error) || !/Unknown capability op storage\.kv\/setGuarded/i.test(e.message)) throw e; guard(i,c); return c.cap("storage.kv", "set", {key,value}); }
}
// Where the last blocks came from ("Focus on this", sentIn.ts), beside the session and its log and by their start, which no other
// block has: a session is read by other apps and agents, and what the person was sent from is only for Focus's own screen.
const SELF = "dev.mini.focus", FROM_KEY = "focus.from";
async function keepOrigin(c: WorkerCtx, i: Input, s: Session) {
 const origin = blockOrigin({ from: i.from, back: i.back, title: s.title }, c.actor, SELF);
 // The block has started: a line that could not be kept is never in its way.
 if (origin) await get<unknown>(c, FROM_KEY).then(kept => set(c, FROM_KEY, packFrom([...readFrom(kept).filter(([at]) => at !== s.startedAt), [s.startedAt, origin]]), i)).catch(() => {});
}
/** Where blocks came from, for Focus's own screen; empty for anyone else who asks. */
async function origins(c: WorkerCtx) {
 const own = c.actor?.kind === "user" || (c.actor?.kind === "app" && c.actor.appId === SELF);
 return new Map(own ? readFrom(await get<unknown>(c, FROM_KEY).catch(() => undefined)) : []);
}
async function withOrigin<T extends { session?: Session | undefined }>(c: WorkerCtx, answer: T) {
 const from = answer.session ? (await origins(c)).get(answer.session.startedAt) : undefined;
 return from ? { ...answer, from } : answer;
}
function remaining(s: Session) { return Math.max(0, s.status === "paused" ? s.remainingMs ?? 0 : Date.parse(s.endsAt) - Date.now()); }
const ALARM_ID = "focus.session.end";
const LOG_KEY = "focus.digests";
type Digest = { id: string; title: string; category?: string; linkedHourId?: string; linkedTaskId?: string; linkedNoteId?: string; startedAt: string; completedAt: string; plannedMin: number; focusedMin: number; summary: string };
/** Ask the host to wake the worker when the block ends. The host has no one-shot, so this is an "every N minutes" entry that
 * the alarm action removes the moment it has settled the block. Missing capability or an older host just means the lazy check is used. */
async function arm(c: WorkerCtx, s: Session) {
  try {
    const minutes = Math.max(1, Math.ceil((Date.parse(s.endsAt) - Date.now()) / 60000));
    await c.cap("schedule", "set", { id: ALARM_ID, every: minutes, catchUp: true, action: "focus.session.alarm.v1", input: { startedAt: s.startedAt, endsAt: s.endsAt }, label: "Focus block ends", enabled: true });
  } catch { /* lazy settle covers it */ }
}
async function disarm(c: WorkerCtx) { try { await c.cap("schedule", "remove", { id: ALARM_ID }); } catch { /* nothing scheduled or unsupported */ } }
function dayKey(t: number) { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
/** One record per completed session, keyed by the session's start so a double fire cannot write two. Cancelled sessions write none. */
async function record(c: WorkerCtx, s: Session, completedAt: string, i: Input) {
  try {
    const log = await get<Digest[]>(c, LOG_KEY) ?? [];
    if (log.some(e => e?.id === s.startedAt)) return;
    const focusedMin = Math.max(0, Math.min(s.durationMin, Math.round((s.durationMin * 60000 - remaining(s)) / 60000)));
    const name = s.title || "Focus block";
    const entry: Digest = { id: s.startedAt, title: s.title, ...(s.category ? { category: s.category } : {}), ...(s.linkedHourId ? { linkedHourId: s.linkedHourId } : {}), ...(s.linkedTaskId ? { linkedTaskId: s.linkedTaskId } : {}), ...(s.linkedNoteId ? { linkedNoteId: s.linkedNoteId } : {}), startedAt: s.startedAt, completedAt, plannedMin: s.durationMin, focusedMin, summary: `Focused ${focusedMin} min on "${name}"${s.category ? ` (${s.category})` : ""}` };
    const next = [...log, entry], gone = next.slice(0, -KEPT_BLOCKS).map(e => Date.parse(e?.completedAt)).filter(Number.isFinite);
    // The days in a row still count the days of the blocks that are let go.
    if (gone.length) await get<unknown>(c, DAY_RUN_KEY).then(v => set(c, DAY_RUN_KEY, gone.map(dayKey).reduce(withDay, parseDayRun(v)), i)).catch(() => {});
    await set(c, LOG_KEY, next.slice(-KEPT_BLOCKS), i);
  } catch { /* the digest is best effort; never fail a completion for it */ }
}
/** A log that cannot be read, or a row of it, is left out here and stays as it is stored: a block can still be started. */
async function digests(c: WorkerCtx) { const log = await get<unknown>(c, LOG_KEY); return (Array.isArray(log) ? log : []).filter((d): d is Digest => typeof d?.completedAt === "string" && Number.isFinite(Date.parse(d.completedAt)) && Number.isFinite(d.focusedMin)).sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt)); }
/** Complete an overdue active block exactly once; returns the current session and the completed session if this call settled it. */
function requireTimer(s: Session | undefined, value: unknown) {
  if (value === undefined) return;
  const expected = value as Partial<Session> | null;
  if (!s || !expected || s.startedAt !== expected.startedAt || s.endsAt !== expected.endsAt
      || s.status !== expected.status || s.remainingMs !== expected.remainingMs) {
    throw Object.assign(new Error("The focus block changed. Check the timer and try again."), { code: "conflict" });
  }
}

async function settle(c: WorkerCtx, displayed?: unknown): Promise<{ session: Session | undefined; settled: Session | undefined }> {
  const s = await get<Session>(c, "focus.session");
  requireTimer(s, displayed);
  if (s?.status === "active" && remaining(s) === 0) {
    const done = await finish(c, s, { expectedWorkspace: c.context.workspace });
    if (done) return { session: done, settled: done };
    return { session: await get<Session>(c, "focus.session"), settled: undefined };
  }
  return { session: s, settled: undefined };
}
const FOCUS = "dev.mini.focus", RECIPES = "dev.mini.recipes";
/** Whether a routine or an agent asked for this, rather than the person (here, or by a press in another app). */
const unattended = (c: WorkerCtx) => !startsRoutines(c, FOCUS) && (c.actor?.kind !== "app" || c.actor.appId === RECIPES || !!c.task);
/**
 * A block ended: a routine may wait for that (docs/design/cross-app-flow.md). `byTime`: it ran out, whoever noticed; else the
 * one who ended it counts. A block a routine started is left out, or "when a block ends, start another" would never stop.
 */
async function tellEnded(c: WorkerCtx, s: Session, byTime: boolean) {
 if (s.unattended || (!byTime && unattended(c))) return;
 const minutes = Math.max(0, Math.min(s.durationMin, Math.round((s.durationMin*60000 - (byTime ? 0 : remaining(s)))/60000)));
 const by = c.actor?.kind === "app" ? { kind: "app", appId: FOCUS } : c.actor;
 await tellRoutines({ actor: by, task: c.task, cap: (a,b,d) => c.cap(a,b,d), invoke: (a,d) => c.invoke(a,d) }, FOCUS, "focus.session.ended", { title: s.title || "Focus block", minutes });
}
/** When the focus of a block that is finished now came to its end: a paused one was last focused when it was paused, maybe the evening before. */
function focusEnded(s: Session, at: string): string {
 if (s.status !== "paused") return at;
 // A block paused by an older Focus did not keep the time: its end and what was left of it say when.
 const paused = s.pausedAt ? Date.parse(s.pausedAt) : Date.parse(s.endsAt) - remaining(s);
 return paused >= Date.parse(s.startedAt) && paused < Date.parse(at) ? new Date(paused).toISOString() : at;
}
async function finish(c: WorkerCtx, s: Session, i: Input) {
 const now = new Date().toISOString();
 // One that ran out while the computer slept or Mini was closed ended when its time was up, not when somebody came to look.
 const at = s.status === "active" && remaining(s) === 0 && Date.parse(s.endsAt) < Date.parse(now) ? s.endsAt : now;
 const next: Session = {...s, status:"completed", completedAt:at, notifiedAt:now};
 guard(i,c);
 try {
  const result=await c.cap<{swapped:boolean}>("storage.kv","compareExchange",{key:"focus.session",expected:{present:true,value:s},replacement:{present:true,value:next},expectedWorkspace:c.context.workspace});
  if (!result.swapped) return undefined;
 } catch(e) {
  if (!(e instanceof Error) || !/Unknown capability op storage\.kv\/compareExchange/i.test(e.message)) throw e;
  await set(c,"focus.session",next,i);
 }
 await disarm(c);
 // A block that ran out while Mini was closed is settled later, even days later: it counts on the day it ended.
 await record(c,s,focusEnded(s,at),i);
 await showBlock(c,{state:"done",minutes:Math.round((s.durationMin*60000-remaining(s))/60000)});
 await tellEnded(c,s,remaining(s) === 0);
 return next;
}
async function status(c: WorkerCtx, completeExpired = true) {
 let session: Session | undefined;
 let digestRows: Digest[];
 if (completeExpired) {
  ({ session } = await settle(c));
  digestRows = await digests(c);
 } else {
  [session, digestRows] = await Promise.all([get<Session>(c,"focus.session"), digests(c)]);
 }
 const ms = session && (session.status === "active" || session.status === "paused") ? remaining(session) : 0;
 const active = !!session && (session.status === "active" || session.status === "paused") && ms > 0;
 // Counted from the record itself, so a block the person takes out of it is out of today's number too.
 const today=dayKey(Date.now()), last=digestRows[0], pause=active ? null : breakNow(await get(c,BREAK_KEY).catch(()=>undefined),Date.now());
 return {break:pause, status: active ? session!.status : "idle", session, remainingSeconds:Math.ceil(ms/1000), progress:session ? Math.min(1,Math.max(0,1-ms/(session.durationMin*60000))) : 0, todayCount:digestRows.filter(d=>dayKey(Date.parse(d.completedAt))===today).length, ...(last?{lastDigest:last}:{})};
}
/** What pulled you away (Labs): a pause is noted wherever it was made, for the question Focus asks. Best effort; it never fails a pause. */
async function notePause(c: WorkerCtx, s: Session) {
 const pause = pauseOf(s), at = c.context.workspace;
 if (!pause || !at || !labOn(c.settings, AWAY_LAB)) return;
 await changeKey(c, PAUSES_KEY, at, (v) => { const was = parsePauses(v), next = withPause(was, pause); return next === was ? v : packPauses(next); }).catch(()=>{});
}
async function update(i: Input,c: WorkerCtx, op: "pause"|"resume"|"complete"|"cancel") {
 guard(i,c);
 const target = { ...i, expectedWorkspace: c.context.workspace };
 const {session: s, settled}=await settle(c, i.expectedTimer);
 if (settled) { if (op === "complete") return {session:settled}; throw Object.assign(new Error("No active focus block"), { code: "conflict" }); }
 requireTimer(s, i.expectedTimer);
 if (!s || (s.status !== "active" && s.status !== "paused")) throw Object.assign(new Error("No active focus block"), { code: "conflict" });
 const ms=remaining(s); let next: Session;
 if(op === "pause") { if(s.status !== "active" || !ms) throw Object.assign(new Error(ms ? "The focus block is already paused." : "No active focus block"), { code: "conflict" }); next={...s,status:"paused",remainingMs:ms,pausedAt:new Date().toISOString()}; }
 else if(op === "resume") { if(s.status !== "paused") throw Object.assign(new Error("Block is not paused"), { code: "conflict" }); next={...s,status:"active",endsAt:new Date(Date.now()+ms).toISOString(),remainingMs:undefined,pausedAt:undefined}; }
 else if(op === "complete") { const session=await finish(c,s,i); if(!session) throw Object.assign(new Error("Focus block changed; try again"), { code: "conflict" }); return {session}; }
 else { next={...s,status:"cancelled",completedAt:new Date().toISOString()}; }
 await replaceSession(c, target, s, next, "The focus block changed. Check the timer and try again.");
 if (op === "resume") await arm(c,next); else await disarm(c);
 if (op === "pause") await notePause(c,next);
 // The island's entry says where the timer stands, so Mini can follow it (Labs › Focus dims the world).
 await showBlock(c,op === "pause" ? {state:"paused",remainingMs:ms} : op === "resume" ? {state:"running",endsAt:Date.parse(next.endsAt),durationMin:next.durationMin} : {state:"gone"});
 // One undo from the bar (undo.ts): the shell keeps it only for a change the person ran from the bar, and runs it only on a press.
 const ws = c.context.workspace;
 const undo = op === "pause" ? undoPause(next, ws) : op === "resume" ? undoResume(next, ws) : undoCancel(next, s.status, ws);
 return {session:next, undo};
}
/** Bring back the block just cancelled, as it was: only that block (no other started since), within 10 minutes of the
 *  cancel, and a running one only while its time has not run out. The undo of a cancel run from the bar. */
async function restore(i: Input, c: WorkerCtx) {
 guard(i,c);
 const target = { ...i, expectedWorkspace: c.context.workspace };
 const s = await get<Session>(c,"focus.session");
 if (s?.status !== "cancelled") throw Object.assign(new Error("There is no cancelled focus block to bring back."), { code: "conflict" });
 if (i.expectedTimer !== undefined) {
  const e = i.expectedTimer as Partial<Session> | null;
  if (!e || typeof e !== "object" || e.startedAt !== s.startedAt || e.endsAt !== s.endsAt || e.status !== "cancelled" || e.remainingMs !== s.remainingMs) {
   throw Object.assign(new Error("The focus block changed since, so it was left as it is."), { code: "conflict" });
  }
 }
 const was = stateBefore(i.status, s);
 const problem = restoreProblem(was, Date.parse(s.completedAt ?? ""), Date.parse(s.endsAt), s.remainingMs, Date.now());
 if (problem) throw Object.assign(new Error(problem), { code: "conflict" });
 const { completedAt: _gone, ...rest } = s;
 const next: Session = was === "paused" ? { ...rest, status: "paused" } : { ...rest, status: "active", remainingMs: undefined };
 await replaceSession(c, target, s, next, "The focus block changed since, so it was left as it is.");
 // A break begun after the cancel gives way, as it does to a new block, or "Break is over" would come up in the middle of this one.
 await endBreak(c,undefined,true).catch(()=>{});
 if (was === "active") await arm(c,next);
 await showBlock(c,was === "paused" ? {state:"paused",remainingMs:remaining(next),fresh:true} : {state:"running",endsAt:Date.parse(next.endsAt),durationMin:next.durationMin,fresh:true});
 return { session: next, undo: undoRestore(next, c.context.workspace) };
}
/** Give the running or paused block more minutes (or take them off again: the undo of that), or, with `endsAt`, let a running one
 *  end at that time, sooner or later. Its length and end move together, so the minutes it is counted for when it ends are the
 *  ones really spent. */
async function extend(i: Input, c: WorkerCtx) {
 guard(i,c);
 const toEnd = i.endsAt !== undefined;
 if (toEnd && i.minutes !== undefined) throw Object.assign(new Error("Give the minutes or the end, not both."), { code: "invalid_input" });
 const minutes = i.minutes === undefined ? MORE_MIN : i.minutes;
 const target = { ...i, expectedWorkspace: c.context.workspace };
 const {session: s, settled}=await settle(c, i.expectedTimer);
 if (settled || !s || (s.status !== "active" && s.status !== "paused")) throw Object.assign(new Error("No active focus block"), { code: "conflict" });
 const ms=remaining(s);
 const was = Date.parse(s.endsAt), at = toEnd ? endAsked(i.endsAt) : null;
 const problem = toEnd ? endProblem(at, s.status === "paused", was, s.durationMin, Date.now()) : extendProblem(minutes, s.durationMin, ms);
 if (problem) throw Object.assign(new Error(problem.text), { code: problem.code });
 const by = (minutes as number)*60000;
 const next: Session = at !== null ? { ...s, durationMin: lengthUntil(at, was, s.durationMin), endsAt: new Date(at).toISOString() } : { ...s, durationMin: s.durationMin + (minutes as number), ...(s.status === "paused" ? { remainingMs: ms+by } : { endsAt: new Date(Date.parse(s.endsAt)+by).toISOString() }) };
 await replaceSession(c, target, s, next, "The focus block changed. Check the timer and try again.");
 if (next.status === "active") {
  await arm(c,next);
  await showBlock(c,{state:"running",endsAt:Date.parse(next.endsAt),durationMin:next.durationMin});
 } else {
  await showBlock(c,{state:"paused",remainingMs:remaining(next)});
 }
 return { session: next, undo: toEnd ? undoEnd(next, s.endsAt, c.context.workspace) : undoExtend(next, minutes as number, c.context.workspace) };
}
/** Say what the block that is on is about, or change it. Only its name moves: the time, the length and any linked task stay. */
async function rename(i: Input, c: WorkerCtx) {
 guard(i,c);
 if (typeof i.title !== "string") throw Object.assign(new Error("Say what the block is about."), { code: "invalid_input" });
 const target = { ...i, expectedWorkspace: c.context.workspace };
 const {session: s, settled}=await settle(c, i.expectedTimer);
 if (settled || !s || (s.status !== "active" && s.status !== "paused")) throw Object.assign(new Error("No active focus block"), { code: "conflict" });
 requireTimer(s, i.expectedTimer);
 const next: Session = { ...s, title: cleanTitle(i.title) };
 await replaceSession(c, target, s, next, "The focus block changed. Check the timer and try again.");
 return { session: next, undo: undoRename(next, s.title, c.context.workspace) };
}
async function alarm(i: Input, c: WorkerCtx) {
 if (i.breakUntil !== undefined) return {fired:(await endBreak(c,i.breakUntil)).ended,completed:false};
 const s=await get<Session>(c,"focus.session");
 // A resumed block keeps its start identity but gets a new deadline. Only its current alarm should act.
 const mine = !!s && s.status === "active" && (i.startedAt === undefined || i.startedAt === s.startedAt)
   && (i.endsAt === undefined || i.endsAt === s.endsAt);
 if (!mine) { if (!s || s.status !== "active") await disarm(c); return {fired:false,completed:false}; }
 if (remaining(s) > 0) { await arm(c,s); return {fired:true,completed:false}; }
 const done=await finish(c,s,{expectedWorkspace:c.context.workspace});
 if (!done) await disarm(c);
 return {fired:true,completed:!!done,...(done?{session:done}:{})};
}
function clamp(v: unknown, def: number, lo: number, hi: number) { const n = typeof v === "number" && Number.isFinite(v) ? Math.floor(v) : def; return Math.min(hi, Math.max(lo, n)); }
async function digestList(i: Input, c: WorkerCtx) {
 guard(i,c); await settle(c);
 const sinceDays=clamp(i.sinceDays,7,1,90), limit=clamp(i.limit,20,1,KEPT_BLOCKS), cutoff=Date.now()-sinceDays*86400000;
 return {digests:(await digests(c)).filter(d=>Date.parse(d.completedAt)>=cutoff).slice(0,limit)};
}
/** Summary view over the same records as focus.digest.list.v1. */
async function digest(i: Input, c: WorkerCtx) {
 if (i.asIs !== true) await settle(c); // a preview only reads: a block that ran out is left for the next call to end
 const raw=i.days === undefined ? 7 : i.days;
 if (typeof raw !== "number" || !Number.isInteger(raw) || raw<1 || raw>90) throw Object.assign(new Error("Days must be between 1 and 90"), { code: "invalid_input" });
 const log=await digests(c);
 // Step back by calendar days, not by 24 hours: a daylight-saving day is 23 or 25 hours long.
 const today=new Date(); const keys:string[]=[]; for (let n=raw-1;n>=0;n--) keys.push(dayKey(new Date(today.getFullYear(),today.getMonth(),today.getDate()-n).getTime()));
 const days=keys.map(date=>({date,completed:0,focusedMinutes:0}));
 const byDay=new Map(days.map(d=>[d.date,d]));
 const byCat=new Map<string,{category:string;count:number;minutes:number}>();
 const recent:Digest[]=[];
 for (const e of log) {
  const d=byDay.get(dayKey(Date.parse(e.completedAt))); if(!d) continue;
  if (recent.length < 5) recent.push(e);
  d.completed++; d.focusedMinutes+=e.focusedMin;
  const cat=e.category || "Uncategorised"; const row=byCat.get(cat) ?? {category:cat,count:0,minutes:0}; row.minutes+=e.focusedMin; row.count++; byCat.set(cat,row);
 }
 const completed=days.reduce((n,d)=>n+d.completed,0), focusedMinutes=days.reduce((n,d)=>n+d.focusedMinutes,0);
 // As far back as there are blocks, whatever days were asked for. A day that has none yet does not end it.
 const seen=new Set(log.map(e=>dayKey(Date.parse(e.completedAt)))), on=(back:number)=>seen.has(dayKey(new Date(today.getFullYear(),today.getMonth(),today.getDate()-back).getTime()));
 const newest=on(0) ? 0 : 1; let streakDays=0; while(on(newest+streakDays)) streakDays++;
 // The run goes on past the oldest block that is left when the ones before it were let go.
 const oldest=log[log.length-1];
 if (streakDays===seen.size && oldest) streakDays+=daysBefore(parseDayRun(await get<unknown>(c,DAY_RUN_KEY).catch(()=>undefined)),dayKey(Date.parse(oldest.completedAt)));
 const totals={completed,focusedMinutes,averageMinutes:completed?Math.round(focusedMinutes/completed):0};
 return {rangeDays:raw,days,totals,text:digestText({rangeDays:raw,days,totals}),categories:[...byCat.values()].sort((a,b)=>b.minutes-a.minutes),streakDays,recent};
}
async function replaceSession(c: WorkerCtx, i: Input, expected: Session | undefined, replacement: Session, conflictMessage: string) {
  const conflict = () => Object.assign(new Error(conflictMessage), { code: "conflict" });
  guard(i, c);
  try {
    const result = await c.cap<{ swapped: boolean }>("storage.kv", "compareExchange", {
      key: "focus.session",
      expected: expected === undefined ? { present: false } : { present: true, value: expected },
      replacement: { present: true, value: replacement },
      expectedWorkspace: i.expectedWorkspace,
    });
    if (!result.swapped) throw conflict();
  } catch (e) {
    if (!(e instanceof Error) || !/Unknown capability op storage\.kv\/compareExchange/i.test(e.message)) throw e;
    const latest = await get<Session>(c, "focus.session");
    if (JSON.stringify(latest) !== JSON.stringify(expected)) throw conflict();
    await set(c, "focus.session", replacement, i);
  }
}

/** Sites that wait (Labs) are between the person, Focus and the Browser: which sites someone keeps away from, and what they reached
 *  for, is nobody else's. An agent, an app acting for one, another app or an outside assistant is refused. */
function onlyBrowser(c: WorkerCtx, person: boolean) {
 const a = c.actor as { kind: string; appId?: string };
 if (!c.task && ((a.kind === "app" && a.appId === BROWSER_APP) || (person && a.kind === "user"))) return;
 throw Object.assign(new Error("Only the Browser may ask Focus about the sites that wait."), { code: "forbidden" });
}
/** Asked by the Browser only while the switch is on (it hears that from Mini), so nothing here is read with it off. */
async function sitesNow(i: Input, c: WorkerCtx) {
 onlyBrowser(c, true); guard(i,c);
 const ws = c.context.workspace, [stored, s] = await Promise.all([readKey(c, SITES_KEY, ws), get<Session>(c,"focus.session")]);
 const w = parseSites(stored), now = Date.now(), tied = tieOpen(w, s, now);
 if (tied !== w) await changeKey(c, SITES_KEY, ws, (v) => packSitesOver(tieOpen(parseSites(v), s, now), v)).catch(() => {});
 // The Browser asks at every start of a block and of itself, so a kept page whose day is over goes even if Focus is never opened.
 await changeKey(c, KEPT_KEY, ws, (v) => pruneKept(v, now)).catch(() => {});
 const waits = waitsNow(tied, s, now);
 return waits ? { waits } : {};
}
/** A page the person reached for during a block, or (`opened`) one they have opened after all. Only while a block is on. */
async function sitesKeep(i: Input, c: WorkerCtx) {
 onlyBrowser(c, false); guard(i,c);
 const ws = c.context.workspace, now = Date.now();
 if (i.opened === true) {
  if (typeof i.id === "string") { const id = i.id; await changeKey(c, KEPT_KEY, ws, (v) => { const l = parseKept(v, now), n = withoutKept(l, id); return n === l ? v : packKept(n, v, now); }); }
  return { kept: false };
 }
 const page = keptFrom(i, now);
 if (!page) throw Object.assign(new Error("That is not a page Focus can keep."), { code: "invalid_input" });
 const s = await get<Session>(c,"focus.session");
 if (s?.status !== "active") return { kept: false };
 await changeKey(c, KEPT_KEY, ws, (v) => { const l = parseKept(v, now), n = withKept(l, page); return n === l ? v : packKept(n, v, now); });
 return { kept: true };
}

/** The board task a block is for, with the board it is on. Anything that is not a task id is left out, and the block starts all the same. */
function linkedTask(i: Input, c: WorkerCtx): Pick<Session, "linkedTaskId" | "linkedPlace"> {
  const linkedTaskId = taskIdOf(i.linkedTaskId), linkedPlace = placeOf(c.context);
  return linkedTaskId ? { linkedTaskId, ...(linkedPlace ? { linkedPlace } : {}) } : {};
}

async function begin(i: Input, c: WorkerCtx) { guard(i,c); const target = { ...i, expectedWorkspace: c.context.workspace }; const minutes=i.minutes === undefined ? 25 : i.minutes; if(typeof minutes !== "number" || !Number.isInteger(minutes) || minutes<BLOCK_MIN || minutes>BLOCK_MAX) throw Object.assign(new Error(`Minutes must be between ${BLOCK_MIN} and ${BLOCK_MAX}`), { code: "invalid_input" }); const current=await status(c); if(current.status !== "idle") throw Object.assign(new Error(current.status === "paused" ? "A focus block is paused. Resume it or finish it first." : "A focus block is already active"),{code:"conflict"}); const now=Date.now(), category=typeof i.category === "string" ? cleanTitle(i.category) : ""; const session:Session={title:typeof i.title === "string" ? cleanTitle(i.title) : "", ...(typeof i.linkedHourId === "string" && i.linkedHourId ? {linkedHourId:i.linkedHourId}:{}), ...linkedTask(i,c), ...(typeof i.linkedNoteId === "string" && i.linkedNoteId ? {linkedNoteId:i.linkedNoteId}:{}), ...(category ? {category}:{}),startedAt:new Date(now).toISOString(),endsAt:new Date(now+minutes*60000).toISOString(),durationMin:minutes,status:"active",...(unattended(c)?{unattended:true as const}:{})}; await replaceSession(c,target,current.session,session,"A focus block is already active"); await keepOrigin(c,i,session); if(current.break) await endBreak(c,undefined,true).catch(()=>{}); await arm(c,session); await showBlock(c,{state:"running",endsAt:now+minutes*60000,durationMin:minutes,fresh:true}); await togetherAnswered(c,storeOf(c),now); return {session, undo: undoStart(session, c.context.workspace)}; }
/** The times to focus together, kept for the workspace in front (togetherStart.ts). */
const storeOf = (c: WorkerCtx) => ({ get: (key: string) => get<unknown>(c, key), set: (key: string, value: unknown) => set(c, key, value, {}) });
async function due(c: WorkerCtx) {
  const { session: s } = await settle(c);
  return togetherDue(c, storeOf(c), { busy: s?.status === "active" || s?.status === "paused", began: s ? Date.parse(s.startedAt) : null }, Date.now());
}
/** Start on the island: a block of the person's own that ends when everyone's does, as Start on Focus's own line does. */
async function startTogether(i: Input, c: WorkerCtx) {
  guard(i,c);
  const now = Date.now(), t = await timeToStart(storeOf(c), i.start, now);
  if (!t) throw Object.assign(new Error("That time is nearly over, or was called off."), { code: "conflict" });
  return begin({ title: t.words || "Focus together", minutes: minutesLeft(t, now), ...(i.expectedWorkspace === undefined ? {} : { expectedWorkspace: i.expectedWorkspace }) }, c);
}

export default defineWorker<Actions>({
 async "focus.session.start.v1"(i,c) { return begin(i,c); },
 async "focus.session.status.v1"(_i,c) { return withOrigin(c, await status(c)); },
 async "focus.session.pause.v1"(i,c) { return update(i,c,"pause"); },
 async "focus.session.resume.v1"(i,c) { return update(i,c,"resume"); },
 async "focus.session.complete.v1"(i,c) { return update(i,c,"complete"); },
 async "focus.session.cancel.v1"(i,c) { return update(i,c,"cancel"); },
 async "focus.session.restore.v1"(i,c) { return restore(i,c); },
 async "focus.session.extend.v1"(i,c) { return extend(i,c); },
 async "focus.session.rename.v1"(i,c) { return rename(i,c); },
 async "focus.session.alarm.v1"(i,c) { return alarm(i,c); },
 async "focus.together.times.v1"(i,c) { guard(i,c); return tellTimes(c, storeOf(c), i.times, typeof i.place === "string" ? i.place : "", Date.now()); },
 async "focus.together.due.v1"(_i,c) { return due(c); },
 async "focus.together.start.v1"(i,c) { return startTogether(i,c); },
 async "focus.session.digest.v1"(i,c) { const r=await digest(i,c), from=await origins(c); return {...r,recent:r.recent.map(d=>{ const o=from.get(d.id); return o ? {...d,from:o} : d; })}; },
 async "focus.digest.list.v1"(i,c) { return digestList(i,c); },
 async "focus.task.time.v1"(i,c) {
   if (!mayAskTaskTime(c.actor, c.task)) throw Object.assign(new Error("Only Board can ask how long you focused on a task."), { code: "forbidden" });
   guard(i,c); await settle(c);
   return taskTime(await digests(c), i.task);
 },
 async "focus.presets.list.v1"(_i,c) { const kept=await get<unknown>(c,PRESETS_KEY); return {presets:Array.isArray(kept) ? kept : defaults}; },
 async "focus.presets.save.v1"(i,c) {
   if (!validPresets(i.presets)) throw Object.assign(new Error(`Invalid presets: each one needs a title and whole minutes from ${BLOCK_MIN} to ${BLOCK_MAX}.`), { code: "invalid_input" });
   if (i.expectedPresets === undefined) {
     const kept = await get<unknown>(c,PRESETS_KEY);
     if (kept !== undefined && !Array.isArray(kept)) throw Object.assign(new Error("Your presets could not be read. Nothing was changed, and what was kept is still there. An update of Focus, or a backup, may bring them back."), { code: "conflict" });
     await set(c,PRESETS_KEY,i.presets,i);
   } else {
     const reviewed = i.expectedPresets;
     if (!validPresets(reviewed)) throw Object.assign(new Error("Invalid reviewed presets"), { code: "invalid_input" });
     guard(i,c);
     const stored = await get<Preset[]>(c,PRESETS_KEY);
     const current = stored ?? defaults;
     if (!validPresets(current) || current.length !== reviewed.length ||
         current.some((preset,index) => preset.title !== reviewed[index]?.title || preset.minutes !== reviewed[index]?.minutes)) {
       throw presetConflict();
     }
     const result = await c.cap<{ swapped?: boolean }>("storage.kv", "compareExchange", {
       key: PRESETS_KEY,
       expected: stored == null ? { present: false } : { present: true, value: stored },
       replacement: { present: true, value: i.presets },
       expectedWorkspace: c.context.workspace,
     }).catch(e => {
       if (e instanceof Error && /Unknown capability op storage\.kv\/compareExchange/i.test(e.message)) throw new Error("Update Mini before saving reviewed presets.");
       throw e;
     });
     if (result?.swapped !== true) throw presetConflict();
   }
   return { presets: i.presets };
 },
 async "focus.widget.active.v1"(i,c) {
   const [s,presets,log]=await Promise.all([status(c,false),get<unknown>(c,PRESETS_KEY),digests(c)]), today=dayKey(Date.now());
   const days=lastDays(log.map(d=>({at:Date.parse(d.completedAt),minutes:d.focusedMin})),Date.now(),minutesText);
   return {
     ...focusWidget({
       status:s.status === "active" || s.status === "paused" ? s.status : "idle", remainingSeconds:s.remainingSeconds, ...(s.status === "active" && s.session ? {endsAt:Date.parse(s.session.endsAt)} : {}), plannedMin:s.session?.durationMin ?? 0,
       todayMinutes:log.reduce((n,d)=>dayKey(Date.parse(d.completedAt)) === today ? n+d.focusedMin : n,0), ...(days ? {days} : {}),
       presets:validPresets(presets) ? presets : defaults, workspace:c.context.workspace, start:startChoice(i,BLOCK_MIN,BLOCK_MAX),
     }),
     ...(s.lastDigest?{lastDigest:s.lastDigest}:{}),
   };
 },
 // What "Choose what it shows…" offers for it. What blocks were about is the person's own: nobody else is told.
 async "focus.widget.lengths.v1"(i,c) { const presets=await get<unknown>(c,PRESETS_KEY); return {choices:lengthChoices(validPresets(presets) ? presets : defaults, startChoice(i,BLOCK_MIN,BLOCK_MAX).minutes)}; },
 async "focus.widget.abouts.v1"(i,c) { return {choices:c.actor.kind === "user" && !c.task ? aboutChoices((await digests(c)).map(d=>d.title), startChoice(i,BLOCK_MIN,BLOCK_MAX).about) : []}; },
 // What the block is about is private: only the person reads it here, as in the widget.
 async "focus.launcher.timer.v1"(_i,c) { const [s,presets]=await Promise.all([status(c,false),get<unknown>(c,PRESETS_KEY)]); const person=c.actor.kind === "user" && !c.task; return focusScreen({status:s.status === "active" || s.status === "paused" ? s.status : "idle",title:person ? s.session?.title ?? "" : "",minutesLeft:Math.ceil(s.remainingSeconds/60),plannedMinutes:s.session?.durationMin ?? 0,todayCount:s.todayCount},validPresets(presets) ? presets : defaults); },
 async "focus.sites.now.v1"(i,c) { return sitesNow(i,c); },
 async "focus.sites.keep.v1"(i,c) { return sitesKeep(i,c); },
 async "focus.break.start.v1"(i,c) { guard(i,c); if((await status(c)).status !== "idle") throw Object.assign(new Error("A focus block is on. Finish it before you take a break."),{code:"conflict"}); return startBreak(c,i.minutes === undefined ? 5 : i.minutes); },
 async "focus.break.end.v1"(i,c) { guard(i,c); return endBreak(c); },
});
