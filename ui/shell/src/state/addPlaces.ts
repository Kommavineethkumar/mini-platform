// Reads where something can be added from anywhere in Mini (addPlacesModel.ts), and adds it. What a workspace shares is written as the
// person, into the room the app itself keeps it in, so the Portal holds it to what they may do there; a list of the person's own is
// filled by the app's own action. Each app is asked once whether it shares, and only when somebody wants to add something.
import type { CollabScope } from "@mini/types";
import type { CoreAnswer } from "@mini/types/coreRoom";
import { recordKeyOf, recordsRoom } from "@mini/types/recordLinks";
import { misfit } from "@mini/types/recordSays";
import { recordTimes } from "@mini/types/recordTimes";
import { besideList, madeTables, recordName, type MadeAction, type MadeTable } from "@mini/sdk/madeRecords";
import type { Answers } from "@mini/types/requestForm";
import { HostError, api, explain } from "../api/client";
import { addFront, mayAddHere, placesHere, placesTurn, type AddFront } from "./addOpen";
import { addInput, emptied, fillable, mayHavePlaces, placesOf, twinOf, type AddPlace, type AddPlaces, type Sharing } from "./addPlacesModel";
import { readTeamRoom, roomClosed, writeTeamRoom } from "./coreRooms";
import { mayAdd, sharingOf, some } from "./madeForms";
import { answerFields, isMadeApp, type MadeAsk, type MadeForm } from "./madeFormsModel";
import { dropRecord, freshRecord, sharedTables } from "./madeRecords";
import { randomWord } from "./starterValues";
import { appById } from "./store";

const session = `add-${randomWord(12)}`;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** This long what was read is good for, when nothing said that it changed. */
const FRESH = 60_000;

/** Every list of the apps made in Builder that are on here. */
async function tablesHere(): Promise<MadeTable[]> {
  const [shared, all] = await Promise.all([sharedTables(), api.actions()]);
  return [...shared, ...madeTables(all as unknown as MadeAction[]).filter((t) => !t.team)].filter((t) => isMadeApp(t.appId) && appById.peek().get(t.appId)?.enabled);
}
const sharingFor = async (scope: CollabScope, app: string, key: string): Promise<Sharing> => { const s = await sharingOf(scope, app, key); return s && { on: s.on, may: mayAdd(s) }; };
async function placesIn({ scope, personal }: AddFront): Promise<AddPlaces> {
  const tables = await tablesHere(), keys = new Map(tables.flatMap((t) => (t.team ? [[t.appId, t.team] as const] : []))), sharing = new Map<string, Sharing>();
  if (scope) await some([...keys], async ([app, key]) => { try { sharing.set(app, await sharingFor(scope, app, key)); } catch { /* It could not be read: placesOf says so. */ } });
  return placesOf(tables, sharing, scope, personal);
}

const same = (a: AddFront | null, b: AddFront | null): boolean => a?.id === b?.id && a?.scope?.key === b?.scope?.key && a?.scope?.role === b?.scope?.role;
let last: { front: AddFront; turn: number; at: number; done: Promise<void> } | null = null;
/** Read the places of the workspace in front, once for everyone who asks. */
export function readHere(): Promise<void> {
  const front = addFront(), turn = placesTurn.peek();
  if (!front) return Promise.resolve();
  if (last && same(last.front, front) && last.turn === turn && Date.now() - last.at < FRESH) return last.done;
  const mine = { front, turn, at: Date.now(), done: Promise.resolve() };
  last = mine;
  mine.done = placesIn(front).catch((): AddPlaces => ({ places: [], missed: true, kept: new Set() })).then((p) => {
    if (last !== mine || !same(addFront(), front)) return;
    placesHere.value = { ...p, id: front.id };
    // A read that failed is not kept: the next one asks again.
    if (p.missed) last = null; else mayAddHere.value = p.places.length > 0;
  });
  return mine.done;
}
/** Whether to offer it at all, from what is on this computer. Once the places are known here, they say it. */
export async function lookQuick(): Promise<void> {
  const front = addFront(), known = placesHere.peek();
  if (!front) return;
  if (known?.id === front.id && !known.missed) { await readHere(); return; }
  const tables = await tablesHere();
  // Somebody who may not write here has only the lists that are their own, and only the workspace can say which those are.
  if (!front.personal && !front.scope?.capabilities.canWrite && mayHavePlaces(tables, null)) { await readHere(); return; }
  if (same(addFront(), front)) mayAddHere.value = mayHavePlaces(tables, front.scope, front.personal);
}
/** Whether the workspace in front keeps this list: the app's own form would only say that it does. No answer counts as yes, so that the dialog says why. */
export async function keptByTeam(app: string, table: string): Promise<boolean> {
  const front = addFront();
  if (!front || front.personal) return false;
  const all = await sharedTables(), t = all.find((x) => x.appId === app && x.table === table);
  // A list that this form cannot fill is left to the launcher's own (picker/launch.ts `shared`).
  if (!t || !fillable(t, all)) return false;
  try { const s = front.scope && await sharingFor(front.scope, app, t.team); return !s || s.on; } catch { return true; }
}

/** What a link in a list of the person's own can be answered with, by name. */
export async function ownPicks(p: AddPlace, ask: MadeAsk): Promise<{ id: string; name: string }[]> {
  const from = p.all.find((t) => t.table === ask.from?.table);
  if (!from) return [];
  const r = await api.invoke({ action: from.list, input: { limit: 200 } }), items = r.status === "ok" && isObj(r.output) ? r.output.items : null;
  if (!Array.isArray(items)) throw new Error("no list");
  return items.filter((v): v is { id: string } => isObj(v) && typeof v.id === "string" && v.demo !== true).map((v) => ({ id: v.id, name: recordName(from, v) })).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/** `key`: the record it became, where the workspace keeps it. `back` takes it out again; false when it is not to be any more. `said`: the app's own words for it. */
export type Added = { ok: true; name: string; key?: string; said?: string; back?: () => Promise<boolean> } | { ok: false; why: string; away?: true };
/** Only the one write counts: whoever wrote the same record before did so with the same id. */
const barred = (r: CoreAnswer | null): boolean => !!r?.rejected.some((x) => x.code === "not_yours");
const full = (e: unknown): boolean => e instanceof HostError && isObj(e.detail) && e.detail.code === "collab_too_large";
const AWAY = "Mini could not reach your team, so nothing was added yet. Try again.";
/** Add it. `id` names the record, so that trying again after an answer that was lost adds no second one. */
export const addTo = (p: AddPlace, scope: CollabScope | null, form: MadeForm, answers: Answers, id: string): Promise<Added> => (p.home === "team" ? addShared(p, scope, form, answers, id) : addOwn(p, scope, form, answers));

async function addShared(p: AddPlace, scope: CollabScope | null, form: MadeForm, answers: Answers, id: string): Promise<Added> {
  const { into } = form, me = scope?.self, room = recordsRoom(into.team, into.table), look = `You can look at the ${into.many} in ${into.app} and not add to them.`;
  if (!scope || !me || !scope.capabilities.canWrite) return { ok: false, why: look };
  const done = (name: string, seq: number): Added => { const key = recordKeyOf({ table: into.table, id }); return { ok: true, name, key, back: () => dropRecord(scope, into.appId, key, seq) }; };
  try {
    // Sharing was turned off meanwhile: what is written there now, nobody would see.
    const now = await sharingFor(scope, into.appId, into.team);
    if (!now) return { ok: false, why: look };
    if (!now.on) return { ok: false, why: `${into.app} does not share its ${into.many} any more. Close this and start again, to add it to your own.` };
    const said = answerFields(form, answers, me.name), set = { ...said, ...emptied(p, form, said) }, fresh = freshRecord(p.table, set, me, Date.now());
    // The app holds to what it says of its fields, and lets no two be the same where it says so. This is not written by the app.
    const no = misfit(p.table.says, p.table.fields, fresh, []) ?? (p.table.fields.some((f) => f.unique) ? twinOf(p.table, fresh, (await readTeamRoom(scope, into.appId, room)).filter((e) => e.id !== id).map((e) => e.value)) : null);
    if (no) return { ok: false, why: no };
    const value = recordTimes().sent(id, fresh), name = recordName(into, value);
    const r = await writeTeamRoom(scope, into.appId, room, session, [{ op: "set", id, value, ifSeq: 0 }]), seq = r?.applied[0]?.seq;
    if (seq !== undefined) return done(name, seq);
    if (barred(r)) return { ok: false, why: `In ${into.app}, you can't add ${into.many}. Whoever manages the app says who can.` };
    const there = (await readTeamRoom(scope, into.appId, room)).find((e) => e.id === id && e.by === me.id);
    return there ? done(recordName(into, there.value), there.seq) : { ok: false, why: `${into.app} did not take it.` };
  } catch (e) {
    return roomClosed(e) ? { ok: false, why: look } : full(e) ? { ok: false, why: `There is no room for more ${into.many} in ${into.app}.` } : { ok: false, why: AWAY, away: true };
  }
}

const words = (v: unknown): string => (typeof v === "string" ? v.trim().slice(0, 200) : "");
async function addOwn(p: AddPlace, scope: CollabScope | null, form: MadeForm, answers: Answers): Promise<Added> {
  const { table: t } = p, input = addInput(form, answers, scope?.self?.name ?? "");
  try {
    const r = await api.invoke({ action: besideList(t.list, "add"), input });
    if (r.status === "pending") return { ok: true, name: recordName(t, input), said: `${t.app} waits for your approval to add it.` };
    if (r.status !== "ok") return { ok: false, why: words(r.error?.message) || `${t.app} did not take it.` };
    const out = isObj(r.output) ? r.output : {}, said = words(out.message), undo = isObj(out.undo) && typeof out.undo.action === "string" && isObj(out.undo.input) ? { action: out.undo.action, input: out.undo.input } : null;
    // Only by an action of its own.
    const back = undo && (await api.actions().catch(() => [])).some((a) => a.id === undo.action && a.appId === t.appId) ? async () => (await api.invoke(undo)).status === "ok" : undefined;
    return { ok: true, name: recordName(t, isObj(out.item) ? out.item : input), ...(said ? { said } : {}), ...(back ? { back } : {}) };
  } catch (e) { return { ok: false, why: (e instanceof HostError && words(e.code === "worker_error" ? e.message : explain(e))) || `Mini could not reach ${t.app}. Try again.` }; }
}
