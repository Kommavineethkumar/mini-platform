// The shared records of made apps as cards in Mini's own apps (docs/design/made-app-links.md): what a card on a Canvas board or in a note
// shows, read by Mini's window as the person, from the room the app keeps its records in (`mini.shared.look`, `find`). The app that asks
// gets a name, a kind, how far its work is and a date or two, and never the rest of the record. It hears when a table it asked about was written
// by anyone, so a card shows the change soon after. Loaded with the first question.
import { isArchived } from "@mini/types/archivedRecords";
import type { CollabScope, Context, MiniEvent } from "@mini/types";
import { parseCoreDoc, type CoreEntry } from "@mini/types/coreRoom";
import { type Looked, RECORD_LIMITS, type RecordCard, type RecordChoice, type RecordDate, type RecordRef } from "@mini/types/recordCard";
import { recordKeyOf, recordOfKey, recordsRoom, doneIn, statusFieldOf, type StatusValue } from "@mini/types/recordLinks";
import { homeIn } from "@mini/sdk/joinedRecords";
import { appLine, recordName, tableOf, upper } from "@mini/sdk/madeRecords";
import { allFrames, post, type FrameCtx } from "../frame/bridge";
import { readTeamRoom, roomClosed } from "./coreRooms";
import { eventIn } from "./itemDiscussions";
import { asNow, everyoneMaySee, mayUseRecords, recordsPlace, type SharedTable, sharedTables } from "./madeRecords";
import { appById, eventTaps } from "./store";

type Asker = { id: string; firstParty?: boolean };
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

// ---------------------------------------------------------------- what a card shows

function choicesOf(field: NonNullable<ReturnType<typeof statusFieldOf>>): RecordChoice[] {
  return field.kind === "yesno" ? [{ label: "Not done", value: false, done: false }, { label: "Done", value: true, done: true }]
    : field.options.flatMap((o) => { const label = appLine(o, 60); return label ? [{ label, value: o, done: doneIn(field, o) }] : []; });
}
export function cardOf(t: SharedTable, id: string, value: Record<string, unknown>, mayChange: boolean, all = true): RecordCard {
  const field = statusFieldOf(t.fields), choices = field ? choicesOf(field) : [], said = field && value[field.name];
  const now: StatusValue | null = field?.kind === "yesno" ? said === true : typeof said === "string" && said ? said : null, is = choices.find((c) => c.value === now);
  const dates = t.fields.flatMap((f): RecordDate[] => {
    const v = f.type === "date" || f.type === "datetime" ? value[f.name] : null, m = typeof v === "string" ? /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?/.exec(v) : null;
    return m?.[1] ? [{ label: upper(f.words), day: m[1], ...(m[2] ? { time: m[2] } : {}) }] : [];
  }).slice(0, RECORD_LIMITS.dates);
  return {
    app: t.appId, key: recordKeyOf({ table: t.table, id }), appName: t.app, title: recordName(t, value), kind: upper(t.one), dates, ...(all ? {} : { limited: true as const }),
    ...(field ? { status: { field: field.name, value: now, label: is?.label ?? appLine(now, 60), done: is?.done ?? false, choices: mayChange ? choices : [] } } : {}),
  };
}

// ---------------------------------------------------------------- the rooms

/** Two cards of one table that ask at once share one read. */
const reading = new Map<string, Promise<CoreEntry[]>>();
function rowsOf(scope: CollabScope, t: SharedTable): Promise<CoreEntry[]> {
  const room = recordsRoom(t.team, t.table), key = JSON.stringify([scope.key, t.appId, room]), have = reading.get(key);
  if (have) return have;
  const now = readTeamRoom(scope, t.appId, room).then((all) => all.map((e) => asNow(t, e))).finally(() => { if (reading.get(key) === now) reading.delete(key); });
  reading.set(key, now);
  return now;
}
/** An example the app came with is nobody's record. */
const real = (e: CoreEntry): (CoreEntry & { value: Record<string, unknown> })[] => (isObj(e.value) && e.value.demo !== true ? [{ ...e, value: e.value }] : []);

/** What was last known of a record, for when the team cannot be reached. Never kept past this window. */
const last = new Map<string, RecordCard>();
const LAST_MAX = 500;
const lastKey = (scope: CollabScope, r: RecordRef): string => JSON.stringify([scope.key, r.app, r.key]);
function keep(scope: CollabScope, r: RecordRef, card: RecordCard | null): void {
  const key = lastKey(scope, r);
  last.delete(key);
  if (card) last.set(key, card);
  const [oldest] = last.keys();
  if (last.size > LAST_MAX && oldest !== undefined) last.delete(oldest);
}

const REFUSED = "Only Mini's own apps can read another app's records.";
/** How these records are now, for a view of one of Mini's own apps. Null: this app may not ask. */
export async function lookFor(app: Asker, context: Context | undefined, refs: readonly RecordRef[], from?: FrameCtx): Promise<Looked[] | null> {
  if (!mayUseRecords(app)) { console.warn(`[mini] ${REFUSED}`); return null; }
  const scope = recordsPlace(context);
  if (!scope) return refs.map((r) => ({ ...r, is: "closed" }));
  const away = (r: RecordRef): Looked => { const record = last.get(lastKey(scope, r)); return { ...r, is: "away", ...(record ? { record } : {}) }; };
  let tables: SharedTable[];
  try { tables = await sharedTables(); } catch { return refs.map(away); }
  return await Promise.all(refs.map(async (r): Promise<Looked> => {
    const on = recordOfKey(r.key), t = on && (tableOf(tables, r.app, on.table) as SharedTable | undefined);
    if (!on || !t) { const here = appById.peek().get(r.app); return { ...r, is: here?.enabled ? "closed" : "noApp" }; }
    watch(from, scope, t);
    try {
      const found = homeIn(await rowsOf(scope, t), on.id), row = found && real(found)[0], card = row ? cardOf(t, row.id, row.value, scope.capabilities.canWrite, await everyoneMaySee(scope, t)) : null;
      keep(scope, r, card);
      return card ? { ...r, is: "here", record: card } : { ...r, is: "gone" };
    } catch (e) {
      if (!roomClosed(e)) return away(r);
      keep(scope, r, null);
      return { ...r, is: "closed" };
    }
  }));
}

/** Records by a few words of their names, or the ones changed last where nothing was typed (none that are archived). `missed`: an app's records could not be read. */
export async function findFor(app: Asker, context: Context | undefined, query: string, limit: number): Promise<{ records: RecordCard[]; missed: boolean } | null> {
  if (!mayUseRecords(app)) { console.warn(`[mini] ${REFUSED}`); return null; }
  const scope = recordsPlace(context);
  if (!scope) return { records: [], missed: false };
  const words = plain(query).split(/\s+/).filter(Boolean), most = Math.min(Math.max(1, limit), RECORD_LIMITS.found);
  let missed = false;
  const tables = await sharedTables().catch(() => { missed = true; return []; });
  const rows = (await Promise.all(tables.map(async (t) => {
    try { return (await rowsOf(scope, t)).flatMap(real).filter((e) => words.length > 0 || !isArchived(e.value)).map((e) => ({ t, e, title: plain(recordName(t, e.value)) })); }
    catch (e) { missed ||= !roomClosed(e); return []; }
  }))).flat().filter(({ t, title }) => { const there = `${title} ${plain(`${t.one} ${t.many} ${t.app}`)}`; return words.every((w) => there.includes(w)); });
  const near = (title: string): number => (!words.length || title.startsWith(words.join(" ")) ? 0 : words.every((w) => title.includes(w)) ? 1 : 2), at = (v: Record<string, unknown>, e: CoreEntry) => (typeof v.updatedAt === "number" ? v.updatedAt : e.at);
  const records = await Promise.all(rows.sort((a, b) => near(a.title) - near(b.title) || at(b.e.value, b.e) - at(a.e.value, a.e)).slice(0, most).map(async ({ t, e }) => cardOf(t, e.id, e.value, scope.capabilities.canWrite, await everyoneMaySee(scope, t))));
  return { records, missed };
}
const plain = (s: string): string => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

// ---------------------------------------------------------------- who hears of a change

const watched = new WeakMap<FrameCtx, Map<string, { scope: CollabScope; app: string; table: string }>>();
function watch(ctx: FrameCtx | undefined, scope: CollabScope, t: SharedTable): void {
  if (!ctx) return;
  const mine = watched.get(ctx) ?? new Map(), room = `${t.appId}/${recordsRoom(t.team, t.table)}`;
  mine.set(room, { scope, app: t.appId, table: t.table });
  watched.set(ctx, mine);
}
/** A table was written, by this person or a teammate; or something may have been missed, or the team is in reach again, or an app came or went (`keys` absent: any of them). */
function onEvent(ev: MiniEvent): void {
  const all = ev.type === "portal.resync" || ev.type === "events.lagged" || ev.type === "apps.changed" || (ev.type === "portal.feed" && ev.open === true);
  if (!all && ev.type !== "portal.collab.ops") return;
  const room = isObj(ev.target) && typeof ev.target.id === "string" ? ev.target.id : "";
  // A read that was on its way may hold the record from before this.
  for (const key of reading.keys()) if (all || room === (JSON.parse(key) as string[]).slice(1).join("/")) reading.delete(key);
  for (const ctx of allFrames()) {
    const mine = watched.get(ctx);
    if (!mine?.size) continue;
    if (all) { post(ctx, { type: "shared.changed" }); continue; }
    const at = mine.get(room);
    if (!at || !eventIn(ev, at.scope)) continue;
    const doc = parseCoreDoc(ev.data), ids = [...doc.entries.map((e) => e.id), ...doc.gone];
    post(ctx, { type: "shared.changed", app: at.app, ...(ids.length && ids.length <= RECORD_LIMITS.look ? { keys: ids.map((id) => recordKeyOf({ table: at.table, id })) } : {}) });
  }
}
eventTaps.add(onEvent);
