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
/** The same, with the task itself and its due date, for "How is it going?". `named`: with the name of its column, which an answer ends with. */
export const goingPorts = (account: string, task: string, named = false): GoingPorts<TaskRead["task"]> => {
  const t = api.answersFor(account);
  const read = async () => {
    const r = await t.read(task), at = r.task;
    if (!named || !at.workspaceId || at.columnName) return r;
    // A board that cannot be read takes nothing from the answer but the words for where the task is.
    const board = await t.columns({ workspaceId: at.workspaceId, projectId: at.projectId ?? null }).catch(() => null);
    const name = board?.columns.find(c => c.id === at.column)?.name;
    return name ? { ...r, task: { ...at, columnName: name } } : r;
  };
  return { ...commentPorts(account, task), read: () => api.withFreshPortalReads(read), setDue: (due, from) => t.setDue(task, due, from) };
};
