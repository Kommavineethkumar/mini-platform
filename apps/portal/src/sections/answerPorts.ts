// What the answers in a row share: the names they can say, and a task's comments read and written as one account.
import * as api from "../portal";
import type { CommentPorts, TaskRead } from "../answerHere";
import type { GoingPorts } from "@mini/briefs/going";
import type { Session } from "../session";
import { bare } from "../util";

/** The people a row can name: the reader, the ones its records name, and the roster where the page has loaded it. */
export const namesOf = (s: Session, known: readonly { id: string; name: string }[] = []) => (id: string) =>
  id === bare(s.me.user.id) ? s.me.user.name : known.find(p => p.id === id)?.name ?? s.people.find(p => p.userId === id)?.name;

/** A read here is always a new one: it decides whether something was sent. */
export const commentPorts = (account: string, task: string): CommentPorts => {
  const t = api.answersFor(account);
  return { comments: () => api.withFreshPortalReads(() => t.comments(task)), comment: (body, parentId) => t.comment(task, body, parentId) };
};
/** The same, with the task itself and its due date, for "How is it going?". */
export const goingPorts = (account: string, task: string): GoingPorts<TaskRead["task"]> => {
  const t = api.answersFor(account);
  return { ...commentPorts(account, task), read: () => api.withFreshPortalReads(() => t.read(task)), setDue: (due, from) => t.setDue(task, due, from) };
};
