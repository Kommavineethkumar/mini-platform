// A log's life: set up by the person's press, given a row by the watcher after a check, and sent to Tables or Notes. The row is kept in
// one write before it is sent and leaves only once the other app said that it has it, so a crash, a file that is open elsewhere or an
// app that is missing costs no row. A row that is sent again carries `once`: the other app leaves out what is there already.
import { cut } from "../core/page";
import { type StoreCtx, get, readMemory } from "../store";
import type { TellCtx } from "../tell";
import type { Check, Watch } from "../core/types";
import { BATCH, cellsOf, COLUMNS, emptyState, held, heldWords, isValue, lineOf, logName, type LogPlace, type LogRow, type LogState, type LogWhen, noteStart, type PageLog, placeName, rowValue, withCheck, wrote, zoneNow } from "./core";

export type LogCtx = TellCtx & StoreCtx;
export const LOG_KV = { log: (id: string) => `browser.watch.log.${id}`, state: (id: string) => `browser.watch.logged.${id}`, states: "browser.watch.logged." } as const;
const TRIES = 8, SEND_MS = 15_000;

export async function readLog(ctx: StoreCtx, id: string): Promise<PageLog | null> {
  const l = await get<PageLog>(ctx, LOG_KV.log(id)), to = l?.to as LogPlace | undefined;
  const sound = to?.kind === "table" ? typeof to.path === "string" && !!to.path : to?.kind === "note" && typeof to.id === "string";
  return l && to && sound ? { v: 1, to, when: l.when === "every" ? "every" : "changes", since: Number(l.since) || 0, zone: typeof l.zone === "string" ? l.zone : "UTC" } : null;
}
const soundState = (s: LogState | undefined): LogState => (s && Array.isArray(s.waiting) ? { ...s, written: Number(s.written) || 0 } : emptyState());
export const readState = async (ctx: StoreCtx, id: string): Promise<LogState> => soundState(await get<LogState>(ctx, LOG_KV.state(id)));

/** Change what is kept of a log, again from the start when another check changed it first. */
async function change(ctx: StoreCtx, id: string, plan: (s: LogState) => LogState): Promise<LogState> {
  const key = LOG_KV.state(id);
  for (let i = 0; i < TRIES; i++) {
    const raw = await get<LogState>(ctx, key), was = soundState(raw), next = plan(was);
    if (next === was) return was;
    if ((await ctx.cap("storage.kv", "compareExchangeMany", { checks: { [key]: raw === undefined ? { present: false } : { present: true, value: raw } }, entries: { [key]: next } }))?.swapped) return next;
  }
  throw new Error("This log kept changing. Try again.");
}

// ------------------------------------------------------------------ sending

interface Sent { ok: boolean; words: string; wait: boolean }
const ok: Sent = { ok: true, words: "", wait: false };
const APP = { table: "Tables", note: "Notes" } as const;

/** What an app's refusal means for the person. Its own sentence is used where it is one. */
function refused(to: LogPlace, e: unknown): Sent {
  const code = String((e as { code?: unknown } | null)?.code ?? ""), said = String((e as { message?: unknown } | null)?.message ?? ""), app = APP[to.kind], no = (words: string, wait = false): Sent => ({ ok: false, words, wait });
  if (/^No note with id/.test(said)) return no(`${placeName(to)} is not in Notes any more.`);
  if (/in Trash/.test(said)) return no(`${placeName(to)} is in Trash. Restore it, or choose another place.`);
  if (/too long/i.test(said) && to.kind === "note") return no(`${placeName(to)} is full. Choose a new note to go on in.`);
  if (code === "not_found" || code === "app_disabled") return no(`${app} is not in Mini right now. Add it from the Library, or choose another place.`);
  if (code === "forbidden" || code === "denied_by_rule") return no(`${app} did not let Mini add to ${placeName(to)}.`);
  return no(`${app} did not answer. Mini tries again at the next check.`, true);
}

async function send(ctx: LogCtx, watch: Pick<Watch, "url">, log: PageLog, rows: readonly LogRow[]): Promise<Sent> {
  const { to, zone } = log;
  if (!ctx.invoke) return refused(to, null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(Object.assign(new Error("late"), { code: "timeout" })), SEND_MS); });
  try {
    if (to.kind === "note") {
      await Promise.race([ctx.invoke("notes.append.v1", { id: to.id, text: rows.map((r) => lineOf(r, zone)).join("\n"), ...(to.heading ? { heading: to.heading } : {}), once: true }), late]);
      return ok;
    }
    const r = (await Promise.race([ctx.invoke("tables.append.v1", { path: to.path, columns: [...COLUMNS], rows: rows.map((x) => cellsOf(x, zone, watch.url)), once: true }), late])) as { why?: unknown; words?: unknown; wait?: unknown } | null;
    return r?.why ? { ok: false, words: String(r.words ?? `${placeName(to)} could not be written to.`), wait: r.wait === true } : ok;
  } catch (e) { return refused(to, e); } finally { clearTimeout(timer); }
}

/** This log cannot go on without the person, and they were not told yet. */
const stuck = (s: LogState): boolean => !!s.problem && !s.problem.wait && !s.problem.told;
const setTold = (s: LogState, told: boolean): LogState => { if (!s.problem) return s; const { told: _t, ...problem } = s.problem; return { ...s, problem: told ? { ...problem, told: true } : problem }; };

/** Sends what waits. What stands in the way is kept, and told by `tellLogs`. `here`: the person pressed for this and reads the answer on screen. */
export async function sendWaiting(ctx: LogCtx, watch: Pick<Watch, "id" | "url" | "title">, log: PageLog, here = false): Promise<LogState> {
  let s = await readState(ctx, watch.id);
  while (s.waiting.length) {
    const rows = s.waiting.slice(0, BATCH), r = await send(ctx, watch, log, rows);
    if (r.ok) { s = await change(ctx, watch.id, (now) => wrote(now, rows)); continue; }
    s = await change(ctx, watch.id, (now) => { const next = held(now, r.words, r.wait, Date.now()); return here && !r.wait ? setTold(next, true) : next; });
    break;
  }
  return s;
}

/**
 * Tells of the logs that cannot go on without the person: each once, all of them in one notice. `silentUntil` says when quiet hours or
 * Do Not Disturb end. Until then nothing is sent, and that time is answered: what still stands in the way then is told then.
 */
export async function tellLogs(ctx: LogCtx, watches: readonly Watch[], silentUntil: () => Promise<number | null>): Promise<number | null> {
  if (!watches.length) return null;
  const { values } = (await ctx.cap("storage.kv", "getMany", { keys: watches.map((w) => LOG_KV.state(w.id)) })) as { values: Record<string, LogState | undefined> };
  const waiting = watches.filter((w) => stuck(soundState(values[LOG_KV.state(w.id)])));
  if (!waiting.length) return null;
  const silent = await silentUntil();
  if (silent !== null) return silent;
  // Kept as told first, and only by the run that gets to it, so two runs at once never say it twice.
  const mine: { watch: Watch; words: string }[] = [];
  for (const watch of waiting) {
    const log = await readLog(ctx, watch.id);
    if (!log) continue;
    let got = false;
    const s = await change(ctx, watch.id, (now) => { got = stuck(now); return got ? setTold(now, true) : now; });
    if (got) mine.push({ watch, words: heldWords(log, s) });
  }
  const [first] = mine;
  if (!first) return null;
  const text = mine.length === 1 ? `The log of ${logName(first.watch)} waits. ${first.words}` : `${mine.length} logs of pages you watch cannot go on: ${mine.slice(0, 3).map((m) => cut(logName(m.watch), 30)).join(", ")}${mine.length > 3 ? " and more" : ""}. Open one to see why.`;
  try {
    await ctx.cap("notify", "toast", { text, action: "Open", view: { appId: "dev.mini.browser", viewId: "main", params: mine.length === 1 ? { url: first.watch.url } : {} }, deliver: true });
  } catch { for (const m of mine) await change(ctx, m.watch.id, (now) => setTold(now, false)); } // the next look tells
  return null;
}

// ------------------------------------------------------------------ the watcher's side

/** After every check of a watch: a row for it when it is worth one, and another try for those that wait. Never throws. True: the person is to be told (`tellLogs`). */
export async function logCheck(ctx: LogCtx, watch: Watch, check: Check): Promise<boolean> {
  try {
    const log = await readLog(ctx, watch.id);
    if (!log) return false;
    const lines = check.result === "failed" || check.result === "again" ? undefined : (await readMemory(ctx, watch.id))?.lines;
    const s = await change(ctx, watch.id, (now) => withCheck(now, log.when, check.at, rowValue(watch, check, lines, log.when), check.result === "match" && !isValue(lines)));
    return s.waiting.length > 0 && stuck(await sendWaiting(ctx, watch, log));
  } catch (e) { ctx.log?.("page watch: a log failed", String((e as { code?: string })?.code ?? "error")); return false; }
}
/** The watch is gone: so is what was kept for its log. The table or the note stays as it is, the person's. */
export const forgetLog = async (ctx: StoreCtx, id: string): Promise<void> => { for (const key of [LOG_KV.log(id), LOG_KV.state(id)]) await ctx.cap("storage.kv", "delete", { key }).catch(() => {}); };

// ------------------------------------------------------------------ the person's side

/** Where a log is to go: something new, named after the page, or something they have. */
export type LogChoice = { kind: "table" | "note"; new: true } | { kind: "table"; path: string } | { kind: "note"; id: string; title: string };
export interface LogView { log: PageLog; state: LogState }

export async function logOf(ctx: LogCtx, id: string): Promise<LogView | null> {
  const log = await readLog(ctx, id);
  return log && { log, state: await readState(ctx, id) };
}

/** The code of an error where a table cannot be made because the workspace has no folder. The screen then offers to set one up. */
export const NO_FOLDER = "no_workspace_folder";

async function placeOf(ctx: LogCtx, watch: Watch, choice: LogChoice): Promise<LogPlace> {
  if (!ctx.invoke) throw new Error("A log can only be kept inside Mini.");
  if (!("new" in choice)) return choice.kind === "table" ? { kind: "table", path: choice.path } : { kind: "note", id: choice.id, title: choice.title, heading: logName(watch) };
  try {
    if (choice.kind === "note") {
      const made = (await ctx.invoke("notes.create.v1", { text: noteStart(watch), kind: "note" })) as { id?: unknown } | null;
      if (typeof made?.id === "string") return { kind: "note", id: made.id, title: logName(watch) };
    } else {
      const made = (await ctx.invoke("tables.create.v1", { name: logName(watch), columns: [...COLUMNS] })) as { path?: unknown; words?: unknown; why?: unknown } | null;
      if (typeof made?.path === "string" && made.path) return { kind: "table", path: made.path };
      if (made?.words) throw Object.assign(new Error(String(made.words)), { said: true, ...(made.why === "noFolder" ? { code: NO_FOLDER } : {}) });
    }
  } catch (e) {
    if ((e as { said?: boolean }).said) throw e;
    throw new Error((e as { code?: unknown })?.code === "not_found" ? `${APP[choice.kind]} is not in Mini right now. Add it from the Library first.` : `${APP[choice.kind]} could not make it. Try again.`);
  }
  throw new Error(`${APP[choice.kind]} could not make it. Try again.`);
}

/**
 * Start a log, or go on with it in another place: rows that wait go there. A watch that was to tell once goes on from now, or its log
 * would end with its first row. Throws in words for the person.
 */
export async function keepLog(ctx: LogCtx, watch: Watch, choice: LogChoice, when?: LogWhen): Promise<LogView> {
  const was = await readLog(ctx, watch.id), to = await placeOf(ctx, watch, choice);
  const log: PageLog = { v: 1, to, when: when ?? was?.when ?? "changes", since: was?.since ?? Date.now(), zone: was?.zone ?? zoneNow() };
  await ctx.cap("storage.kv", "set", { key: LOG_KV.log(watch.id), value: log });
  // What the page says now is the first row, where that is a value and not a whole page.
  const memory = watch.met === undefined ? undefined : await readMemory(ctx, watch.id).catch(() => undefined);
  const now = memory && !was ? rowValue(watch, { at: memory.at, result: "first", ms: 0 }, memory.lines, "changes") : null;
  await change(ctx, watch.id, (s) => { const { problem: _p, missed: _m, ...rest } = s, first = withCheck(rest, "changes", memory?.at ?? 0, now); return was ? { ...first, written: 0, lastAt: undefined } : first; });
  if (watch.once) await ctx.invoke?.("browser.watch.edit.v1", { id: watch.id, once: false }).catch(() => {});
  return { log, state: await sendWaiting(ctx, watch, log, true) };
}
export async function setWhen(ctx: LogCtx, id: string, when: LogWhen): Promise<void> {
  const log = await readLog(ctx, id);
  if (log && log.when !== when) await ctx.cap("storage.kv", "set", { key: LOG_KV.log(id), value: { ...log, when } satisfies PageLog });
}
/** Stop: what waits is sent once more, then nothing of the log is kept here. What was written stays where it is. */
export async function stopLog(ctx: LogCtx, watch: Watch): Promise<void> {
  const log = await readLog(ctx, watch.id);
  if (log) await sendWaiting(ctx, watch, log).catch(() => {});
  await forgetLog(ctx, watch.id);
}

/** Undo of a removal: the log as it was, with the rows that wait. Before the watch itself, so that no check writes in between. */
export async function putLogBack(ctx: StoreCtx, id: string, was: LogView): Promise<void> {
  await ctx.cap("storage.kv", "set", { key: LOG_KV.state(id), value: was.state });
  await ctx.cap("storage.kv", "set", { key: LOG_KV.log(id), value: was.log });
}

/** The person's own tables, newest first, for the list to choose from. Null: the workspace has no folder. */
export async function tablesToChoose(ctx: LogCtx): Promise<{ path: string; name: string; folder: string }[] | null> {
  const r = (await ctx.invoke?.("tables.files.v1", {})) as { files?: unknown; why?: unknown } | null;
  if (r?.why === "noFolder") return null;
  return Array.isArray(r?.files) ? r.files.filter((f): f is { path: string; name: string; folder: string } => typeof f?.path === "string" && typeof f.name === "string") : [];
}
export async function notesToChoose(ctx: LogCtx, words: string): Promise<{ id: string; title: string }[]> {
  const q = words.trim(), r = (await ctx.invoke?.(q ? "notes.search.v1" : "notes.list.v1", q ? { query: q, limit: 40 } : { limit: 40 })) as { notes?: unknown } | null;
  return Array.isArray(r?.notes) ? r.notes.flatMap((n) => (typeof n?.id === "string" ? [{ id: n.id, title: (typeof n.title === "string" && n.title.trim()) || "Untitled note" }] : [])) : [];
}
