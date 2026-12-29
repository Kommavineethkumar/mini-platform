// Being asked for access, from the inbox: the question carries the place it is about in its subject, so whoever looks after that place
// can answer it where it is. The subject only says which place to look at. What is offered comes from the Portal's own lists, about
// whoever really wrote the message, and is done with this person's own rights.
import { parseMessage, type CollabScope, type Message } from "@mini/types";
import { api } from "../api/client";
import { bare, type InboxItem } from "./inboxLogic";
import { teamOfRow } from "./itemDiscussions";
import { sameRead } from "./sameRead";
import { deedsFor, namesOf, type Deed } from "./whoCanSee";
import { ACCESS_SUBJECT, readLists } from "./whoCanSeeStore";

/** The place a subject names, or null for any other message. */
export function placeAsked(subject: string | undefined): { workspaceId: string; projectId?: string } | null {
  const m = subject?.startsWith(ACCESS_SUBJECT) ? /^([\w-]{1,64})(?:\/([\w-]{1,64}))?$/.exec(subject.slice(ACCESS_SUBJECT.length)) : null;
  return m ? { workspaceId: m[1], ...(m[2] ? { projectId: m[2] } : {}) } : null;
}

export interface AccessAsked { scope: CollabScope; deed: Deed }
/** Whether a row can hold such a question: something written to the reader alone. */
export const mayAskAccess = (it: InboxItem): boolean => it.note.kind === "message" && "why" in it.note && it.note.why === "direct";

/** The last messages of the conversation in this row, the oldest first. What looks for something in them shares one read. */
export async function lastSaid(it: InboxItem): Promise<Message[]> {
  if (it.note.kind !== "message") return [];
  const path = `orgs/${encodeURIComponent(it.org)}/conversations/${encodeURIComponent(it.note.conversationId)}/messages?limit=30`;
  const r = await sameRead(`${it.account} ${path}`, () => api.portal<{ messages?: unknown[] }>(it.account, "GET", path));
  return (Array.isArray(r?.messages) ? r.messages : []).map(parseMessage).filter((m) => m !== null).sort((a, b) => a.seq - b.seq);
}

/** What the reader can do about the question in this row. Null when it asks for nothing, when it was answered or granted already, or when it is not the reader's to give. */
export async function readAccessAsked(it: InboxItem, me: string): Promise<AccessAsked | null> {
  if (!mayAskAccess(it) || it.note.kind !== "message") return null;
  const said = await lastSaid(it);
  // An answer of the reader's ends it: what was asked before that is over.
  const answered = said.map((m) => m.from).lastIndexOf(`user:${me}` as Message["from"]);
  const asked = said.slice(answered + 1).filter((m) => !m.removed && placeAsked(m.subject)).pop(), at = placeAsked(asked?.subject), from = /^user:([^@/]+)$/.exec(asked?.from ?? "")?.[1];
  const scope = at && from ? teamOfRow({ account: it.account, org: it.org, note: { ...it.note, workspaceId: at.workspaceId, projectId: at.projectId ?? null } }) : null;
  if (!scope || !from || (at?.projectId && scope.kind !== "project")) return null;
  const deed = deedsFor(await readLists(scope), namesOf(scope), bare(scope.self?.id ?? me), from).find((d) => d.kind === "let");
  return deed ? { scope, deed } : null;
}
