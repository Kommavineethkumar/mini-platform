// The questions with answers that the reader asked and that are still open, as pure functions (no signals, no fetch): reading the
// Portal's answer (`GET /orgs/{o}/conversations/questions`) and what a row says. Which answers count is itemQuestionLogic.ts, as in
// the discussion itself; `inboxAsked.ts` does the reading and the closing.
import { parseMessage, type ContextsTree, type Message, type OrgNotification } from "@mini/types";
import { parseCoreDoc } from "@mini/types/coreRoom";
import { conversationPhrase, parseDiscussionTitle } from "@mini/types/itemDiscussion";
import { bare, itemKey, placeText, whenText, type InboxItem, type NoteWords } from "./inboxLogic";
import { myPicks, parsePickSlot, parseQuestion, questionLine, tallyOf, withoutPeople, type Question, type Slot, type Tally } from "./itemQuestionLogic";

export interface AskedQuestion {
  /** The question as a row that opens its discussion. */
  item: InboxItem & { note: Extract<OrgNotification, { kind: "message" }> };
  m: Message;
  q: Question;
  tally: Tally;
  /** People by id, as the Portal names them. */
  names: Readonly<Record<string, string>>;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
/** Who a message names, without agents. */
const people = (m: Message): string[] => [...new Set(m.mentions.flatMap((a) => (a.startsWith("user:") ? [a.slice(5)] : [])))];

/** The open ones, newest first as the Portal gives them. One that is closed, or not whole, is left out. */
export function parseAsked(raw: unknown, account: string, org: string, orgName: string, now: number): AskedQuestion[] {
  const from = isObj(raw) ? raw : {}, given = isObj(from.names) ? from.names : {};
  const names = Object.fromEntries(Object.entries(given).flatMap(([id, n]) => (str(n) ? [[id, str(n)]] : [])));
  return (Array.isArray(from.questions) ? from.questions : []).flatMap((x): AskedQuestion[] => {
    const m = isObj(x) ? parseMessage(x.message) : null, q = m && parseQuestion(m);
    if (!isObj(x) || !m || !q) return [];
    const slots: Slot[] = parseCoreDoc({ entries: x.entries }).entries.map(parsePickSlot), tally = tallyOf(m, q, slots, now);
    if (!tally.open) return [];
    const note: AskedQuestion["item"]["note"] = {
      id: `asked:${m.id}`, kind: "message", conversationId: m.conversation, messageId: m.id, title: str(x.title), body: m.body, sender: "",
      workspaceId: str(x.workspaceId) || null, projectId: str(x.projectId) || null, createdAt: m.at, readAt: m.at,
    };
    return [{ item: { key: itemKey(account, org, note.id), account, org, orgName, note }, m, q, tally, names }];
  });
}

export interface AskedView { key: string; title: string; status: string; /** Somebody answered, so there is something to close it with. */ canClose: boolean; label: string }

const list = new Intl.ListFormat("en");
/** This many people are named; more are a number. */
const NAMED = 2;
/** "Blue: 2, Green: 1": what was picked, the most first. */
export const pickedWords = (q: Question, t: Tally): string =>
  q.answers.map((a, i) => ({ a, n: t.picked[i].length })).filter((x) => x.n).sort((x, y) => y.n - x.n).map((x) => `${x.a}: ${x.n}`).join(", ");

/** What it was asked about: the item by its name where this Mini knows it, else the app it is in, else the conversation's own name. */
function aboutWords({ item }: AskedQuestion, words?: NoteWords): string {
  const title = item.note.title, app = title ? parseDiscussionTitle(title)?.appId : undefined, called = app && words?.app(app);
  return words?.item(item)?.trim() || (called ? `in ${called}` : conversationPhrase(title, words?.app) ? "" : title?.trim() ?? "");
}

/** What a row says: what was picked so far, who was asked by name and has not answered, and what it is about. */
export function askedView(tree: ContextsTree | null, a: AskedQuestion, me: string, now: number, words?: NoteWords): AskedView {
  const nameOf = (id: string): string => a.names[id] ?? "A teammate";
  const wait = people(a.m).filter((id) => id !== me && !myPicks(a.tally, id).length);
  const who = wait.length > NAMED ? `${wait.length} people` : list.format(wait.map(nameOf));
  const open = wait.length ? `${who} ${wait.length === 1 ? "has" : "have"} not answered yet` : a.tally.people ? "" : "No one has answered yet";
  const when = whenText(a.m.at, now).replace(/^Yesterday$/, "yesterday"), picked = pickedWords(a.q, a.tally), about = aboutWords(a, words);
  const parts = [picked, open, ...(picked && open ? [] : [`asked ${when}`]), about].filter(Boolean);
  // Who it is for is said below, so the names it starts with are left out.
  const title = questionLine(a.m, { ...a.q, text: withoutPeople(a.q.text) }, (address) => nameOf(bare(address.replace(/^user:/, ""))));
  // The dot ends a line, it does not start one.
  return { key: a.item.key, title, status: parts.join("\u00a0· "), canClose: a.tally.people > 0, label: `${title} ${parts.join(", ")}. ${placeText(tree, a.item)}.` };
}
