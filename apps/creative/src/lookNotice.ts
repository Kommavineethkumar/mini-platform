// Telling a teammate in their inbox that they were asked to look at something in a session, and the one who asked that they
// answered. The session's room only reaches people who have Creative open; so once the ask, or the answer, is saved, whoever wrote
// it posts one short message with a true mention to an open channel of the session, and the portal puts it in that person's inbox,
// as Notes does for a comment (apps/notes/src/notices) and Board for a task that is followed (apps/teamboard/src/follows.ts).
//
// The channel is read by everybody in the project, so the message never holds a card's words: a card may lie face down in a writing
// round. What the person typed for the other one is in it, and the dialog says so before the press.
import { mini, type MiniMessages } from "@mini/sdk";
import { mentionToken } from "@mini/sdk/conversations";
import { userAddress, type CollabScope } from "@mini/types";
import { itemLink } from "@mini/types/itemLink";
import type { Person } from "./model";

const APP = "dev.mini.creative";
const TITLE_CHARS = 60, WORDS_CHARS = 200;

export interface LookNotice { channel: string; body: string }
/** What there is to tell: that `to` is asked to look, or what `to`, who asked, got as an answer (`change`: null when it looks good). */
export type LookNews = { to: Person; about: "card" | "session" } & ({ asks: true; note?: string | undefined } | { asks: false; change: string | null });

const cut = (s: string, most: number): string => { const all = [...s]; return all.length > most ? `${all.slice(0, most - 1).join("").trimEnd()}…` : s; };
/** On one line, and naming nobody: the portal reads `@Name`, an address and `@{id}` as mentions too, and only `to` is told. */
export const plainWords = (s: string, most: number): string =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  cut(s.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u2069\s]+/g, " ").replace(/@\{/g, "{").replace(/(^|[^\p{L}\p{N}])@+/gu, "$1").trim(), most);

/** The channel is named so that the inbox reads as a sentence: "Asha mentioned you in the session “Launch names”". */
export const channelOf = (title: string): string => `the session “${plainWords(title, TITLE_CHARS) || "Untitled"}”`;

/** The message, or null for somebody who cannot be named in one. */
export function lookNotice(news: LookNews, session: { id: string; title: string }, scope: Pick<CollabScope, "workspaceId" | "projectId">): LookNotice | null {
  const address = userAddress(news.to.id);
  if (!address) return null;
  const typed = plainWords((news.asks ? news.note : news.change) ?? "", WORDS_CHARS), what = news.about === "card" ? "a card" : "this session";
  const words = news.asks ? `Please look at ${what}${typed ? `: ${typed}` : "."}` : typed ? `I looked at ${what} and would change something: ${typed}` : `I looked at ${what}: looks good.`;
  const link = itemLink({ app: APP, key: session.id, workspace: scope.workspaceId, ...(scope.projectId ? { project: scope.projectId } : {}) });
  return { channel: channelOf(session.title), body: `${mentionToken(address)} ${words}${link ? `\n${link}` : ""}` };
}

/** `mini.messages`, when this Mini has it: an older one does not, and then only Creative tells. */
const messagesApi = (): MiniMessages | undefined => (mini as { messages?: MiniMessages }).messages;
export const canTell = (): boolean => !!messagesApi();
const bare = (id: string): string => id.slice(id.lastIndexOf("/") + 1);

/** Posts it once. False when it was not sent; true also while it waits for the connection, and when there is nobody to tell. */
export async function tellLook(news: LookNews, session: { id: string; title: string }, scope: CollabScope): Promise<boolean> {
  const messages = messagesApi(), from = scope.self ? userAddress(scope.self.id) : null, notice = lookNotice(news, session, scope);
  if (!messages || !from || !notice || !scope.account || news.to.id === scope.self?.id) return true;
  try {
    const api = messages.at({ account: scope.account, org: scope.orgId });
    const where = scope.projectId ? { kind: "project" as const, id: bare(scope.projectId) } : { kind: "workspace" as const, id: bare(scope.workspaceId) };
    const { id } = await api.create({ kind: "channel", title: notice.channel, scope: where, members: [], open: true, from });
    const to = api.open(id);
    try { await to.send({ body: notice.body, from }); } finally { to.close(); }
    return true;
  } catch { return false; }
}
