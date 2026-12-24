// Tasks out of a file another tool made, whatever the tool: a Trello board, a CSV from Asana, Todoist, Jira, Linear, GitHub or
// a spreadsheet, a Google Tasks or Microsoft To Do list, and Board's own CSV. Pure, and nothing in the file is followed or run.
//
// The shapes below are written from memory of what each tool exports (December 2026), so every one is read leniently: a field
// that is missing or of another kind is left out, never an error.
import { FileRefusal, megabytes } from "@mini/bring/text";
import { Basket, type Brought, ITEMS_MAX, type ReadChoices, some, TEXT_MAX } from "./bringBasket";
import { readDay } from "./bringDates";
import { tableTasks } from "./bringTable";
import { cutTo, oneLine, plainOfHtml, webAddress } from "./bringText";

/** Said when nothing in the file is a task. */
export const NOT_TASKS = "There are no tasks in this file that Board can read. Choose a board file from Trello, or a CSV file with a column for the task’s name.";
const refuse = (why: string): FileRefusal => new FileRefusal(why, "damaged");

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Rec) : null);
const recs = (v: unknown): Rec[] => (Array.isArray(v) ? v.map(rec).filter((x): x is Rec => x !== null) : []);
/** A field of its own, never one that every object has. */
const own = (r: Rec | null, key: string): unknown => (r && Object.hasOwn(r, key) ? r[key] : undefined);
const text = (r: Rec | null, ...keys: string[]): string => {
  for (const k of keys) {
    const v = own(r, k);
    if (typeof v === "string" && v.trim()) return v;
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
  }
  return "";
};
const number = (r: Rec | null, key: string): number => { const v = own(r, key); return typeof v === "number" && Number.isFinite(v) ? v : 0; };
const byPlace = (a: Rec, b: Rec): number => number(a, "pos") - number(b, "pos");

const isTrello = (r: Rec): boolean => Array.isArray(own(r, "cards")) && Array.isArray(own(r, "lists"));

/** A Trello board: menu, Print, export and share, Export as JSON. */
function trello(board: Rec, c: ReadChoices): Brought {
  const b = new Basket("trello", text(board, "name"), true);
  const lists = new Map(recs(own(board, "lists")).sort(byPlace).map((l, i) => [text(l, "id"), { name: text(l, "name"), closed: own(l, "closed") === true, at: i }]));
  // A card names its labels itself; one that gives only their ids is looked up among the board's.
  const labelRecs = new Map(recs(own(board, "labels")).map((l) => [text(l, "id"), l]));
  const labelsOf = (card: Rec): Rec[] => {
    const named = recs(own(card, "labels")), ids = own(card, "idLabels");
    return named.length || !Array.isArray(ids) ? named : ids.flatMap((id) => (typeof id === "string" ? labelRecs.get(id) ?? [] : [])) as Rec[];
  };
  const people = new Map(recs(own(board, "members")).map((m) => [text(m, "id"), text(m, "fullName", "username")]));
  const checklists = new Map<string, Rec[]>();
  for (const l of recs(own(board, "checklists")).sort(byPlace)) {
    const card = text(l, "idCard"), those = checklists.get(card);
    if (those) those.push(l); else checklists.set(card, [l]);
  }
  const placeOf = (r: Rec): number => lists.get(text(r, "idList"))?.at ?? lists.size;
  const cards = recs(own(board, "cards")).sort((x, y) => placeOf(x) - placeOf(y) || byPlace(x, y));
  if (cards.length > ITEMS_MAX) b.out.more = true;
  for (const card of cards.slice(0, ITEMS_MAX)) {
    const list = lists.get(text(card, "idList"));
    const checks = checklists.get(text(card, "id")) ?? recs(own(card, "checklists"));
    // Several checklists keep their names, as a line above the steps of each.
    const steps = checks.flatMap((l) => [...(checks.length > 1 ? [{ head: text(l, "name") }] : []),
      ...recs(own(l, "checkItems")).sort(byPlace).map((i) => ({ text: text(i, "name"), done: text(i, "state") === "complete" }))]);
    const badges = rec(own(card, "badges"));
    const files = recs(own(card, "attachments")), links = files.filter((f) => own(f, "isUpload") !== true).flatMap((f) => {
      const url = webAddress(text(f, "url")), name = cutTo(oneLine(text(f, "name")), 120);
      return url ? [name && name !== url ? `${name}: ${url}` : url] : [];
    });
    const due = readDay(text(card, "due"), { today: c.today, dayFirst: true, moments: true });
    b.add({
      id: text(card, "id"), title: text(card, "name"), body: text(card, "desc"), steps, extra: links,
      list: list?.name ?? "", done: own(card, "dueComplete") === true, archived: own(card, "closed") === true || !!list?.closed,
      due, labels: labelsOf(card).map((l) => text(l, "name", "color").replaceAll("_", " ")),
      people: (Array.isArray(own(card, "idMembers")) ? (own(card, "idMembers") as unknown[]) : []).flatMap((id) => (typeof id === "string" ? people.get(id) ?? [] : [])),
      lost: some({ comments: number(badges, "comments"), files: files.length - links.length || (files.length ? 0 : number(badges, "attachments")), starts: text(card, "start") ? 1 : 0, fields: recs(own(card, "customFieldItems")).length ? 1 : 0 }),
    });
  }
  // The order of the lists on the board, not of the first card in each.
  const order = new Map([...lists.values()].map((l) => [cutTo(oneLine(l.name), 100).trim(), l.at]));
  b.out.lists.sort((x, y) => (order.get(x) ?? 0) - (order.get(y) ?? 0));
  return b.out;
}

const isGitHub = (r: Rec): boolean => typeof own(r, "number") === "number" && typeof own(r, "state") === "string" && typeof own(r, "title") === "string";
/** Issues as `gh issue list --json …` or GitHub's API writes them: a plain list. */
function github(issues: Rec[]): Brought {
  const b = new Basket("github", "", true);
  b.out.more = issues.length > ITEMS_MAX;
  for (const i of issues.slice(0, ITEMS_MAX)) {
    const title = text(i, "title"), url = webAddress(text(i, "html_url", "url"));
    if (own(i, "pull_request") !== undefined) { b.leave(title, "pull"); continue; }
    const closed = text(i, "state").toLowerCase() === "closed", reason = text(i, "stateReason", "state_reason").toLowerCase();
    const comments = own(i, "comments");
    b.add({
      id: url ?? `#${text(i, "number")} ${title}`, title, body: text(i, "body"), extra: url ? [`GitHub: ${url}`] : [],
      list: closed ? (reason === "not_planned" || reason === "duplicate" ? "Closed, not planned" : "Closed") : "Open",
      labels: (Array.isArray(own(i, "labels")) ? (own(i, "labels") as unknown[]) : []).map((l) => (typeof l === "string" ? l : text(rec(l), "name"))),
      people: recs(own(i, "assignees")).map((a) => text(a, "login", "name")),
      lost: some({ comments: typeof comments === "number" ? comments : Array.isArray(comments) ? comments.length : 0 }),
    });
  }
  return b.out;
}

const childrenOf = (r: Rec): Rec[] | null => { for (const k of ["tasks", "items", "value"]) if (Array.isArray(own(r, k))) return recs(own(r, k)); return null; };

/**
 * Lists of tasks. Google Tasks (Takeout, Tasks.json): `{items: [{title, items: [{title, status, due, parent}]}]}`. Microsoft To Do
 * has no export of its own; tools that make one write what its service answers: `[{displayName, tasks: [{title, status, body}]}]`.
 */
function listsOfTasks(root: unknown, c: ReadChoices): Brought | null {
  const top = rec(root);
  const rows = Array.isArray(root) ? recs(root) : top ? recs(own(top, "lists")).concat(childrenOf(top) ?? []) : [];
  const google = text(top, "kind").startsWith("tasks#") || rows.some((r) => text(r, "kind").startsWith("tasks#"));
  const microsoft = !google && rows.some((r) => own(r, "displayName") !== undefined || own(r, "dueDateTime") !== undefined || own(r, "importance") !== undefined);
  const lists = rows.filter((r) => childrenOf(r) !== null && !(google && text(r, "kind") === "tasks#task"));
  const listed = new Set(lists), loose = rows.filter((r) => !listed.has(r));
  const all = [...lists.map((l) => ({ name: text(l, "displayName", "title", "name"), tasks: childrenOf(l) ?? [] })), ...(loose.length ? [{ name: "", tasks: loose }] : [])];
  if (!all.some((l) => l.tasks.some((t) => text(t, "title", "name", "subject", "content")))) return null;
  // One list is the whole file, so its name is the file's and not a place in it.
  const only = all.length === 1 ? all[0] : undefined;
  const b = new Basket(google ? "google" : microsoft ? "microsoft" : "table", only?.name || text(top, "title", "name"), true);
  let seen = 0;
  for (const l of all) {
    const under = new Map<string, Rec[]>(), ids = new Set(l.tasks.map((t) => text(t, "id")).filter(Boolean));
    const parentOf = (t: Rec): string => { const p = google ? text(t, "parent") : ""; return p && p !== text(t, "id") && ids.has(p) ? p : ""; };
    for (const t of l.tasks) { const p = parentOf(t), those = under.get(p); if (those) those.push(t); else if (p) under.set(p, [t]); }
    for (const t of l.tasks) {
      if (own(t, "deleted") === true || parentOf(t)) continue;
      if (seen++ >= ITEMS_MAX) { b.out.more = true; break; }
      const status = text(t, "status").toLowerCase(), body = rec(own(t, "body"));
      const isDone = (x: Rec): boolean => own(x, "completed") === true || own(x, "done") === true || /^(completed|done|closed)$/i.test(text(x, "status"));
      const due = text(rec(own(t, "dueDateTime")), "dateTime") || text(t, "due", "dueDate", "due_date");
      const day = readDay(due, { today: c.today, dayFirst: true });
      const words = body ? text(body, "content") : text(t, "notes", "description", "body", "note");
      const importance = text(t, "importance", "priority").toLowerCase();
      const links = recs(own(t, "links")).flatMap((x) => webAddress(text(x, "link", "url")) ?? []);
      const labels = ["labels", "categories", "tags"].map((k) => own(t, k)).find(Array.isArray) as unknown[] | undefined;
      b.add({
        id: text(t, "id"), title: text(t, "title", "name", "subject", "content"),
        body: (body && text(body, "contentType") === "html") ? plainOfHtml(words) : words, extra: links,
        steps: [...(under.get(text(t, "id")) ?? []), ...recs(own(t, "checklistItems")), ...recs(own(t, "subtasks"))]
          .map((s) => ({ text: text(s, "title", "displayName", "name", "content"), done: isDone(s) || own(s, "isChecked") === true, more: text(s, "notes") })),
        // Google says "needsAction" for everything that is not done: that is no place on a board.
        list: only || google ? (status === "inprogress" ? "In progress" : only ? "" : l.name) : l.name, done: isDone(t),
        due: day ? { day: day.day, timed: false } : null, ...(due && !day ? { dueWords: due } : {}),
        priority: importance === "normal" ? "" : importance, labels: (labels ?? []).map((x) => (typeof x === "string" ? x : text(rec(x), "name", "title"))),
        lost: some({ files: own(t, "hasAttachments") === true ? 1 : 0 }),
      });
    }
  }
  return b.out;
}

/** The tasks in a file's text. Throws a FileRefusal with words for the person when there are none to read. */
export function readTasks(raw: string, name: string, c: ReadChoices): Brought {
  if (raw.length > TEXT_MAX) throw new FileRefusal(`This file is larger than ${megabytes(TEXT_MAX)}.`, "too-big");
  const start = raw.slice(0, 200).replace(/^\ufeff/, "").trimStart()[0];
  let out: Brought | null;
  if (start === "{" || start === "[") {
    let root: unknown;
    try { root = JSON.parse(raw.replace(/^\ufeff/, "")); }
    catch { throw refuse("This file is damaged or cut off, so it could not be read. Export it again, then choose the new file."); }
    const board = rec(root), rows = recs(root);
    out = board && isTrello(board) ? trello(board, c) : rows.length && rows.every(isGitHub) ? github(rows) : listsOfTasks(root, c);
  } else {
    out = tableTasks(raw, name, c);
  }
  if (!out || (!out.items.length && !out.left.length && !out.table?.open)) throw refuse(NOT_TASKS);
  return out;
}
