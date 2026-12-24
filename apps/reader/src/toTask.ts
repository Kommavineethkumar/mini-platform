// "Add to a task…" for the open PDF: Board asks which task, and the task then has a link that opens the PDF here at the page that was
// being read. Only its path, page and title travel, none of its words, and Board keeps the link where only this person sees it.
// A PDF picked from the computer has no path, so there is nothing to open again and no row. Pure.
import { taskLink, type TaskLink } from "@mini/sdk/taskLink";

export const toTask = (doc: { title: string; path: string; page: number }): TaskLink | null =>
  (doc.path ? taskLink(doc.title || doc.path.slice(doc.path.lastIndexOf("/") + 1), { view: "main", params: { path: doc.path, page: doc.page } }) : null);
