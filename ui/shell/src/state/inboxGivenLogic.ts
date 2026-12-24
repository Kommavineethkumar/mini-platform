// What the reader gave teammates or asked them to look at, and still waits for, as pure functions (no signals, no fetch): reading the Portal's answer
// (`GET /orgs/{o}/tasks/given`), what a row says, when somebody can be asked again, and the order. `inboxGiven.ts` does the reading.
import { handoverState, lastWord, looksGoodNote, progressNote, readyNote, sentBackNote, type HandoverComment } from "@mini/briefs/handover";
import type { ContextsTree, OrgNotification } from "@mini/types";
import { commentIn, plainWords } from "./inboxAnswerLogic";
import { dueWords } from "./crossSources";
import { bare, dayOf, isDay, itemKey, placeText, whenText, type InboxItem } from "./inboxLogic";

/** Somebody who was just asked is left in peace for this long. */
export const ASK_AGAIN_MS = 24 * 3_600_000;
/** What the box starts with; it can be written over. */
export const ASK = "How is this going?";
export const ASK_LOOK = "Could you take a look?";

export interface GivenTask {
  /** The task as a row that can be answered: `note.assignee` is the person who has it, `note.createdAt` when they got it. */
  item: InboxItem & { note: Extract<OrgNotification, { kind: "task_assigned" }> };
  who: { id: string; name: string };
  due: string | null;
  said: readonly HandoverComment[];
  /** They were asked to look at it, at `note.createdAt`; the task need not be theirs. */
  look?: true;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** The Portal's rows; one that is not whole is left out. */
export function parseGiven(raw: unknown, account: string, org: string, orgName: string): GivenTask[] {
  const rows = (list: unknown, look: boolean) => (Array.isArray(list) ? list : []).flatMap((t): GivenTask[] => {
    if (!isObj(t) || !isObj(t.holder) || !str(t.id) || (!look && !str(t.assignee))) return [];
    const id = bare(str(t.id)), given = isObj(t.given) ? t.given : {}, at = Number(given.at) || 0;
    const who = { id: bare(str(t.holder.id)), name: str(t.holder.name) || "A teammate" };
    if (!who.id) return [];
    const note: GivenTask["item"]["note"] = {
      id: look ? `look:${id}:${who.id}` : `given:${id}`, kind: "task_assigned", taskId: id, assignee: (look ? `user:${who.id}` : str(t.assignee)) as GivenTask["item"]["note"]["assignee"], title: str(t.title) || "A task", body: str(t.title), sender: who.name,
      workspaceId: str(t.workspaceId) || null, projectId: str(t.projectId) || null, createdAt: at, readAt: at,
    };
    return [{ item: { key: itemKey(account, org, note.id), account, org, orgName, note }, who, due: isDay(t.due) ? t.due : null, said: (Array.isArray(given.said) ? given.said : []).map(commentIn).filter((c) => c !== null), ...(look ? { look: true } : {}) }];
  });
  if (!isObj(raw)) return [];
  // Whoever has the task and was asked to look at it is waited for once: the look is what was asked last.
  const looks = rows(raw.looks, true), both = new Set(looks.map((l) => `${l.item.note.taskId}:${l.who.id}`));
  return [...rows(raw.tasks, false).filter((t) => !both.has(`${t.item.note.taskId}:${t.who.id}`)), ...looks];
}
/** They answered a look asked for at `since`. */
export const lookedAt = (said: readonly HandoverComment[], who: string, since: number): boolean =>
  said.some((c) => c.author.id === who && c.createdAt >= since && (looksGoodNote(c) !== undefined || sentBackNote(c) !== undefined));

export interface GivenView { key: string; title: string; who: string; status: string; /** Past its date. */ late: boolean; canAsk: boolean; where: string; label: string }

const ago = (at: number, now: number): string => whenText(at, now).replace(/^Yesterday$/, "yesterday");

/** What they said of how it goes, in one press or a line: "said it is on track 2 h ago". Undefined for any other words. */
function toldHow(body: string, when: string, me: string): { says: string; stuck: boolean } | undefined {
  const p = progressNote({ id: "", author: { id: "", name: "" }, body, createdAt: 0 });
  if (!p) return undefined;
  if (p.kind !== "stuck") return { says: p.kind === "track" ? `said it is on track ${when}` : `gave it a new date ${when}`, stuck: false };
  const why = Array.from(plainWords(p.words.replace(/^Stuck(?:: )?/, ""), me));
  return { says: `said they are stuck ${when}${why.length ? `: ${why.length > 120 ? `${why.slice(0, 119).join("").trimEnd()}…` : why.join("")}` : ""}`, stuck: true };
}

/** What a row says: whose turn it is, since when, and its date. */
export function givenView(tree: ContextsTree | null, t: GivenTask, me: string, now: number): GivenView {
  const { note } = t.item, who = t.who.name, at = note.createdAt;
  const last = lastWord(t.look ? t.said.filter((c) => c.author.id !== me || readyNote(c) === undefined) : t.said, t.who.id, me); // the ask is not a word about it
  const has = handoverState(t.said, t.who.id), taken = has.answer === "taken" ? (has.answeredAt ?? 0) : 0;
  const how = last && !last.mine && last.at >= taken ? // saying how it goes also says that they have it
     toldHow(last.body, ago(last.at, now), me) : undefined;
  const status = how ? `${who} ${how.says}` : last && last.at > taken ? `${last.mine ? `You wrote to ${who}` : last.says === "finished" ? `${who} finished this` : last.says === "ready" ? `${who} asked for a look` : `${who} wrote`} ${ago(last.at, now)}`
    : taken ? `${who} said they have this ${ago(taken, now)}`
      : t.look ? `You asked ${who} for a look ${ago(at, now)}`
        : at ? `Given to ${who} ${ago(at, now)}, no answer yet` : `With ${who}`;
  const late = !!t.due && t.due < dayOf(now), where = placeText(tree, t.item);
  const line = t.due ? `${status}\u00a0· ${dueWords(t.due, now).replace("Due", "due")}` : status; // the dot ends a line, it does not start one
  return { key: t.item.key, title: note.title ?? "A task", who, status: line, late, canAsk: !last?.says && !how?.stuck && now - Math.max(last && (last.mine || how) ? last.at : 0, t.look && !last ? at : 0) >= ASK_AGAIN_MS, where, label: `${note.title}. ${line.replace("\u00a0· ", ", ")}. ${where}.` };
}

/** Past their date first, the longest past on top; then the ones that have waited longest. */
export function givenOrder(list: readonly GivenTask[], now: number): GivenTask[] {
  const today = dayOf(now), late = (t: GivenTask) => (t.due && t.due < today ? t.due : "9");
  return [...list].sort((a, b) => (late(a) < late(b) ? -1 : late(a) > late(b) ? 1 : a.item.note.createdAt - b.item.note.createdAt));
}
/** "Waiting on others · 3", "Waiting on others · 3, 1 past its date". `asked`: open questions, which are counted with the tasks. */
export const givenTitle = (rows: readonly GivenView[], asked = 0): string => { const late = rows.filter((r) => r.late).length; return `Waiting on others · ${rows.length + asked}${late ? `, ${late} past ${late === 1 ? "its" : "their"} date` : ""}`; };
/** What the list holds, and when a row leaves it. */
export function givenNote(tasks: number, asked: number, looks = 0): string {
  const kinds = [tasks && "tasks you gave a teammate", looks && "looks you asked for", asked && "questions you asked"].filter((k) => !!k) as string[];
  const all = kinds.length > 1 ? `${kinds.slice(0, -1).join(", ")} and ${kinds.at(-1)}` : kinds[0] ?? "";
  const ends = [(tasks || looks) && "done", looks && "answered", asked && "closed"].filter((e) => !!e) as string[];
  return `${all.charAt(0).toUpperCase()}${all.slice(1)}. ${kinds.length === 1 && asked ? "They leave when you close them." : `They leave when they are ${ends.length > 1 ? `${ends.slice(0, -1).join(", ")} or ${ends.at(-1)}` : ends[0]}.`}`;
}
