// Tasks out of a table: the CSV files of Asana, Todoist, Jira, Linear and GitHub, Board's own, and any other table with a column
// that names the task. The person can say which column is what when the file is not from a tool Board knows. Pure.
//
// Header names are written from memory of each tool's export (December 2026) and compared without case, spaces and marks.
import { columnKey, type CsvTable, readTable, unguard } from "@mini/bring/csv";
import { Basket, type Brought, ITEMS_MAX, type ReadChoices, some, type Step, type TableRole, type TableRoles, type Tool } from "./bringBasket";
import { type DayRules, dayOrder, readDay } from "./bringDates";
import { listed, oneLine, webAddress } from "./bringText";
import { DONE_WORDS, guessKind } from "./bringStatus";
import { ID_COLUMN, splitLabels } from "./bringExport";

const NAMES: Record<TableRole | "id" | "done" | "people" | "link" | "archived", readonly string[]> = {
  title: ["title", "task name", "name", "task", "summary", "subject", "card name", "card title", "issue title", "item", "content", "to do", "todo", "issue", "card"],
  status: ["status", "state", "section/column", "column", "list", "list name", "section", "stage", "bucket name", "bucket", "board column", "progress", "group"],
  due: ["due date", "due", "date due", "due on", "deadline", "target date", "finish date", "end date", "date"],
  notes: ["notes", "description", "details", "body", "note", "desc", "card description"],
  labels: ["labels", "tags", "label", "categories", "category", "tag"],
  priority: ["priority", "importance", "urgency"],
  id: ["issue key", "task id", "card id", "uuid", "id", "key"],
  done: ["completed at", "completed", "is completed", "done", "complete", "finished", "date completed", "completion date"],
  people: ["assignee", "assigned to", "assignees", "owner", "responsible", "person", "members"],
  link: ["url", "link", "html url"],
  archived: ["archived", "is archived"],
};
/** Columns that say nothing a person would miss: the tool's own ids and stamps. */
const QUIET = /(^|[^a-z])(id|ids|uuid|key|created|updated|modified|triaged|started|canceled|cancelled|viewed|timezone|date_lang|author|creator|reporter|resolved|email|url|type|projects?|teams?)($|[^a-z])|^(number|column index)$/i;

const has = (t: CsvTable, ...names: string[]): boolean => names.every((n) => t.find(n) >= 0);
function toolOf(t: CsvTable): Tool {
  if (has(t, "title", "status", ID_COLUMN)) return "mini";
  if (has(t, "type", "content", "indent")) return "todoist";
  if (has(t, "name", "section/column") && t.find("task id", "completed at") >= 0) return "asana";
  if (has(t, "summary", "issue key")) return "jira";
  if (has(t, "id", "team", "title", "status") && t.find("creator", "cycle number", "estimate") >= 0) return "linear";
  return "table";
}
/** Every column with this name: Jira writes "Labels" and "Comment" once for each one a task has. */
const everyColumn = (t: CsvTable, name: string): number[] => t.columns.flatMap((c, i) => (columnKey(c) === columnKey(name) ? [i] : []));

const isYes = (cell: string): boolean => !!cell && !/^(no|false|0|-|n|none)$/i.test(cell);
/** The column a person would call the name of the task: the first with mostly words in it. */
function wordsColumn(t: CsvTable): number {
  const first = t.rows.slice(0, 50);
  return t.columns.findIndex((_c, i) => first.filter((r) => /\p{L}{2}/u.test(r.cells[i] ?? "")).length * 2 > first.length);
}

/** "Buy milk @errands @home": Todoist writes a task's labels at the end of its name. */
function labelsAtEnd(content: string): { title: string; labels: string[] } {
  const labels: string[] = [];
  let title = content.trim();
  for (;;) {
    const m = /^(.*\S)\s+@([^\s@]{1,60})$/s.exec(title);
    if (!m?.[1] || !m[2]) return { title, labels };
    labels.unshift(m[2].replaceAll("_", " "));
    title = m[1];
  }
}

const TODOIST_PRIORITY = new Map([["1", "Urgent"], ["2", "High"], ["3", "Medium"]]);
interface Open { title: string; id?: string; body: string; steps: Step[]; list: string; due: ReturnType<typeof readDay>; dueWords: string; priority: string; labels: string[]; people: string[]; comments: number }

/** A Todoist project: sections and tasks in order, a sub-task by its indent, a comment as a row under its task. */
function todoist(t: CsvTable, name: string, rules: DayRules): Brought {
  const b = new Basket("todoist", name, rules.dayFirst);
  const at = { type: t.find("type"), content: t.find("content"), more: t.find("description"), priority: t.find("priority"), indent: t.find("indent"), date: t.find("date"), who: t.find("responsible"), length: t.find("duration") };
  const cell = (cells: string[], i: number): string => (i < 0 ? "" : (cells[i] ?? "").trim());
  let section = "", open: Open | null = null, last: Step | null = null, seen = 0;
  const close = (): void => {
    if (open) b.add({ ...open, lost: some({ comments: open.comments }) });
    open = null; last = null;
  };
  for (const { cells } of t.rows) {
    const type = cell(cells, at.type).toLowerCase(), content = cell(cells, at.content);
    if (type === "section") { close(); section = content; continue; }
    if (type === "note") { if (open) (open as Open).comments++; continue; }
    if (type !== "task") continue;
    if (seen++ >= ITEMS_MAX) { b.out.more = true; break; }
    const { title, labels } = labelsAtEnd(content), words = cell(cells, at.date), due = readDay(words, rules);
    if (Number(cell(cells, at.indent)) > 1 && open) {
      // A sub-task is a step of its task. What it had of its own that a step has no place for is said in words.
      const own = [labels.map((l) => `@${l}`).join(" "), words && `due ${words}`].filter(Boolean).join(", ");
      last = { text: own && title ? `${title} (${own})` : title, done: false, more: cell(cells, at.more) };
      (open as Open).steps.push(last);
      continue;
    }
    close();
    open = { title, body: cell(cells, at.more), steps: [], list: section, due, dueWords: due ? "" : words, priority: TODOIST_PRIORITY.get(cell(cells, at.priority)) ?? "", labels, people: [cell(cells, at.who).replace(/\s*\(\d+\)$/, "")], comments: 0 };
  }
  close();
  return b.out;
}

export function tableTasks(raw: string, fileName: string, c: ReadChoices): Brought | null {
  const t = readTable(raw), tool = toolOf(t);
  if (!t.columns.length || (t.columns.length === 1 && !t.rows.length)) return null;
  const file = fileName.replace(/\.[^.]*$/, "");
  const roles: TableRoles = {
    title: t.find(...NAMES.title), status: t.find(...NAMES.status), due: t.find(...NAMES.due), notes: t.find(...NAMES.notes), labels: t.find(...NAMES.labels), priority: t.find(...NAMES.priority),
  };
  if (roles.title < 0) roles.title = wordsColumn(t);
  // A tool's own columns are known. In any other table the person may say what is what.
  if (tool === "table") for (const role of Object.keys(roles) as TableRole[]) { const said = c.roles?.[role]; if (said !== undefined && Number.isInteger(said) && said >= -1 && said < t.columns.length) roles[role] = said; }
  const order = dayOrder(roles.due < 0 && tool !== "todoist" ? [] : t.rows.map((r) => r.cells[tool === "todoist" ? t.find("date") : roles.due] ?? ""));
  const rules: DayRules = { today: c.today, dayFirst: order.dayFirst ?? c.dayFirst ?? true };
  const finish = (out: Brought): Brought => {
    out.damagedFrom = t.unclosedAt ?? null;
    out.unclearDate = order.unclear;
    return out;
  };
  if (tool === "todoist") return finish(todoist(t, file, rules));

  const mini = tool === "mini", b = new Basket(tool, mini ? "" : file, rules.dayFirst);
  if (tool === "table") b.out.table = { columns: t.columns, roles, open: true };
  const cellOf = (cells: string[], i: number): string => (i < 0 ? "" : mini ? unguard(cells[i] ?? "") : (cells[i] ?? ""));
  const free = (i: number): number => (Object.values(roles).includes(i) ? -1 : i);
  const at = {
    id: tool === "table" ? free(t.find(...NAMES.id)) : mini ? t.find(ID_COLUMN) : tool === "linear" ? t.find("uuid", "id") : t.find(...NAMES.id),
    done: mini ? -1 : free(t.find(...NAMES.done)), people: mini ? -1 : free(t.find(...NAMES.people)), link: mini ? -1 : free(t.find(...NAMES.link)), archived: mini ? -1 : t.find(...NAMES.archived),
    parent: tool === "asana" ? t.find("parent task") : -1, over: tool === "linear" ? t.find("parent issue") : tool === "jira" ? t.find("parent summary", "parent key", "parent") : -1,
    kind: tool === "jira" ? t.find("status category") : -1,
  };
  const labelColumns = roles.labels < 0 ? [] : tool === "jira" ? everyColumn(t, t.columns[roles.labels] ?? "") : [roles.labels];
  const commentColumns = tool === "table" ? [] : everyColumn(t, "comment"), fileColumns = tool === "table" ? [] : everyColumn(t, "attachment");
  const kinds = new Map<string, "todo" | "doing" | "done">();

  // Asana writes a sub-task as a row that names its task. Rows with the same name go to the first of them.
  const rows = t.rows.slice(0, ITEMS_MAX), steps = new Map<number, Step[]>(), rootOf = new Map<string, number>(), under = new Set<number>();
  b.out.more = t.rows.length > ITEMS_MAX;
  if (at.parent >= 0) {
    rows.forEach((r, i) => { const n = oneLine(r.cells[roles.title] ?? ""); if (n && !oneLine(r.cells[at.parent] ?? "") && !rootOf.has(n)) rootOf.set(n, i); });
    rows.forEach((r, i) => {
      const n = oneLine(r.cells[roles.title] ?? ""), root = rootOf.get(oneLine(r.cells[at.parent] ?? ""));
      if (!n || root === undefined || root === i) return;
      const due = cellOf(r.cells, roles.due).trim();
      steps.set(root, [...(steps.get(root) ?? []), { text: due ? `${n} (due ${due})` : n, done: isYes(cellOf(r.cells, at.done).trim()), more: cellOf(r.cells, roles.notes) }]);
      under.add(i);
      // A sub-task of a sub-task is a step of the same task.
      if (!rootOf.has(n)) rootOf.set(n, root);
    });
  }

  rows.forEach(({ cells }, i) => {
    if (under.has(i)) return;
    const get = (n: number): string => cellOf(cells, n).trim();
    const title = get(roles.title), list = get(roles.status), words = get(roles.due), due = readDay(words, rules);
    const doneCell = get(at.done), stateDone = /^\d+%?$/.test(doneCell) ? /^100%?$|^1$/.test(doneCell) : isYes(doneCell);
    const link = webAddress(get(at.link)), id = get(at.id), over = get(at.over);
    if (at.kind >= 0) { const kind = guessKind(get(at.kind)); if (list && kind && kind !== "off") kinds.set(oneLine(list), kind); }
    // The number of a row in one table says little about a row in another, so it counts only together with the name.
    const key = !id ? "" : tool === "table" ? `${id}\n${title}` : id;
    b.add({
      ...(key ? { id: key } : link ? { id: link } : {}), title, body: cellOf(cells, roles.notes), steps: steps.get(i) ?? [],
      extra: [...(tool === "jira" && id ? [`Jira: ${id}`] : tool === "linear" && get(t.find("id")) ? [`Linear: ${get(t.find("id"))}`] : []), ...(over ? [`Part of: ${over}`] : []), ...(link ? [link] : [])],
      // A state that only says "done" is no list.
      list, done: stateDone && !(at.done >= 0 && columnKey(t.columns[at.done] ?? "") === "started"), archived: isYes(get(at.archived)),
      due, ...(words && !due ? { dueWords: words } : {}), priority: get(roles.priority).replace(/^(no priority|none|normal)$/i, ""),
      labels: mini ? splitLabels(cellOf(cells, roles.labels)) : labelColumns.flatMap((n) => (tool === "jira" ? get(n).split(/\s+/) : get(n).split(/[,;|]/))),
      people: at.people < 0 ? [] : get(at.people).split(/[,;]/),
      lost: some({ comments: commentColumns.filter((n) => get(n)).length, files: fileColumns.filter((n) => get(n)).length }),
    });
  });
  b.out.kinds = kinds;
  const used = new Set([...Object.values(roles), ...Object.values(at), ...labelColumns, ...commentColumns, ...fileColumns]);
  const unread = t.columns.filter((name, i) => name && !used.has(i) && !QUIET.test(name) && !(mini && name === "Checklist") && !DONE_WORDS.has(columnKey(name)) && rows.some((r) => (r.cells[i] ?? "").trim()));
  b.out.columnsLeft = [...new Set(unread)];
  return finish(b.out);
}

/** "Estimate, Sprint and 3 more". */
export const columnWords = (names: readonly string[]): string => (names.length > 4 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : listed(names));
