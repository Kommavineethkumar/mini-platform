// "Keep it up to date": the table of a watched page on its way to the CSV file that follows it (docs/design/page-tables.md). After each
// check Tables gets the whole table and compares by itself; here is only which file it is, how it went the last time, and that the
// person is told once when it cannot go on without them. Nothing is asked of Tables but what it answers to that.
import type { PageTable } from "../../core/pageTables";
import { cut } from "../core/page";
import type { Check, Watch } from "../core/types";
import { stamp, zoneNow } from "../log/core";
import type { LogCtx } from "../log/log";
import { changeWatches, get, type StoreCtx } from "../store";
import { readsOtherwise, refOf, type TableRef } from "./ref";

/** What Tables said of the last update: rows with changed cells, new ones, those that are gone or back, and cells left as the person wrote them. */
export interface TableSaid { changed: number; added: number; gone: number; back: number; kept: number }
export interface TableHeld { words: string; /** It goes on by itself. */ wait: boolean; /** The person can say that the page is right as it is now. */ anyway?: true; /** The file is not where it was: the person can say where it is. */ lost?: true; since: number; told?: true }
/** The link, as the Browser keeps it. The rows, the columns and the person's words are Tables'. */
export interface TableLink { v: 1; path: string; key: string[]; since: number; /** All times of one file are in the time zone it began in. */ zone: string; at?: number; changedAt?: number; said?: TableSaid; held?: TableHeld }
/** `differs`: the site shows the person something else than it shows Mini, which is signed in nowhere. */
export interface StartedTable { path: string; key?: string[]; had?: true; differs?: true; why?: string; words?: string }

export const TABLE_KV = (id: string): string => `browser.watch.table.${id}`;
const SEND_MS = 30_000, TRIES = 8;

export const fileName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
export const tableWords = (t: Pick<TableRef, "name">): string => `Keeps the table “${cut(t.name.replace(/[“”]/g, '"'), 60)}” up to date in Tables.`;
const sound = (l: TableLink | undefined): TableLink | null => (l?.v === 1 && typeof l.path === "string" && l.path ? { ...l, key: Array.isArray(l.key) ? l.key.map(String) : [], zone: typeof l.zone === "string" ? l.zone : "UTC" } : null);
export const tableOf = async (ctx: StoreCtx, id: string): Promise<TableLink | null> => sound(await get<TableLink>(ctx, TABLE_KV(id)));

/** Change the link, again from the start when another check changed it first. Null: there is none any more, and none is made. */
async function change(ctx: StoreCtx, id: string, plan: (l: TableLink) => TableLink): Promise<TableLink | null> {
  const key = TABLE_KV(id);
  for (let i = 0; i < TRIES; i++) {
    const raw = await get<TableLink>(ctx, key), was = sound(raw);
    if (!was) return null;
    const next = plan(was);
    if (next === was) return was;
    if ((await ctx.cap("storage.kv", "compareExchangeMany", { checks: { [key]: { present: true, value: raw } }, entries: { [key]: next } }))?.swapped) return next;
  }
  throw new Error("This table kept changing. Try again.");
}

const payload = (t: PageTable) => ({ columns: t.columns, header: t.header, rows: t.rows, ...(t.cut.rows || t.total !== undefined ? { part: true } : {}) });
async function ask<T>(ctx: LogCtx, action: string, input: Record<string, unknown>): Promise<T> {
  if (!ctx.invoke) throw Object.assign(new Error("not in Mini"), { code: "not_found" });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(Object.assign(new Error("late"), { code: "timeout" })), SEND_MS); });
  try { return (await Promise.race([ctx.invoke(action, input), late])) as T; } finally { clearTimeout(timer); }
}
/** What a call that failed means for the person. */
function refused(e: unknown): Pick<TableHeld, "words" | "wait"> {
  const code = String((e as { code?: unknown } | null)?.code ?? "");
  if (code === "not_found" || code === "app_disabled") return { words: "Tables is not in Mini right now. Add it from the Library, and the table goes on.", wait: false };
  if (code === "forbidden" || code === "denied_by_rule") return { words: "Tables did not let Mini bring the table up to date.", wait: false };
  return { words: "Tables did not answer. Mini tries again at the next check.", wait: true };
}

/**
 * Makes the file with the page's table in it and begins to keep it. `take`: which of its columns, all when it is empty. With no `table`
 * only a link that is there already is answered, or null.
 */
export async function startTable(ctx: LogCtx, watch: Watch, table: PageTable | null, take: unknown): Promise<StartedTable | null> {
  const had = await tableOf(ctx, watch.id);
  if (had) return { path: had.path, key: had.key, had: true };
  if (!table) return null;
  const now = Date.now(), zone = zoneNow(), cols = Array.isArray(take) ? take.filter((c): c is number => Number.isInteger(c) && c >= 0 && c < table.columns.length) : [];
  try {
    const r = await ask<{ path?: unknown; key?: unknown; why?: unknown; words?: unknown }>(ctx, "tables.page.start.v1", { id: watch.id, url: watch.url, title: watch.title, name: table.name, when: stamp(now, zone), table: payload(table), ...(cols.length ? { take: cols } : {}) });
    if (typeof r?.path !== "string" || !r.path) return { path: "", ...(r?.why ? { why: String(r.why) } : {}), words: String(r?.words ?? "Tables could not make it. Try again.") };
    const key = Array.isArray(r.key) ? r.key.map(String) : [];
    await ctx.cap("storage.kv", "set", { key: TABLE_KV(watch.id), value: { v: 1, path: r.path, key, since: now, zone, at: now } satisfies TableLink });
    return { path: r.path, key, ...(watch.table && readsOtherwise(table, watch.table) ? { differs: true as const } : {}) };
  } catch (e) { return { path: "", words: refused(e).words.replace("Mini tries again at the next check.", "Try again.").replace(", and the table goes on", " first") }; }
}

interface Answer extends Partial<TableSaid> { path?: unknown; at?: unknown; why?: unknown; words?: unknown; wait?: unknown; anyway?: unknown }
const count = (v: unknown): number => (typeof v === "number" && v > 0 ? v : 0);
/** What Tables answered, kept. `here`: the person reads it on the screen now. */
async function heard(ctx: LogCtx, id: string, r: Answer, here: boolean): Promise<TableLink | null> {
  const now = Date.now();
  return change(ctx, id, (l) => {
    const { held: was, ...rest } = l;
    if (r.why) {
      const words = String(r.words ?? "The table could not be brought up to date."), wait = r.wait === true, same = was?.words === words;
      return { ...rest, ...(typeof r.path === "string" && r.path ? { path: r.path } : {}), held: { words, wait, ...(r.anyway === true ? { anyway: true as const } : {}), ...(r.why === "gone" ? { lost: true as const } : {}), since: same ? was.since : now, ...((same && was.told) || (here && !wait) ? { told: true as const } : {}) } };
    }
    const said: TableSaid = { changed: count(r.changed), added: count(r.added), gone: count(r.gone), back: count(r.back), kept: count(r.kept) }, news = Object.values(said).some(Boolean);
    return { ...rest, path: typeof r.path === "string" && r.path ? r.path : rest.path, at: now, ...(news ? { said, changedAt: now } : {}) };
  });
}
const stuck = (l: TableLink | null): boolean => !!l?.held && !l.held.wait && !l.held.told;

/**
 * After every check of a watch with a table: Tables gets what the page has now. A page that could not be read brings nothing, but what
 * waited for the file is tried again. Never throws. True: the person is to be told (`tellTables`).
 */
export async function tableCheck(ctx: LogCtx, watch: Watch, check: Check, table: PageTable | undefined): Promise<boolean> {
  try {
    const link = await tableOf(ctx, watch.id), read = check.result !== "failed" && check.result !== "again" && !!table;
    if (!link || (!read && !link.held?.wait)) return false;
    let r: Answer;
    try { r = await ask<Answer>(ctx, "tables.page.update.v1", { id: watch.id, ...(read && table ? { table: payload(table), when: stamp(check.at, link.zone) } : {}) }); } catch (e) { r = { why: "failed", ...refused(e) }; }
    // The person stopped it in Tables: then nothing is left to look at the page for.
    if (r.why === "stopped" && r.path) { await changeWatches(ctx, (watches) => ({ watches: watches.filter((w) => w.id !== watch.id), result: true, drop: [watch.id] })); await ctx.cap("storage.kv", "delete", { key: TABLE_KV(watch.id) }); return false; }
    if (r.why === "none") return false;
    const now = await heard(ctx, watch.id, r, false);
    // Other columns that the person took over are the ones to find it by from now on.
    if (!r.why && table && watch.table && table.columns.join("\n") !== watch.table.columns.join("\n")) await changeWatches(ctx, (watches) => ({ watches: watches.map((w) => (w.id === watch.id && w.table ? { ...w, table: refOf(table, w.table.at) } : w)), result: true }));
    return stuck(now);
  } catch (e) { ctx.log?.("page watch: a table failed", String((e as { code?: string })?.code ?? "error")); return false; }
}

/** The person saw why it is paused and wants the page as it is now, or tries once more. */
export async function goOn(ctx: LogCtx, id: string, anyway: boolean): Promise<TableLink | null> {
  let r: Answer;
  try { r = await ask<Answer>(ctx, "tables.page.update.v1", { id, ...(anyway ? { anyway } : {}) }); } catch (e) { r = { why: "failed", ...refused(e) }; }
  return r.why === "none" ? tableOf(ctx, id) : heard(ctx, id, r, true);
}

/** The person moved or renamed the file and says where it is. Words: why it can't be that one, and then nothing is changed. */
export async function pointAt(ctx: LogCtx, id: string, file: string): Promise<TableLink | string | null> {
  let r: Answer;
  try { r = await ask<Answer>(ctx, "tables.page.update.v1", { id, file }); } catch (e) { return refused(e).words.replace("Mini tries again at the next check.", "Try again."); }
  return r.why && !r.path ? String(r.words ?? "That file could not be used. Choose another.") : heard(ctx, id, r, true);
}

/** The watch is gone: the file stays, the person's, and no longer follows the page. */
export async function forgetTable(ctx: LogCtx, id: string): Promise<void> {
  if (!(await tableOf(ctx, id).catch(() => null))) return;
  await ask(ctx, "tables.page.stop.v1", { id }).catch(() => {});
  await ctx.cap("storage.kv", "delete", { key: TABLE_KV(id) }).catch(() => {});
}
/** Undo of a removal, before the watch itself is put back. */
export async function putTableBack(ctx: LogCtx, id: string, was: TableLink): Promise<void> {
  await ask(ctx, "tables.page.stop.v1", { id, back: true }).catch(() => {});
  await ctx.cap("storage.kv", "set", { key: TABLE_KV(id), value: was });
}

/** Tells of the tables that cannot go on without the person: each once, all of them in one notice, and never in quiet hours (as `tellLogs`). */
export async function tellTables(ctx: LogCtx, watches: readonly Watch[], silentUntil: () => Promise<number | null>): Promise<number | null> {
  const some = watches.filter((w) => w.table);
  if (!some.length) return null;
  const links = await Promise.all(some.map(async (watch) => ({ watch, link: await tableOf(ctx, watch.id) }))), waiting = links.filter((x) => stuck(x.link));
  if (!waiting.length) return null;
  const silent = await silentUntil();
  if (silent !== null) return silent;
  const told = (l: TableLink, on: boolean): TableLink => { if (!l.held) return l; const { told: _t, ...held } = l.held; return { ...l, held: on ? { ...held, told: true } : held }; };
  const mine: { watch: Watch; link: TableLink }[] = [];
  for (const { watch } of waiting) {
    let got = false;
    const link = await change(ctx, watch.id, (l) => { got = stuck(l); return got ? told(l, true) : l; });
    if (got && link) mine.push({ watch, link });
  }
  const [first] = mine;
  if (!first) return null;
  const name = (m: { link: TableLink }) => cut(fileName(m.link.path), 40);
  const text = mine.length === 1 ? `${name(first)} is paused. ${first.link.held?.words ?? ""}` : `${mine.length} tables that follow a web page are paused: ${mine.slice(0, 3).map(name).join(", ")}${mine.length > 3 ? " and more" : ""}. Open one to see why.`;
  try {
    await ctx.cap("notify", "toast", { text, action: "Open", view: { appId: "dev.mini.browser", viewId: "main", params: mine.length === 1 ? { url: first.watch.url } : {} }, deliver: true });
  } catch { for (const m of mine) await change(ctx, m.watch.id, (l) => told(l, false)); } // the next look tells
  return null;
}
