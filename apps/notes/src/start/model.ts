// The start page: what of a person's notes stands on it. Pure: no SDK, no DOM.
import { plain, type Card } from "../cards/model";
import type { NoteView } from "../core";
import { daysBetween, weekEnd, whenOf, type Todo } from "../todos/model";

/** The note changed last, and the few before it. Pinned ones have a place of their own further down, unless one is the last. */
export function carryOn(notes: readonly NoteView[], skip: ReadonlySet<string>, most = 3): { lead: NoteView | undefined; rest: NoteView[] } {
  const [lead, ...others] = notes.filter((n) => !skip.has(n.id)).sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
  return { lead, rest: others.filter((n) => !n.pinned).slice(0, most) };
}
export const pinsOf = (notes: readonly NoteView[], skip: ReadonlySet<string>, most = 6): NoteView[] => notes.filter((n) => n.pinned && !skip.has(n.id)).slice(0, most);

export interface Due { items: Todo[]; /** Due as well, and not shown. */ more: number }
/** Something this late was not forgotten yesterday: it waits on the To-dos page, and does not greet the person every morning. */
const LATE = 60;
/** What is due: today's first, then what is late (the newest first), then the rest of the week. Nothing without a date. */
export function dueSoon(todos: readonly Todo[], today: string, firstDay: number, most = 5): Due {
  const end = weekEnd(today, firstDay), rank = { today: 0, overdue: 1, week: 2, later: 3, none: 4 };
  const near = todos.flatMap((t) => { const when = whenOf(t.due, today, end); return t.due !== null && rank[when] < 3 && (when !== "overdue" || daysBetween(t.due, today) <= LATE) ? [{ t, when, due: t.due }] : []; });
  near.sort((a, b) => rank[a.when] - rank[b.when] || (a.when === "overdue" ? b.due.localeCompare(a.due) : a.due.localeCompare(b.due)));
  return { items: near.slice(0, most).map((n) => n.t), more: Math.max(0, near.length - most) };
}

/** The first words under a note's title, as its card has them. Its to-dos only when it has nothing else: how many are open is said beside them. */
export function openingOf(card: Pick<Card, "blocks">): string {
  const words = (tasks: boolean) => card.blocks.flatMap((b) => (b.k === "code" || b.k === "table" || (b.k === "task") !== tasks || (b.k === "task" && b.done) ? [] : [plain(b.text).trim()])).filter(Boolean);
  const said = words(false).join(" ") || words(true).join(", ");
  return said.length > 320 ? `${said.slice(0, 320)}…` : said;
}
