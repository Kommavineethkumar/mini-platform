// What the reader gave teammates and still waits for, as pure functions (no signals, no fetch): reading the Portal's answer
// (`GET /orgs/{o}/tasks/given`), what a row says, when somebody can be asked again, and the order. `inboxGiven.ts` does the reading.
import { finishedNote, handoverState, isHandoverNote, readyNote, type HandoverComment } from "@mini/briefs/handover";
import type { ContextsTree, OrgNotification } from "@mini/types";
import { commentIn } from "./inboxAnswerLogic";
import { bare, itemKey, placeText, whenText, type InboxItem } from "./inboxLogic";

/** Somebody who was just asked is left in peace for this long. */
export const ASK_AGAIN_MS = 24 * 3_600_000;
/** What the box starts with; it can be written over. */
export const ASK = "How is this going?";

export interface GivenTask {
  /** The task as a row that can be answered: `note.assignee` is the person who has it, `note.createdAt` when they got it. */
  item: InboxItem & { note: Extract<OrgNotification, { kind: "task_assigned" }> };
  who: { id: string; name: string };
  due: string | null;
  said: readonly HandoverComment[];
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** The Portal's rows; one that is not whole is left out. */
export function parseGiven(raw: unknown, account: string, org: string, orgName: string): GivenTask[] {
  const list = isObj(raw) && Array.isArray(raw.tasks) ? raw.tasks : [];
  return list.flatMap((t): GivenTask[] => {
    if (!isObj(t) || !isObj(t.holder) || !str(t.id) || !str(t.assignee)) return [];
    const id = bare(str(t.id)), given = isObj(t.given) ? t.given : {}, at = Number(given.at) || 0;
    const who = { id: bare(str(t.holder.id)), name: str(t.holder.name) || "A teammate" };
    if (!who.id) return [];
    const note: GivenTask["item"]["note"] = {
      id: `given:${id}`, kind: "task_assigned", taskId: id, assignee: str(t.assignee) as GivenTask["item"]["note"]["assignee"], title: str(t.title) || "A task", body: str(t.title), sender: who.name,
      workspaceId: str(t.workspaceId) || null, projectId: str(t.projectId) || null, createdAt: at, readAt: at,
    };
    return [{ item: { key: itemKey(account, org, note.id), account, org, orgName, note }, who, due: /^\d{4}-\d\d-\d\d$/.test(str(t.due)) ? str(t.due) : null, said: (Array.isArray(given.said) ? given.said : []).map(commentIn).filter((c) => c !== null) }];
  });
}

export interface GivenView { key: string; title: string; who: string; status: string; /** Past its date. */ late: boolean; canAsk: boolean; where: string; label: string }

const dayOf = (at: number): string => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const noon = (day: string): Date => new Date(`${day}T12:00:00`);
/** "due today", "due Friday", "was due yesterday", "was due 3 Dec". */
export function dueWords(due: string, now: number): string {
  const n = Math.round((noon(due).getTime() - noon(dayOf(now)).getTime()) / 86_400_000);
  const day = n === 0 ? "today" : n === 1 ? "tomorrow" : n === -1 ? "yesterday" : noon(due).toLocaleDateString(undefined, Math.abs(n) < 7 ? { weekday: "long" } : { day: "numeric", month: "short", ...(due.slice(0, 4) === dayOf(now).slice(0, 4) ? {} : { year: "numeric" }) });
  return `${n < 0 ? "was due" : "due"} ${day}`;
}
const ago = (at: number, now: number): string => whenText(at, now).replace(/^Yesterday$/, "yesterday");

/** The newest thing one of the two said to the other since the task was given; the hand-over's own words and "I have this" are not a word about how it goes. */
interface Word { mine: boolean; at: number; /** They say it is done, or ready for a look: there is nothing to ask. */ says?: "finished" | "ready" }
function lastWord(t: GivenTask, me: string): Word | null {
  let last: Word | null = null;
  for (const c of t.said) {
    if (c.from || c.createdAt < (last?.at ?? 0)) continue;
    if (c.author.id === t.who.id && handoverState([c], t.who.id).answer !== "taken") last = { mine: false, at: c.createdAt, ...(finishedNote(c) !== undefined ? { says: "finished" } : readyNote(c) !== undefined ? { says: "ready" } : {}) };
    else if (c.author.id === me && !isHandoverNote(c.body) && (c.body.includes(`{${t.who.id}}`) || c.body.includes(`{user:${t.who.id}}`))) last = { mine: true, at: c.createdAt };
  }
  return last;
}

/** What a row says: whose turn it is, since when, and its date. */
export function givenView(tree: ContextsTree | null, t: GivenTask, me: string, now: number): GivenView {
  const { note } = t.item, who = t.who.name, at = note.createdAt, last = lastWord(t, me);
  const has = handoverState(t.said, t.who.id), taken = has.answer === "taken" ? (has.answeredAt ?? 0) : 0;
  const status = last && last.at > taken ? `${last.mine ? `You wrote to ${who}` : last.says === "finished" ? `${who} finished this` : last.says === "ready" ? `${who} asked for a look` : `${who} wrote`} ${ago(last.at, now)}`
    : taken ? `${who} said they have this ${ago(taken, now)}`
      : at ? `Given to ${who} ${ago(at, now)}, no answer yet` : `With ${who}`;
  const late = !!t.due && t.due < dayOf(now), where = placeText(tree, t.item);
  const line = t.due ? `${status}\u00a0· ${dueWords(t.due, now)}` : status; // the dot ends a line, it does not start one
  return { key: t.item.key, title: note.title ?? "A task", who, status: line, late, canAsk: !last?.says && !(last?.mine && now - last.at < ASK_AGAIN_MS), where, label: `${note.title}. ${line.replace("\u00a0· ", ", ")}. ${where}.` };
}

/** Past their date first, the longest past on top; then the ones that have waited longest. */
export function givenOrder(list: readonly GivenTask[], now: number): GivenTask[] {
  const today = dayOf(now), late = (t: GivenTask) => (t.due && t.due < today ? t.due : "9");
  return [...list].sort((a, b) => (late(a) < late(b) ? -1 : late(a) > late(b) ? 1 : a.item.note.createdAt - b.item.note.createdAt));
}
/** "Waiting on others · 3", "Waiting on others · 3, 1 past its date". */
export const givenTitle = (rows: readonly GivenView[]): string => { const late = rows.filter((r) => r.late).length; return `Waiting on others · ${rows.length}${late ? `, ${late} past ${late === 1 ? "its" : "their"} date` : ""}`; };
