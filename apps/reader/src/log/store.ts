// Where the reading log is kept: the Reader's own storage on this device, one key a month and one for what the person chose.
import type { PlacesKv } from "../place";
import { swapped } from "../library/model";
import type { Kv } from "../library/store";
import { EMPTY_MONTH, logPrefix, logSettingsKey, readLogSettings, readMonth, type Log, type LogSettings, type Month } from "./model";

const monthKey = (workspace: string, month: string): string => logPrefix(workspace) + month;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export async function loadLog(kv: Kv, workspace: string): Promise<Log> {
  const prefix = logPrefix(workspace);
  let rows: { key: string; value: unknown }[] | undefined;
  if (kv.getPrefix) try { rows = await kv.getPrefix(prefix, 600, workspace); } catch (e) { if (!/operation|unknown capability/i.test(String((e as Error)?.message))) throw e; }
  rows ??= await Promise.all((await kv.list(prefix, workspace)).map(async (key) => ({ key, value: await kv.get(key, workspace) })));
  return new Map(rows.flatMap(({ key, value }) => { const month = key.slice(prefix.length); return MONTH.test(month) ? [[month, readMonth(value)] as const] : []; }));
}
export const changeMonth = (kv: Kv, workspace: string, month: string, change: (m: Month) => Month): Promise<Month> => swapped(kv as PlacesKv, monthKey(workspace, month), workspace, readMonth, change);
export const loadLogSettings = async (kv: Kv, workspace: string): Promise<LogSettings> => readLogSettings(await kv.get(logSettingsKey(workspace), workspace));
export const saveLogSettings = (kv: Kv, workspace: string, s: LogSettings): Promise<void> => kv.set(logSettingsKey(workspace), s, workspace);
/** Everything that was logged goes. What it held is answered, for Undo. */
export async function clearLog(kv: Kv, workspace: string): Promise<Log> {
  const was = await loadLog(kv, workspace);
  await Promise.all([...was.keys()].map((m) => kv.delete(monthKey(workspace, m), workspace)));
  return was;
}
/** Undo of `clearLog`. What was read since stays: a month that has begun again is joined with what it held. */
export async function putLogBack(kv: Kv, workspace: string, was: Log): Promise<void> {
  await Promise.all([...was].map(([month, m]) => changeMonth(kv, workspace, month, (now) => (now === EMPTY_MONTH || (!Object.keys(now.days).length && !now.done.length) ? m : {
    days: Object.fromEntries([...new Set([...Object.keys(m.days), ...Object.keys(now.days)])].map((d) => [d, [...(m.days[d] ?? []), ...(now.days[d] ?? [])]])), done: [...now.done, ...m.done],
  }))));
}
