// Which tasks name a web page (`teamboard.page.links.v1`), for the Browser's count of what links to the page in front. Pure: the
// worker reads the board once, as the person asking, and everything here comes from that one answer.
import { pageLinksCollector, pagesIn, type PageLinks } from "@mini/sdk/page-links";
import { assigneeKind, visibleFields } from "./core";
import type { BoardData, FieldDef, Task } from "./core";
import { isDone } from "./widgets";

/** The fields that hold an address, or words a person writes. Hidden fields are not shown on the task, so they say nothing here. */
const linkFields = (defs: FieldDef[] | undefined): FieldDef[] => visibleFields(defs).filter((d) => d.type === "url");
const wordFields = (defs: FieldDef[] | undefined): FieldDef[] => visibleFields(defs).filter((d) => d.type === "text" || d.type === "longtext");

/** "Done", or the column and who has it: "In progress · Priya". */
function whereIs(t: Task, data: BoardData): string {
  if (isDone(t, data)) return "Done";
  const column = data.board.columns.find((c) => c.id === t.column)?.name ?? t.column;
  const who = assigneeKind(t) ? t.assigneeLabel : null;
  return who ? `${column} · ${who}` : column;
}

/** The board's tasks that name a page in a link field, the title, the notes (steps are lines of the notes) or a text field. */
export function boardPageLinks(data: BoardData | null): PageLinks {
  const found = pageLinksCollector();
  if (!data) return found.answer();
  const links = linkFields(data.board.fields), words = wordFields(data.board.fields);
  for (const t of data.tasks) {
    found.add(
      { id: t.id, title: t.title, kind: "Task", sub: whereIs(t, data), updatedAt: t.updatedAt, open: { view: "main", params: { task: t.id } } },
      // the link fields first: they are the task's own links, when there are more addresses than one thing may name
      [...links.map((d) => t.fields?.[d.id]), ...pagesIn(t.title), ...pagesIn(t.notes), ...words.flatMap((d) => pagesIn(t.fields?.[d.id]))],
    );
  }
  return found.answer();
}
