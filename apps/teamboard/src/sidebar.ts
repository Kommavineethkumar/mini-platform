// "My tasks" in the shell's sidebar (CONTRACT § 3.4, capability `shell.sidebar`): one entry per open task assigned to me in this
// workspace, due date as the time and in the subtitle. The shell draws them; picking one sends `sidebar.activate` back here.
import { mini } from "@mini/sdk";
import type { SidebarEntry } from "@mini/sdk";
import { bare, dayString, dueInfo } from "./core";
import type { Ctx, MyTask } from "./core";
import type { BoardApi } from "./portal";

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

let off = false; // the host does not provide `shell.sidebar` (yet) or it was not granted: stop asking
let last = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let lastKey = "";
let syncVersion = 0;
let publication = 0;
let publishing = Promise.resolve();
let visit = 0;
let stopContext: (() => void) | undefined;

const keyOf = (ctx: Ctx) => JSON.stringify([ctx.account, ctx.org, ctx.workspace, ctx.project]);
function sidebarContext(): Ctx | undefined {
  try { return mini.context; } catch { return undefined; }
}

function watchSidebarContext() {
  const initial = sidebarContext();
  if (initial && !stopContext) {
    let key = keyOf(initial);
    stopContext = mini.on("context", context => {
      const next = keyOf(context);
      if (next === key) return;
      key = next;
      visit++;
      syncVersion++;
      lastKey = "";
    });
  }
  return initial;
}

/** Publishes my open tasks. Quiet when the host has no sidebar capability; at most one call per few seconds unless `force`. */
export function publishSidebar(tasks: MyTask[], ctx: Ctx): Promise<void> {
  if (off) return Promise.resolve();
  const active = watchSidebarContext();
  const scope = keyOf(ctx);
  if (active && keyOf(active) !== scope) return Promise.resolve();
  syncVersion++;
  const exact = ++publication, fromVisit = visit;
  const current = () => {
    const shown = sidebarContext();
    return fromVisit === visit && (shown ? keyOf(shown) === scope : !active);
  };
  const entries = sidebarEntries(tasks, bare(ctx.workspace), dayString(new Date()));
  const key = JSON.stringify([scope, entries]);
  // Compare to the last settled list only after an older set has finished.
  publishing = publishing.then(async () => {
    if (off || exact !== publication || !current() || key === lastKey) return;
    try {
      await mini.sidebar.set(entries);
      if (current()) lastKey = key;
    } catch (e) {
      if (!current()) return;
      lastKey = "";
      const code = (e as { code?: string } | null)?.code;
      if (code === "capability_not_declared" || code === "capability_not_granted" || code === "not_supported" || code === "not_found") off = true;
    }
  });
  return publishing;
}

/** Reads my tasks and publishes them. Debounced: call it after changes; `force` skips the wait. */
export function syncSidebar(api: BoardApi, ctx: Ctx, force = false): Promise<void> {
  if (off) return Promise.resolve();
  const active = watchSidebarContext();
  if (active && keyOf(active) !== keyOf(ctx)) return Promise.resolve();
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

/** Answers `sidebar.activate`: calls `open` with the task id; an explicit refusal is not reported as opened. */
export function onSidebarActivate(open: (taskId: string) => boolean | undefined): () => void {
  try {
    return mini.sidebar.on("activate", ({ id }) => ({ opened: open(id) !== false }));
  } catch {
    return () => {};
  }
}

/** Test hook: forget what was published and whether the host refused. */
export function resetSidebarState(): void {
  syncVersion++; visit++; publication++; off = false; last = 0; lastKey = "";
  publishing = Promise.resolve();
  stopContext?.(); stopContext = undefined;
  if (timer) clearTimeout(timer); timer = undefined;
}
