// Telling a teammate whose Agent is closed. A shared room only reaches people who have the Agent open, so once a suggestion, a
// correction, an answer, an update or an ask is saved, its writer's Mini posts one short message with a true mention to an open channel, and the
// portal puts it in that person's inbox, as Notes and Creative do. docs/design/agent-shared-chats.md
//
// The message stays after sharing stops, and everyone in the workspace or project can read the channel. So it only ever says what
// kind of thing happened, with a link that opens nothing for someone who can't see the chat: never a chat's name or a word of it.
//
// Each person has channels of their own. Sending reads everything before it for the sender, so in a channel for all, someone who
// told a teammate something would lose what they had not read themselves.
import type { MiniMessages } from "@mini/sdk";
import { mentionToken } from "@mini/sdk/conversations";
import { type CollabScope, userAddress } from "@mini/types";
import { itemLink, parseItemLink } from "@mini/types/itemLink";
import { isAskKey } from "./asks";
import { cleanLine, type Person } from "./shared";

const APP = "dev.mini.agent", NAME_CHARS = 60, PAGE = 100, PAGES = 5;
/** What just came may be ahead of the room it is about, so it is left alone this long. */
export const YOUNG_MS = 20_000;

export type News = "suggested" | "finished" | "wrong" | "answered" | "updated" | "asked" | "cant" | "shown" | "question" | "ended";
/** Whose channel it goes in: about the person's shared chats, their questions, the chats they follow, what they are asked to do, chats they were pointed to, or questions put to them. */
export type About = "chats" | "questions" | "follows" | "steps" | "shown" | "asks";
const WORDS: Record<News, string> = {
  suggested: "Suggested a message for your chat.",
  finished: "Finished a step in your chat.",
  wrong: "Said that an answer in your chat isn't right.",
  answered: "Answered your question.",
  updated: "Updated a chat you follow.",
  asked: "Asked you to take on a step of a shared chat.",
  cant: "Can't take on the step you asked for.",
  shown: "Wants you to see a shared chat.",
  question: "Would like you to answer a question.",
  ended: "Says how a question you answered ended.",
};
const plainName = (name: string) => cleanLine(name, NAME_CHARS) || "Someone";
/** Named so that the inbox reads as a sentence: "Ben mentioned you in chats shared by Asha". */
export const chatsOf = (name: string): string => `chats shared by ${plainName(name)}`;
export const questionsOf = (name: string): string => `questions from ${plainName(name)}`;
export const followsOf = (name: string): string => `chats ${plainName(name)} follows`;
export const stepsOf = (name: string): string => `steps for ${plainName(name)}`;
export const shownOf = (name: string): string => `chats for ${plainName(name)}`;
export const asksFor = (name: string): string => `questions for ${plainName(name)}`;
/**
 * Two people with one name would share a channel, and whoever writes there has read it. So each has one of their own towards the
 * other, by the order of their ids.
 */
const callOf = (to: Person, from: Person): string => plainName(to.name) !== plainName(from.name) ? to.name : `${plainName(to.name)} (${to.id < from.id ? 1 : 2})`;
const TITLES: Record<About, (name: string) => string> = { chats: chatsOf, questions: questionsOf, follows: followsOf, steps: stepsOf, shown: shownOf, asks: asksFor };
const ABOUT: Partial<Record<News, About>> = { answered: "questions", updated: "follows", asked: "steps", shown: "shown", question: "asks", ended: "asks" };
/** Someone the list of members has no name for can be picked too, and is told as "a teammate". */
const PICKED: readonly About[] = ["steps", "shown", "asks"];

type Scope = Pick<CollabScope, "account" | "orgId" | "workspaceId" | "projectId" | "self">;
type Api = Pick<MiniMessages, "at">;
const bare = (id: string) => id.slice(id.lastIndexOf("/") + 1);
const placeOf = (s: Scope) => s.projectId ? { kind: "project" as const, id: bare(s.projectId) } : { kind: "workspace" as const, id: bare(s.workspaceId) };

/** The message about a shared chat or a question, by its key, or null for someone who can't be named in one. */
export function tellText(to: Person, news: News, key: string, scope: Scope): string | null {
  const who = userAddress(to.id), link = itemLink({ app: APP, key, workspace: scope.workspaceId, ...(scope.projectId ? { project: scope.projectId } : {}) });
  return who && link ? `${mentionToken(who)} ${WORDS[news]}\n${link}` : null;
}

/** Tell them, once what it is about is saved. False when they could not be told, which takes nothing back. */
export async function tellPerson(messages: Api | undefined, scope: Scope, to: Person, news: News, key: string): Promise<boolean> {
  if (!messages || !scope.account || !scope.self || to.id === scope.self.id) return true;
  const from = userAddress(scope.self.id), body = tellText(to, news, key, scope);
  if (!from || !body) return true;
  try {
    const api = messages.at({ account: scope.account, org: scope.orgId });
    const { id } = await api.create({ kind: "channel", title: TITLES[ABOUT[news] ?? "chats"](callOf(to, scope.self)), scope: placeOf(scope), members: [], open: true, from });
    const channel = api.open(id);
    try { await channel.send({ body, from }); } finally { channel.close(); }
    return true;
  } catch { return false; }
}

/** The shared chat or question a message of ours is about. */
const keyIn = (body: string): string | undefined => {
  const link = parseItemLink(body.slice(body.lastIndexOf("\n") + 1).trim());
  return link?.app === APP ? link.key : undefined;
};

/**
 * What was dealt with in the Agent is read in the inbox too: this person's notices about `about`, up to the first one that still
 * waits. Resolves to true when a notice was too new to judge, so it is worth another look.
 */
export async function clearTold(messages: Api | undefined, scope: Scope, about: About, names: readonly string[], waits: (key: string, /** When the notice came. */ at: number) => boolean, now = Date.now()): Promise<boolean> {
  const me = scope.self && userAddress(scope.self.id);
  if (!messages || !scope.account || !me) return false;
  const api = messages.at({ account: scope.account, org: scope.orgId }), at = placeOf(scope);
  // Someone without a name in the list of members is asked as "a teammate".
  const called = [...names, scope.self?.name ?? "", ...(PICKED.includes(about) ? ["a teammate"] : [])];
  const titles = new Set(called.flatMap((n) => [n, `${plainName(n)} (1)`, `${plainName(n)} (2)`]).map(TITLES[about]));
  const all = (await api.conversations({ kind: "channel" })).filter((c) => c.open && c.unread > 0 && c.title !== undefined && titles.has(c.title) && c.scope.kind === at.kind && bare(c.scope.id) === at.id);
  let again = false;
  for (const c of all) {
    const channel = api.open(c.id), start: number = c.mine.find((m) => m.address === me)?.readSeq ?? c.head - c.unread;
    try {
      let read: number = start, held = false;
      for (let page = 0; page < PAGES && !held && read < c.head; page++) {
        const some = (await channel.history(read, PAGE)).flatMap((m) => "seq" in m && typeof m.seq === "number" && m.seq > read ? [m] : []).sort((a, b) => a.seq - b.seq);
        if (!some.length) break;
        for (const m of some) {
          if (m.mentions.includes(me)) {
            const key = keyIn(m.body), young = now - m.at < YOUNG_MS;
            // Whatever else someone wrote here by hand is theirs to read.
            if (key === undefined || isAskKey(key) !== (about === "questions" || about === "asks") || waits(key, m.at) || young) { held = true; again ||= young; break; }
          }
          read = m.seq;
        }
      }
      if (read > start) await channel.markRead({ seq: read });
    } finally { channel.close(); }
  }
  return again;
}
