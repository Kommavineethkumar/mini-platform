// What a message becomes when someone adds it to an app (docs/design/collaboration-framework.md, "Work from a message"): the words
// it starts with, and the link that leads back. A board is read by people who may not be in the conversation, so a task gets the
// link and nothing about who wrote it, where, or what else it said. The link opens the message only for someone who can read it.
import { lineToKeep, draftOf, keepProblem, TITLE_MAX, USUAL_TIME } from "@mini/briefs";
import { previewText, splitItems, type Names } from "@mini/sdk/conversations";
import type { Address, ChatMessage, Conversation, Message } from "@mini/types";
import { itemLink } from "@mini/types/itemLink";
import { bare } from "./util";

export type AddAs = "task" | "event" | "note";
export interface Draft { title: string; day: string; time: string }
/** The board a task goes on. */
export interface BoardAt { workspace: string; project?: string }

const KEY = /^message:([A-Za-z0-9_-]{1,50})\/([A-Za-z0-9_-]{1,50})$/;
/** The message a shared item's key names, or undefined. */
export function messageOfKey(key: string): { conversation: string; message: string } | undefined {
  const m = KEY.exec(key);
  return m?.[1] && m[2] ? { conversation: m[1], message: m[2] } : undefined;
}

/** The way back to a message, or null for one no link can name. `at` is where whoever follows it has to be. */
export function messageLink(conversation: string, message: string, at: BoardAt): string | null {
  const key = `message:${conversation}/${message}`;
  if (!messageOfKey(key)) return null;
  return itemLink({ app: "dev.mini.portal", view: "main", key, workspace: at.workspace, ...(at.project ? { project: at.project } : {}) });
}

/** What the form starts with: the line the message is most about, or the words selected in it. */
export function startOf(m: Message, names: Names, today: string, said = ""): Draft {
  const words = { ...m, body: splitItems(m.body).text }, line = lineToKeep(words, today);
  const { title, day, time } = line ? draftOf(words, line, names, today) : { title: "", day: "", time: USUAL_TIME };
  const picked = said.replace(/\s+/g, " ").trim();
  return { title: picked && previewText(words.body, names, Number.MAX_SAFE_INTEGER).includes(picked) ? picked.slice(0, TITLE_MAX.task) : title, day, time };
}

/** Why it cannot be added yet, or null. */
export const addProblem = (as: AddAs, d: Draft, now = new Date()): string | null =>
  as === "note" ? (d.title.trim() ? null : "Write what to keep.") : keepProblem({ as, title: d.title, day: d.day, time: d.time }, now);

/** A task's notes: the way back only. */
export const backLine = (link: string | null): string => (link ? `From a message: ${link}` : "");

/** A note is the person's own, so it keeps the message as it was written, who wrote it, and the way back. */
export function noteText(title: string, m: Message, who: string, names: Names, link: string | null): string {
  const said = splitItems(m.body).text.split("\n").map((l) => `> ${previewText(l, names, Number.MAX_SAFE_INTEGER)}`.trimEnd());
  const same = said.length === 1 && said[0] === `> ${title.trim()}`;
  return [title.trim(), ...(same || !m.body.trim() ? [] : ["", ...said]), "", `${who} wrote this in Messages.${link ? ` ${link}` : ""}`].join("\n");
}

/** `workspace:<id>` or `project:<id>`, as the choice of place is kept, as a board. */
export function boardAt(scope: string, workspaces: readonly { id: string; projects?: readonly { id: string }[] | undefined }[]): BoardAt | null {
  const at = scope.indexOf(":"), id = scope.slice(at + 1);
  if (scope.slice(0, at) === "workspace") return workspaces.some((w) => bare(w.id) === id) ? { workspace: id } : null;
  const w = workspaces.find((x) => x.projects?.some((p) => bare(p.id) === id));
  return w ? { workspace: bare(w.id), project: id } : null;
}

/** The board to start on: the conversation's own, else the workspace that is open, else the first. */
export function usualBoard(c: Pick<Conversation, "scope"> | null, open: string, options: readonly { value: string }[]): string {
  const own = !c || c.scope.kind === "org" ? "" : `${c.scope.kind}:${bare(c.scope.id)}`;
  return [own, `workspace:${bare(open)}`].find((v) => options.some((o) => o.value === v)) ?? options[0]?.value ?? "";
}

/** The people here a task can be for: this portal's own, the reader first. */
export const forWhom = (members: readonly Address[], me: Address): Address[] =>
  [...new Set([me, ...members])].filter((a) => /^user:[^@]+$/.test(a));

/** The message whose button Tab stops at: the newest that is really there. */
export const newestOf = (items: readonly ChatMessage[]): string | undefined => {
  for (let i = items.length - 1; i >= 0; i--) { const m = items[i]; if (m && !m.pending && !m.notice) return m.id; }
  return undefined;
};
