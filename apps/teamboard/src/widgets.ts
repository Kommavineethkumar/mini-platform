// Dashboard widgets (CONTRACT § 3.7): "Due soon" and "My open tasks" on the board of the current workspace (or
// project). Pure: the worker fetches the board and hands it here. No imports beyond core: it is bundled into worker.js.
import { assigneeKind, assigneeName, boardDoneColumn, dayString, dueInfo } from "./core";
import type { BoardData, Task } from "./core";
import { lengthWords } from "./todayPicks";
import type { ListedToday } from "./todayPicks";

export const APP_ID = "dev.mini.teamboard";

type Tint = "accent" | "agent" | "ok" | "warn" | "danger";
export interface TaskWidget {
  kind: "list" | "empty"; title: string; subtitle?: string; updatedAt: number;
  items?: { id: string; title: string; subtitle?: string; badge?: string; tint?: Tint; icon: string; open: { app: string; view: string; params: { task: string } } }[];
  footer?: { text: string; open: { app: string; view: string; params?: { plan: "today" } } };
  empty?: { text: string };
  /** Counts only, never a title: shown in the menu bar, whoever is looking (CONTRACT § 3.7). */
  glance?: { text: string; icon: string };
}

/** The configured Done column (else last) is its "done" column (as the portal says, `MyTask.done`). */
export const isDone = (t: Task, data: BoardData) => boardDoneColumn(data.board) === t.column;

const tintOf = (tone: string | undefined): Tint | undefined => (tone === "overdue" ? "danger" : tone === "today" ? "warn" : tone === "soon" ? "accent" : undefined);
const DAY = 86_400_000;
const clampInt = (v: unknown, def: number, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.floor(v))) : def);

function item(t: Task, data: BoardData, today: string, who: boolean) {
  const d = dueInfo(t.due, today);
  const column = data.board.columns.find((c) => c.id === t.column)?.name ?? t.column;
  const sub = [column, who && assigneeKind(t) ? assigneeName(t) : ""].filter(Boolean).join(" · ");
  return { id: t.id, title: t.title, ...(sub ? { subtitle: sub } : {}), ...(d ? { badge: d.label.replace(/^Due /, "") } : {}), ...(tintOf(d?.tone) ? { tint: tintOf(d?.tone) } : {}), icon: "kanban", open: { app: APP_ID, view: "main", params: { task: t.id } } };
}

const footer = (text: string) => ({ text, open: { app: APP_ID, view: "main" } });
const where = (data: BoardData) => data.board.project?.name ?? data.board.workspace?.name ?? undefined;

/** Open tasks due within `days` (overdue first, then soonest), anyone's. */
export function dueSoonWidget(data: BoardData, input: { days?: number; limit?: number } | undefined, now = Date.now()): TaskWidget {
  const days = clampInt(input?.days, 7, 1, 60), limit = clampInt(input?.limit, 6, 1, 20);
  const today = dayString(new Date(now));
  const until = dayString(new Date(now + days * DAY));
  const due = data.tasks.filter((t) => t.due && !isDone(t, data) && t.due <= until).sort((a, b) => a.due!.localeCompare(b.due!) || a.order - b.order);
  const base = { title: "Due soon", subtitle: where(data), updatedAt: now };
  if (!due.length) return { ...base, kind: "empty", empty: { text: days === 1 ? "Nothing due in the next day." : `Nothing due in the next ${days} days.` } };
  const overdue = due.filter((t) => t.due! < today).length;
  return {
    ...base, kind: "list", items: due.slice(0, limit).map((t) => item(t, data, today, true)),
    footer: footer(overdue ? `${overdue} overdue · ${due.length} due` : `${due.length} due in ${days} ${days === 1 ? "day" : "days"}`),
  };
}

/** Tasks assigned to me that are not done (the board already filtered by `assignee=me`). Due first, then board order. */
export function myOpenWidget(data: BoardData, input: { limit?: number } | undefined, now = Date.now()): TaskWidget {
  const limit = clampInt(input?.limit, 6, 1, 20);
  const today = dayString(new Date(now));
  const open = data.tasks.filter((t) => !isDone(t, data)).sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.order - b.order);
  const base = { title: "My open tasks", subtitle: where(data), updatedAt: now };
  if (!open.length) return { ...base, kind: "empty", empty: { text: "Nothing assigned to you is open. Nice." } };
  const overdue = open.filter((t) => t.due && t.due < today).length;
  return {
    ...base, kind: "list", items: open.slice(0, limit).map((t) => item(t, data, today, false)), footer: footer(`${open.length} open`),
    glance: { text: `${open.length} open${overdue ? `, ${overdue} overdue` : ""}`, icon: "kanban" },
  };
}

/** What the person picked for today, in their order (Labs: Plan today). What is done stays, and says so. */
export function todayWidget({ tasks }: { tasks: ListedToday[] }, on: boolean, now = Date.now()): TaskWidget {
  const base = { title: "Today's tasks", updatedAt: now };
  if (!on) return { ...base, kind: "empty", empty: { text: "Plan today is off. Turn it on in Settings › Labs." } };
  if (!tasks.length) return { ...base, kind: "empty", empty: { text: "Nothing is picked for today. On the board, open More, then Plan today." } };
  const done = tasks.filter((t) => t.done).length;
  return {
    ...base, kind: "list",
    items: tasks.map((t) => ({ id: t.id, title: t.title, subtitle: t.done ? "Done" : `${lengthWords(t.minutes)} · ${t.column}`, icon: t.done ? "check" : "kanban", open: { app: APP_ID, view: "main", params: { task: t.id } } })),
    footer: { text: `${done} of ${tasks.length} done`, open: { app: APP_ID, view: "main", params: { plan: "today" } } },
  };
}

/** What a widget shows outside an organisation workspace. */
export const notInOrganisation = (title: string, now = Date.now()): TaskWidget => ({ kind: "empty", title, updatedAt: now, empty: { text: "The team board lives in a team workspace. Switch to one to see its tasks." } });
/** A personal board that could not be read (Mini locked, or storage not granted): it exists, so the widget does not send you to an organisation. */
export const personalUnreadable = (title: string, now = Date.now()): TaskWidget => ({ kind: "empty", title, updatedAt: now, empty: { text: "Your board can't be read right now." } });
