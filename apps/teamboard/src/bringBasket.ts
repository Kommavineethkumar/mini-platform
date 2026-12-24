// What every reader of another tool's file fills (bringRead.ts, bringTable.ts): the tasks, cleaned the same way whatever the
// tool, and what was left out on the way. Pure.
import type { ReadDay } from "./bringDates";
import { cutTo, lines, markOf, NOTES_MAX, oneLine, TITLE_MAX } from "./bringText";

export type Tool = "mini" | "trello" | "asana" | "todoist" | "jira" | "linear" | "github" | "google" | "microsoft" | "table";
export const TOOL_NAMES: Record<Tool, string> = {
  mini: "Board", trello: "Trello", asana: "Asana", todoist: "Todoist", jira: "Jira", linear: "Linear", github: "GitHub",
  google: "Google Tasks", microsoft: "Microsoft To Do", table: "a spreadsheet",
};

/** Characters in a file. Said before anything in it is read. */
export const TEXT_MAX = 30 * 1024 * 1024;
/** Tasks and sub-tasks looked at in one file. */
export const ITEMS_MAX = 10_000;

/** What a task had that a board has no place for. */
export type LostKind = "comments" | "files" | "times" | "starts" | "fields" | "cut" | "labels" | "priority" | "names";
export type Lost = Partial<Record<LostKind, number>>;

/** One task as the other tool had it. */
export interface Item {
  /** The same task in a later file has the same key. */
  key: string;
  title: string;
  notes: string;
  /** The list, section or status it was in; "" for none. */
  list: string;
  done: boolean;
  archived: boolean;
  due: string | null;
  /** In the tool's own word; "" for none. */
  priority: string;
  labels: string[];
  lost: Lost;
}
export type LeftReason = "untitled" | "twice" | "pull" | "archived" | "list" | "full" | "later";
export interface Left { title: string; reason: LeftReason }

/** Which column of a table is what; -1 for none. */
export type TableRole = "title" | "status" | "due" | "notes" | "labels" | "priority";
export type TableRoles = Record<TableRole, number>;
export interface TableRead { columns: string[]; roles: TableRoles; /** A person may say what is what: the file is not from a tool Board knows. */ open: boolean }

export interface Brought {
  tool: Tool;
  /** What the board or the list is called, or "" when the file does not say. */
  name: string;
  items: Item[];
  /** The lists with something in them, in the tool's own order. */
  lists: string[];
  /** What the tool itself says about a list: Jira gives every status one of three kinds. */
  kinds: ReadonlyMap<string, "todo" | "doing" | "done">;
  left: Left[];
  /** Columns with something in them that no task has a place for. */
  columnsLeft: string[];
  /** Tasks with a person's name kept in the notes, and dates that are kept there as words. */
  people: number;
  dateWords: number;
  /** Set when the file ends too early: from this line on it could not be read. */
  damagedFrom: number | null;
  /** The file has more than ITEMS_MAX. */
  more: boolean;
  table: TableRead | null;
  /** How 03/04/2026 was read, and one from the file when it could be read both ways. */
  dayFirst: boolean;
  unclearDate: string | null;
}

export interface ReadChoices { today: string; dayFirst?: boolean | undefined; roles?: Partial<TableRoles> | undefined }

export interface Step { text: string; done: boolean; /** Under the step: its own notes. */ more?: string }
/** The name of a checklist, for a task that has several. */
export interface StepsHead { head: string }
export interface Parts {
  /** The tool's id for it, when it has one that stays the same. */
  id?: string;
  title: string;
  body?: string;
  steps?: readonly (Step | StepsHead)[];
  /** Lines after the notes: links, people. */
  extra?: readonly string[];
  list?: string;
  done?: boolean;
  archived?: boolean;
  due?: ReadDay | null;
  /** A date that is not one day, in the words of the file. */
  dueWords?: string;
  priority?: string;
  labels?: readonly string[];
  people?: readonly string[];
  lost?: Lost;
}

/** Collects what one file holds. Every tool's reader hands its tasks here, so all of them are cleaned the same way. */
export class Basket {
  readonly out: Brought;
  private readonly keys = new Set<string>();
  private readonly same = new Map<string, number>();
  constructor(tool: Tool, name: string, dayFirst: boolean) {
    this.out = {
      tool, name: cutTo(oneLine(name), 100).trim(), items: [], lists: [], kinds: new Map(), left: [], columnsLeft: [], people: 0, dateWords: 0,
      damagedFrom: null, more: false, table: null, dayFirst, unclearDate: null,
    };
  }
  leave(title: string, reason: LeftReason): void { this.out.left.push({ title: cutTo(oneLine(title), 120), reason }); }

  add(p: Parts): void {
    const { out } = this, whole = oneLine(p.title);
    if (!whole) { this.leave(p.body ?? "", "untitled"); return; }
    const list = cutTo(oneLine(p.list ?? ""), 100).trim();
    const key = this.keyOf(p.id, whole, list);
    if (this.keys.has(key)) { this.leave(whole, "twice"); return; }
    this.keys.add(key);
    const lost: Lost = { ...p.lost };
    let title = whole, body = lines(p.body ?? "");
    if (whole.length > TITLE_MAX) {
      title = `${cutTo(whole, TITLE_MAX - 1).replace(/\s+\S*$/, "")}…`;
      body = body ? `${whole}\n\n${body}` : whole;
    }
    const people = [...new Set((p.people ?? []).map((n) => cutTo(oneLine(n), 80)).filter(Boolean))].slice(0, 20);
    const dueWords = cutTo(oneLine(p.dueWords ?? ""), 120);
    const extra = [...(p.extra ?? []), ...(people.length ? [`People: ${people.join(", ")}`] : []), ...(dueWords ? [`Due: ${dueWords}`] : [])];
    const steps = (p.steps ?? []).flatMap((s, i) => {
      if ("head" in s) return [...(i ? [""] : []), oneLine(s.head)];
      const text = oneLine(s.text);
      return text ? [`- [${s.done ? "x" : " "}] ${text}`, ...(s.more?.trim() ? lines(s.more).trim().split("\n").map((l) => `  ${l}`) : [])] : [];
    });
    const notes = [body, steps.join("\n"), extra.join("\n")].filter((x) => x.trim()).join("\n\n");
    if (notes.length > NOTES_MAX) lost.cut = 1;
    if (p.due?.timed) lost.times = 1;
    if (people.length) out.people++;
    if (dueWords) out.dateWords++;
    if (list && !out.lists.includes(list)) out.lists.push(list);
    out.items.push({
      key, title, notes: cutTo(notes, NOTES_MAX), list, done: !!p.done, archived: !!p.archived, due: p.due?.day ?? null,
      priority: cutTo(oneLine(p.priority ?? ""), 60), labels: (p.labels ?? []).map(oneLine).filter(Boolean).slice(0, 100), lost,
    });
  }

  /** By the tool's own id. Without one, by what the row says and which one of the same rows it is, so the same file again is known. */
  private keyOf(id: string | undefined, title: string, list: string): string {
    const { tool } = this.out;
    if (id && tool === "mini" && /^[A-Za-z0-9_-]{1,64}$/.test(id)) return `mini:${id}`;
    if (id) return `${tool}:${markOf(id)}`;
    const mark = markOf(`${title.toLowerCase()}\n${list.toLowerCase()}`), nth = (this.same.get(mark) ?? 0) + 1;
    this.same.set(mark, nth);
    return `${tool}:row:${mark}${nth > 1 ? `:${nth}` : ""}`;
  }
}

/** Only the counts that are not 0. */
export const some = (l: Lost): Lost => Object.fromEntries(Object.entries(l).filter(([, n]) => (n ?? 0) > 0));
