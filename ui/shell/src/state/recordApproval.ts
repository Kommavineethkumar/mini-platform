// Asked for approval of a record of a made app, and answered (docs/design/made-app-links.md). The ask is Mini's "Ask for a look" in the
// record's discussion, so it reaches the inbox and is answered there, in the discussion or by an agent like any other. How it stands is
// kept beside the record for everyone who sees it (`approval:` in `<key>.links`), by the Mini of whoever asked or answered. A table with
// an option of its own that says "Approved" or "Needs changes" gets that too. Loaded with the first of these (recordLinksOpen.ts).
//
// Always worked out anew from the ask and what people picked, and written only when it says something else, so nothing goes in a circle.
// If whoever answered could not write it (an older Mini, a phone), the Mini of whoever asked does, a little later.
import { parseMessage, type CollabScope, type Message, type MiniEvent } from "@mini/types";
import { parseCoreDoc } from "@mini/types/coreRoom";
import { LOOKS_GOOD, NEEDS_CHANGES, QUESTION_SUBJECT, askedOf, isLook, parsePickSlot, parseQuestion, withoutPeople, type Question, type Slot } from "@mini/types/itemQuestion";
import { approvalEntry, approvalValue, keptLink, linksRoom, readRecordApproval, type RecordApproval } from "@mini/types/recordLinks";
import { api } from "../api/client";
import { readCoreRoom, readTeamRoom, writeTeamRoom } from "./coreRooms";
import { plainWords } from "./inboxAnswerLogic";
import { entryOf, indexOf, loadIndex, orgPath, talkScope } from "./itemDiscussions";
import { lookOf } from "./itemLook";
import { answerThread } from "./itemThread";
import { readRecord, setRecord } from "./madeRecords";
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
 * once everybody asked said so, or those who answered did when the ask was closed; else it waits. Null when it was ended with no
 * answer, undefined when that can't be told any more. Only whoever was asked counts.
 */
export function approvalNow(m: Message, q: Question, slots: readonly Slot[], messages: readonly Said[], nameOf: TalkedRecord["nameOf"], now: number): RecordApproval | null | undefined {
  const look = lookOf(m, q, slots, [], now), asked = askedOf(m), name = (id: string | undefined) => (id && nameOf(`user:${id}`)) || "A teammate";
  if (!look) return undefined;
  const good = look.good.filter((id) => asked.includes(id)), changes = look.changes.filter((id) => asked.includes(id)), left = asked.filter((id) => !good.includes(id) && !changes.includes(id));
  if (changes.length) {
    const by = changes.at(-1) ?? "", at = slots.find((s) => s.kind === "pick" && s.message === m.id && s.by === by)?.at ?? 0, note = wordsWith(by, m, at, messages, nameOf);
    return { state: "changes", by: name(by), ...(note ? { note } : {}) };
  }
  if (good.length && (!left.length || !look.open)) return { state: "approved", by: name(good.at(-1)), to: good.map(name) };
  if (!look.open) return null;
  const note = plainWords(withoutPeople(q.text), undefined, (who) => nameOf(`user:${who}`)).replace(/^Does this look good\?\s*/, "");
  return { state: "asked", by: name(m.from.slice(5)), to: left.map(name), ...(note ? { note } : {}) };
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
  // Made one with another: how it stands is said there, and what that one says of itself changes only with a new answer.
  const at = record?.id ?? r.id, id = approvalEntry({ table: r.table.table, id: at });
  if (at !== r.id && why !== "asked" && why !== "answered" && entries.some((e) => e.id === id)) return;
  const was = entries.find((e) => e.id === id), had = readRecordApproval(was?.value);
  let next = !record ? null : ask === "gone" ? (had?.state === "asked" ? null : undefined) : approvalNow(ask.m, ask.q, slots, ask.messages, r.nameOf, Date.now());
  if (next) next = readRecordApproval(keptLink(next));
  // Whoever may only look has answered all the same: the Mini of whoever asked writes it down.
  if (scope.capabilities.canWrite && next !== undefined && JSON.stringify(next) !== JSON.stringify(had) && (next || was)) {
    const w = await writeTeamRoom(scope, r.item.appId, room, session, [next ? { op: "set", id, value: keptLink(next), ifSeq: was?.seq ?? 0 } : { op: "del", id, ifSeq: was?.seq ?? 0 }]);
    // Somebody else's Mini was first with it: theirs also sees to the record's own field.
    if (w?.applied.length && next && next.state !== "asked" && next.state !== had?.state && why !== "seen") {
      const own = approvalValue(r.table.fields, next.state);
      if (own) await setRecord(scope, r.item.appId, r.item.key, { [own.field]: own.value });
    }
  }
  if (why === "answered" && ask !== "gone" && record) await tellAsker(scope, r, ask, slots, recordName(r.table, record.value));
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
  const at = entryOf({ ...view, scope }), r = at && (await recordOf(scope, at.conversation));
  if (r?.item.appId === view.appId && r.item.key === view.key) inLine(`${scope.key} ${r.conversation}`, () => settle(scope, r.conversation, "seen"));
}

/** For tests. */
export function resetApprovalForTests(): void { for (const t of waits.values()) clearTimeout(t); waits.clear(); answered.clear(); }
