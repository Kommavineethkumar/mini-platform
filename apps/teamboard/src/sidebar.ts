// "My tasks" in the shell's sidebar (CONTRACT § 3.4, capability `shell.sidebar`): one entry per open task assigned to me in this
// workspace, due date as the time and in the subtitle. The shell draws them; picking one sends `sidebar.activate` back here.
import { mini } from "@mini/sdk";
import type { SidebarEntry } from "@mini/sdk";
import { bare, dayString, dueInfo } from "./core";
import type { Ctx, MyTask } from "./core";
import type { BoardApi } from "./portal";
import { openRowTask, publishMine } from "./openTasks";
import type { PressAnswer } from "./openTasks";

/** Noon of a `YYYY-MM-DD` day in local time, in ms: what the Day layout places the entry at. */
export function dueTime(due: string): number {
  const [y, m, d] = due.split("-").map(Number);
  return new Date(y!, m! - 1, d!, 12).getTime();
}

/** The entries for the tasks that are mine, open, and in this workspace (so picking one can open it here). */
export function sidebarEntries(tasks: MyTask[], workspaceId: string, today: string): SidebarEntry[] {
  return tasks
    .filter((t) => !t.done && t.workspaceId === workspaceId)
    .map((t) => {
      const due = dueInfo(t.due, today);
      const where = t.scope.project?.name ?? t.scope.workspace.name;
      const e: SidebarEntry = {
        id: t.id,
        kind: "task",
        title: t.title,
        subtitle: [where, t.columnName, due?.label].filter(Boolean).join(" · "),
        openedAt: t.createdAt,
        state: due?.tone === "overdue" ? { badge: "!" } : undefined,
      };
      if (t.due) e.lastActiveAt = dueTime(t.due);
      return e;
    });
}

const thisView = (): string | undefined => { try { return mini.view.instance; } catch { return undefined; } };

let off = false; // the host does not provide `shell.sidebar` (yet) or it was not granted: stop asking
let last = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let lastKey = "";
let syncVersion = 0;

/** Publishes my open tasks. Quiet when the host has no sidebar capability; at most one call per few seconds unless `force`. */
export function publishSidebar(tasks: MyTask[], ctx: Ctx): Promise<void> {
  if (off) return Promise.resolve();
  syncVersion++;
  const entries = sidebarEntries(tasks, bare(ctx.workspace), dayString(new Date()));
  const key = JSON.stringify(entries);
  if (key === lastKey) return Promise.resolve();
  // Not `sidebar.set`: the rows of open tasks and what each view says it shows stay as they are.
  return publishMine(mini.sidebar, thisView(), entries).then(
    () => { lastKey = key; },
    (e: { code?: string }) => { if (e?.code === "capability_not_declared" || e?.code === "capability_not_granted" || e?.code === "not_supported" || e?.code === "not_found") off = true; },
  );
}

/** Reads my tasks and publishes them. Debounced: call it after changes; `force` skips the wait. */
export function syncSidebar(api: BoardApi, ctx: Ctx, force = false): Promise<void> {
  if (off) return Promise.resolve();
  const version = ++syncVersion;
  const run = async () => {
    if (version !== syncVersion) return;
    last = Date.now();
    try {
      const tasks = await api.orgTasks({ assignee: "me" });
      if (version === syncVersion) await publishSidebar(tasks, ctx);
    } catch { /* the panel shows errors; the sidebar just stays as it was */ }
  };
  if (timer) clearTimeout(timer);
  const wait = force ? 400 : Math.max(0, 15_000 - (Date.now() - last));
  return new Promise((resolve) => { timer = setTimeout(() => void run().then(resolve), wait); });
}

/**
 * Answers `sidebar.activate` for my tasks' rows: calls `open` with the task id; an explicit refusal is not reported as opened, and
 * `{another}` asks Mini for a second view. Rows of other open tasks (`open:`) are openTasks.ts's.
 */
export function onSidebarActivate(open: (taskId: string) => boolean | undefined | PressAnswer | Promise<PressAnswer>): () => void {
  try {
    return mini.sidebar.on("activate", ({ id }) => {
      if (openRowTask(id) !== null) return undefined;
      const r = open(id); // an answer that waits for the portal is a promise
      return typeof r === "object" ? r : { opened: r !== false };
    });
  } catch {
    return () => {};
  }
}

/** The same for a view that shows no task itself (My tasks): pressing an `open:` row calls `open`, closing one takes it away. */
export function onOpenRow(open: (taskId: string) => void): () => void {
  try {
    const offs = [
      mini.sidebar.on("activate", ({ id }) => {
        const task = openRowTask(id);
        if (task === null) return undefined;
        open(task);
        return { opened: true };
      }),
      mini.sidebar.on("close", async ({ id }) => {
        if (openRowTask(id) === null) return undefined;
        await mini.sidebar.remove([id]);
        return { closed: true };
      }),
    ];
    return () => { for (const off of offs) off(); };
  } catch {
    return () => {};
  }
}

/** Test hook: forget what was published and whether the host refused. */
export function resetSidebarState(): void {
  syncVersion++; off = false; last = 0; lastKey = ""; if (timer) clearTimeout(timer); timer = undefined;
}
