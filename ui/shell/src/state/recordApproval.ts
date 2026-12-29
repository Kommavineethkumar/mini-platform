// Asked for approval of a record of a made app, and answered (docs/design/made-app-links.md). The ask is Mini's "Ask for a look" in the
// record's discussion, so it reaches the inbox and is answered there, in the discussion or by an agent like any other. How it stands is
// kept beside the record for everyone who sees it (`approval:` in `<key>.links`), by the Mini of whoever asked or answered. A table with
// an option of its own that says "Approved" or "Needs changes" gets that too. Loaded with the first of these (recordLinksOpen.ts).
//
// Always worked out anew from the ask and what people picked, and written only when it says something else, so nothing goes in a circle.
// If whoever answered could not write it (an older Mini, a phone), the Mini of whoever asked does, a little later.
import { parseMessage, type CollabScope, type Message, type MiniEvent } from "@mini/types";
import { parseCoreDoc } from "@mini/types/coreRoom";
import { LOOKS_GOOD, NEEDS_CHANGES, QUESTION_SUBJECT, askId, askValue, askedOf, isLook, lookSaid, parsePickSlot, parseQuestion, settledLook, tallyOf, withoutPeople, type Question, type Slot } from "@mini/types/itemQuestion";
import { MOVED_ON, approvalEntry, approvalFieldOf, approvalValue, keptLink, linksOf, linksRoom, markOf, readRecordApproval, recordKeyOf, statusFieldOf, type AskedPerson, type RecordApproval } from "@mini/types/recordLinks";
import { api } from "../api/client";
import { readCoreRoom, readTeamRoom, writeCoreRoom, writeTeamRoom } from "./coreRooms";
import { plainWords } from "./inboxAnswerLogic";
import { entryOf, indexOf, loadIndex, orgPath, talkScope } from "./itemDiscussions";
import { lookOf } from "./itemLook";
import { answerThread } from "./itemThread";
import { readRecord, recordAt, setRecord } from "./madeRecords";
import { joinedFrom } from "@mini/sdk/joinedRecords";
import { recordName } from "@mini/sdk/madeRecords";
import { FROM_ANSWER, inLine, recordOf, withNames, workspaceIn, type TalkedRecord } from "./recordTalk";
import type { SharedView } from "./sharedItems";
import { randomWord } from "./starterValues";

const session = `approval-${randomWord(12)}`;
const PRESS_MS = 1200;
/** `press`: until quick presses have come to rest. `others`: how long whoever answered has to write it themselves. */
export const approvalWaits = { press: PRESS_MS, others: 4 * PRESS_MS };

// ---------------------------------------------------------------- how it stands

type Said = Pick<Message, "from" | "seq" | "at" | "body" | "subject" | "via" | "removed" | "clientId">;
/** What somebody wrote with their answer: the first thing after it, else the last between the ask and it. */
function wordsWith(id: string, ask: Message, picked: number, messages: readonly Said[], nameOf: TalkedRecord["nameOf"]): string {
  const theirs = messages.filter((m) => m.from === `user:${id}` && m.seq > ask.seq && !m.subject && !m.via && !m.removed && !m.clientId?.startsWith(FROM_ANSWER));
  const m = theirs.find((x) => x.at >= picked) ?? theirs.at(-1);
  return m ? plainWords(withoutPeople(m.body), undefined, (who) => nameOf(`user:${who}`)) : "";
}

/**
 * Whether the record is approved, from the ask and what people picked: anybody asked who wants changes comes first; it is approved
 * once everybody asked said so, or those who answered did when the ask was closed; else it waits. Where one yes is enough, the first
 * one approves it whatever the others say. Null when it was ended with no answer, undefined when that can't be told any more. Only
 * whoever was asked counts.
 */
export function approvalNow(m: Message, q: Question, slots: readonly Slot[], messages: readonly Said[], nameOf: TalkedRecord["nameOf"], now: number): RecordApproval | null | undefined {
  const look = lookOf(m, q, slots, [], now), asked = askedOf(m), name = (id: string | undefined) => (id && nameOf(`user:${id}`)) || "A teammate";
  if (!look) return undefined;
  const { any, note: about } = lookSaid(q.text), enough = settledLook(m, q, look.good), pickOf = (id: string) => slots.find((s) => s.kind === "pick" && s.message === m.id && s.by === id);
  const good = look.good.filter((id) => asked.includes(id)), changes = look.changes.filter((id) => asked.includes(id)), left = asked.filter((id) => !good.includes(id) && !changes.includes(id));
  const why = new Map(changes.map((id) => [id, wordsWith(id, m, pickOf(id)?.at ?? 0, messages, nameOf)]));
  const people = asked.map((id): AskedPerson => {
    const said = good.includes(id) ? "good" as const : changes.includes(id) ? "changes" as const : undefined, note = why.get(id), via = look.via[id], at = said && pickOf(id)?.at;
    return { id, name: name(id), ...(said ? { said } : {}), ...(note ? { note } : {}), ...(via ? { via } : {}), ...(at ? { at } : {}) };
  });
  const all = { people, from: m.from.slice(5), ask: m.id, ...(any && asked.length > 1 ? { any: true as const } : {}) };
  if (changes.length && !enough) {
    const by = changes.at(-1) ?? "", note = why.get(by);
    return { state: "changes", by: name(by), ...(note ? { note } : {}), ...all };
  }
  if (good.length && (enough || !left.length || !look.open)) return { state: "approved", by: name(good.at(-1)), to: good.map(name), ...all };
  if (!look.open) return null;
  const note = plainWords(about, undefined, (who) => nameOf(`user:${who}`));
  return { state: "asked", by: name(all.from), to: left.map(name), ...(note ? { note } : {}), ...all };
}

/**
 * With each yes, what the record said then, so that everyone sees when it was changed since. One that stands is kept as it is. Where
 * the record was changed before its yes could be written down, what was approved is not known, and it counts as changed.
 */
export function withMarks(next: RecordApproval, had: RecordApproval | null, record: { value: Record<string, unknown>; at?: unknown }, but: readonly string[]): RecordApproval {
  const people = next.people?.map((p): AskedPerson => {
    if (p.said !== "good") return p;
    const was = had?.ask === next.ask ? had?.people?.find((x) => x.id === p.id && x.said === "good" && x.at === p.at) : undefined;
    return { ...p, mark: was?.mark ?? (Number(record.at) > (p.at ?? 0) ? MOVED_ON : markOf(record.value, but)) };
  });
  return { ...next, ...(people ? { people } : {}), ...(but.length ? { but: [...but] } : {}) };
}

// ---------------------------------------------------------------- reading it, and writing what everyone reads

/** The most questions of one discussion that are looked at to find the ask: the newest first. */
const LOOK_BACK = 10;
async function lastAsk(scope: CollabScope, conversation: string, slots: readonly Slot[]): Promise<{ m: Message; q: Question; messages: Message[] } | "gone" | null> {
  const places = [...new Set(slots.flatMap((s) => (s.kind !== "unusable" && s.conversation === conversation ? [s.place] : [])))].sort((a, b) => b - a).slice(0, LOOK_BACK);
  let gone = false;
  for (const place of places) {
    const r = await api.portal<{ messages?: unknown[] }>(scope.account ?? "", "GET", orgPath(scope, `conversations/${encodeURIComponent(conversation)}/messages?since=${place - 1}&limit=100`));
    const messages = (Array.isArray(r?.messages) ? r.messages : []).flatMap((x) => parseMessage(x) ?? []), m = messages.find((x) => x.seq === place), q = m && parseQuestion(m);
    if (m && q && isLook(m, q)) return { m, q, messages };
    gone ||= !!m?.removed;
  }
  return gone ? "gone" : null;
}

/** `answered`: this person did, just now. `filled`: whoever answered had their time. `seen`: the record is on show, which changes nothing of its own. */
type Why = "asked" | "answered" | "filled" | "seen";
async function settle(scope: CollabScope, conversation: string, why: Why): Promise<void> {
  const r = await recordOf(scope, conversation), me = scope.self?.id;
  if (!r || !me) return;
  const slots = ((await readCoreRoom(scope, "picks"))?.entries ?? []).map(parsePickSlot), ask = await lastAsk(scope, conversation, slots);
  if (!ask) return;
  if (why === "filled" && (ask === "gone" || ask.m.from !== `user:${me}`)) return;
  if (ask !== "gone") await withNames(scope, r, [ask.m.from, ...ask.m.mentions]);
  const room = linksRoom(r.table.team), [entries, record] = await Promise.all([readTeamRoom(scope, r.item.appId, room), readRecord(scope, r.table, r.id)]);
  // Made one with another: what was asked of each stays beside its own name, so neither takes the other's place. An older Mini wrote it down with the one that stayed.
  const entry = (one: string) => { const id = approvalEntry({ table: r.table.table, id: one }), was = entries.find((e) => e.id === id); return { id, was, had: readRecordApproval(was?.value) }; };
  const all = record ? [record.id, ...joinedFrom(record.value)].map(entry) : [], { id, was, had } = all.find((x) => ask !== "gone" && x.had?.ask === ask.m.id) ?? entry(r.id);
  let next = !record ? null : ask === "gone" ? (had?.state === "asked" ? null : undefined) : approvalNow(ask.m, ask.q, slots, ask.messages, r.nameOf, Date.now());
  const own = approvalFieldOf(r.table.fields)?.name, status = statusFieldOf(r.table.fields)?.name;
  if (next && record) next = readRecordApproval(keptLink(withMarks(next, had, record, [...new Set([own, status].flatMap((f) => f ?? []))])));
  // Whoever may only look, or change only what they added, has answered all the same: the Mini of whoever asked writes it down.
  if (scope.capabilities.canWrite && next !== undefined && JSON.stringify(next) !== JSON.stringify(had) && (next || was)) {
    const w = await writeTeamRoom(scope, r.item.appId, room, session, [next ? { op: "set", id, value: keptLink(next), ifSeq: was?.seq ?? 0 } : { op: "del", id, ifSeq: was?.seq ?? 0 }]);
    // Somebody else's Mini was first with it: theirs also sees to the record's own field.
    // It is not approved while something else that was asked of it is open.
    if (w?.applied.length && next && next.state !== had?.state && why !== "seen" && !(next.state === "approved" && all.some((x) => x.id !== id && x.had && x.had.state !== "approved"))) {
      const to = approvalValue(r.table.fields, next.state, own && record?.value[own]);
      if (to) await setRecord(scope, r.item.appId, r.item.key, { [to.field]: to.value });
    }
  }
  if (ask !== "gone" && ask.m.from === `user:${me}` && scope.capabilities.canWrite) await closeSettled(scope, ask, slots);
  if (why === "answered" && ask !== "gone" && record) await tellAsker(scope, r, ask, slots, recordName(r.table, record.value));
}

/** One yes was enough and somebody gave it: the question closes, so that nobody else is waited for in an older Mini or an inbox either. */
async function closeSettled(scope: CollabScope, { m, q }: { m: Message; q: Question }, slots: readonly Slot[]): Promise<void> {
  const t = tallyOf(m, q, slots, Date.now());
  if (t.open && settledLook(m, q, t.picked[0] ?? [])) await writeCoreRoom(scope, "picks", session, [{ op: "set", id: askId(m.id), value: askValue(m, { people: t.people }, t.until) }]);
}

/** Whoever asked has the answer in their inbox: the words this person pressed, said to them once for each answer. */
async function tellAsker(scope: CollabScope, r: TalkedRecord, { m, q }: { m: Message; q: Question }, slots: readonly Slot[], title: string): Promise<void> {
  const mine = slots.find((s) => s.kind === "pick" && s.message === m.id && s.by === scope.self?.id), words = mine?.kind === "pick" && !mine.via ? q.answers[mine.picks[0] ?? -1] : undefined;
  if (!mine || (words !== LOOKS_GOOD && words !== NEEDS_CHANGES) || m.from === `user:${scope.self?.id}` || m.subject !== QUESTION_SUBJECT) return;
  const why = await answerThread({ ...r.item, title }, `@{${m.from}} ${words}.`, `${FROM_ANSWER}${m.id}-${mine.seq}`);
  if (why) console.warn("[mini] whoever asked could not be told of the answer", why);
}

// ---------------------------------------------------------------- when

const waits = new Map<string, ReturnType<typeof setTimeout>>(), answered = new Set<string>();
function soon(scope: CollabScope, conversation: string, why: Why, ms: number): void {
  const ref = `${scope.key} ${conversation}`, wait = `${ref} ${why === "filled"}`;
  if (why === "answered") answered.add(ref);
  clearTimeout(waits.get(wait));
  waits.set(wait, setTimeout(() => { waits.delete(wait); const did = why === "asked" && answered.has(ref) ? "answered" : why; if (did === "answered") answered.delete(ref); inLine(ref, () => settle(scope, conversation, did)); }, ms));
}

/** Somebody asked something in a discussion of a workspace, answered it, or closed it. */
export function picksHeard(ev: MiniEvent): void {
  const scope = workspaceIn(ev);
  if (!scope) return;
  for (const s of parseCoreDoc(ev.data).entries.map(parsePickSlot)) {
    if (s.kind === "unusable") continue;
    if (ev.mine === true) { soon(scope, s.conversation, s.kind === "pick" ? "answered" : "asked", approvalWaits.press); continue; }
    // What others picked is this person's to see to only where they asked, which the ask itself says. Other apps' items are known at once.
    const known = [...(indexOf(scope)?.entries.values() ?? [])].find((e) => e.conversation === s.conversation);
    if (s.kind === "pick" && !known?.app.startsWith("dev.mini.")) soon(scope, s.conversation, "filled", approvalWaits.others);
  }
}

/** This person changed or took back something they wrote: it may have been the ask. */
export function askChanged(ev: MiniEvent): void {
  const scope = workspaceIn(ev), d = (ev as unknown as { detail?: { conversation?: unknown } }).detail;
  if (scope && typeof d?.conversation === "string") soon(scope, d.conversation, "asked", approvalWaits.press);
}

/** A record with a discussion is on show: somebody may have answered with no Mini to write it down, or an ask may have run out. */
export async function approvalShown(view: Pick<SharedView, "scope" | "appId" | "key">): Promise<void> {
  const scope = talkScope(view);
  if (scope.kind !== "workspace" || !scope.capabilities.canWrite) return;
  if (indexOf(scope)?.status !== "ready") await loadIndex(scope);
  const { on, was } = await joinedOf(scope, view);
  for (const key of [view.key, ...was.map((id) => recordKeyOf({ table: on?.table ?? "", id }))]) {
    const at = entryOf({ appId: view.appId, key, scope }), r = at && (await recordOf(scope, at.conversation));
    if (r?.item.appId === view.appId && r.item.key === key) inLine(`${scope.key} ${r.conversation}`, () => settle(scope, r.conversation, "seen"));
  }
}
/** The record as the team has it, and the ones it was joined from. */
async function joinedOf(scope: CollabScope, view: Pick<SharedView, "appId" | "key">) {
  const at = await recordAt(view.appId, view.key), record = at && (await readRecord(scope, at.table, at.on.id));
  return { team: at?.table.team, on: at && { table: at.on.table, id: record?.id ?? at.on.id }, was: joinedFrom(record?.value) };
}
/** By which key the discussion is known where a record's ask is answered, or asked again: that of the one it was asked of, before the two were made one. */
export async function askedAt(view: Pick<SharedView, "scope" | "appId" | "key">): Promise<string> {
  const scope = talkScope(view), { team, on, was } = await joinedOf(scope, view);
  if (!team || !on || !was.length) return view.key;
  const entries = await readTeamRoom(scope, view.appId, linksRoom(team)), get = (id: string) => entries.find((e) => e.id === id)?.value, open = linksOf(get, on, was, scope.self?.id).approval;
  const id = open && open.state !== "approved" && [on.id, ...was].find((x) => readRecordApproval(get(approvalEntry({ table: on.table, id: x })))?.ask === open.ask);
  return id ? recordKeyOf({ table: on.table, id }) : view.key;
}

/** For tests. */
export function resetApprovalForTests(): void { for (const t of waits.values()) clearTimeout(t); waits.clear(); answered.clear(); }
