// `mini.sidebar`: publish entries to Mini's sidebar (CONTRACT § 3.4) and answer what the person does with them.
//
//   await mini.sidebar.set([{ id: "c1", kind: "chat", title: "Plan the launch", lastActiveAt: Date.now() }]);
//   mini.sidebar.on("activate", ({ id }) => openChat(id));      // or mini.on("sidebar.activate", …)
//
// The sidebar is drawn by Mini; apps only publish entries (per workspace, at most 500, kept by the host).
// The person's clicks reach the app as `command`s on its best open view; the shell opens the main view first.
import type { CapCaller } from "./caps";

export type SidebarEntryKind = "tab" | "task" | "session" | "chat" | "run" | "item";

export interface SidebarEntry {
  /** Unique within the app. */
  id: string;
  kind: SidebarEntryKind;
  title: string;
  subtitle?: string;
  /** `data:` URL (SVG/PNG, ≤ 8 KB) or a path inside the app's package. */
  icon?: string;
  /** Tabs: the page URL (shown as the domain). */
  url?: string;
  /** Arc folder / Stacks pile. */
  group?: { id: string; title: string; color?: string };
  /** Opener (lineage); agent tabs nest under their chat. */
  parentId?: string;
  pinned?: boolean;
  /** Milliseconds. Day places entries on its time spine. */
  openedAt?: number;
  lastActiveAt?: number;
  /** Hidden until then; Day's "Later" section. */
  snoozedUntil?: number;
  state?: { active?: boolean; loading?: boolean; audible?: boolean; agent?: boolean; unread?: boolean; badge?: number | string };
  /** `data:` URL ≤ 64 KB (Stacks piles). */
  thumbnail?: string;
  /** A live mini-chart on the row: 2 to 60 numbers (not negative); the top of the box is `max` (default the largest). */
  spark?: { values: number[]; max?: number; tint?: "accent" | "ok" | "warn" | "danger"; label?: string };
  order?: number;
  /** `true`: this row holds private data and is shown as a neutral placeholder while Mini is locked or Presenting. `false`: it may show. Absent: follows the app's `shell.sidebar` `privacy` declaration (`private` or nothing = public). */
  private?: boolean;
  /** Context menu items; picking one sends `sidebar.action {id, action}`. */
  actions?: { id: string; label: string; destructive?: boolean }[];
}

export interface SidebarCommandArgs {
  activate: { id: string };
  close: { id: string };
  snooze: { id: string; until: number };
  move: { id: string; groupId?: string; order?: number };
  action: { id: string; action: string };
}
export type SidebarCommand = keyof SidebarCommandArgs;
export const SIDEBAR_COMMANDS: readonly SidebarCommand[] = ["activate", "close", "snooze", "move", "action"];

export interface MiniSidebar {
  /** Replace all of this app's entries in the current workspace. */
  set(entries: SidebarEntry[]): Promise<number>;
  /** Add or replace entries by `id`. */
  upsert(entries: SidebarEntry[]): Promise<number>;
  remove(ids: string[]): Promise<number>;
  /** This app's own entries. */
  list(): Promise<SidebarEntry[]>;
  /**
   * Answer `sidebar.<command>`. Several listeners may listen to one command; the first that returns a value
   * other than `undefined` supplies the `commandResult` output. Returns an unsubscribe function.
   */
  on<K extends SidebarCommand>(command: K, fn: (args: SidebarCommandArgs[K]) => unknown): () => void;
}

type Handle = (actionId: string, fn: (input: unknown) => unknown) => () => void;

/** Is `name` a sidebar command (`sidebar.activate` …) rather than the host event `sidebar.changed`? */
export function sidebarCommandOf(name: string): SidebarCommand | null {
  if (!name.startsWith("sidebar.")) return null;
  const c = name.slice(8) as SidebarCommand;
  return SIDEBAR_COMMANDS.includes(c) ? c : null;
}

export function makeSidebar(c: CapCaller, handle: Handle): MiniSidebar {
  const listeners = new Map<SidebarCommand, Set<(args: any) => unknown>>();
  const unhandle = new Map<SidebarCommand, () => void>();
  return {
    async set(entries) { const r = await c.cap<{ count?: number }>("shell.sidebar", "set", { entries }); return r?.count ?? entries.length; },
    async upsert(entries) { const r = await c.cap<{ count?: number }>("shell.sidebar", "upsert", { entries }); return r?.count ?? 0; },
    async remove(ids) { const r = await c.cap<{ count?: number }>("shell.sidebar", "remove", { ids }); return r?.count ?? 0; },
    async list() { const r = await c.cap<{ entries?: SidebarEntry[] }>("shell.sidebar", "list", {}); return r?.entries ?? []; },
    on(command, fn) {
      let set = listeners.get(command);
      if (!set) {
        const s = (set = new Set());
        listeners.set(command, s);
        unhandle.set(command, handle(`sidebar.${command}`, async (args) => {
          let out: unknown;
          for (const l of [...s]) {
            const r = await l(args ?? {});
            if (out === undefined && r !== undefined) out = r;
          }
          return out ?? { ok: true };
        }));
      }
      set.add(fn);
      return () => {
        const s = listeners.get(command);
        if (!s) return;
        s.delete(fn);
        if (!s.size) { listeners.delete(command); unhandle.get(command)?.(); unhandle.delete(command); }
      };
    },
  };
}
