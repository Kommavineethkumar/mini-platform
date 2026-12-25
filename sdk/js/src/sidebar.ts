// `mini.sidebar`: publish entries to Mini's sidebar (CONTRACT § 3.4) and answer what the person does with them.
//
//   await mini.sidebar.set([{ id: "c1", kind: "chat", title: "Plan the launch", lastActiveAt: Date.now() }]);
//   mini.sidebar.on("activate", ({ id }) => openChat(id));      // or mini.on("sidebar.activate", …)
//
// The sidebar is drawn by Mini; apps only publish entries (per workspace, at most 500, kept by the host).
// The person's clicks reach the app as `command`s on its best open view; the shell opens the main view first.
import type { CapCaller } from "./caps";

import type { SidebarEntry } from "@mini/types";
export type { SidebarEntry, SidebarEntryKind } from "@mini/types";

export interface SidebarCommandArgs {
  /** `kin` (Labs, Kin): the person pressed Open on a closed relative in a pulled thread, so `id` may no longer be a row (CONTRACT § 3.4). */
  activate: { id: string; kin?: boolean };
  close: { id: string };
  snooze: { id: string; until: number };
  move: { id: string; groupId?: string; order?: number };
  action: { id: string; action: string };
  /** The plus on the app's own row, offered when its `shell.sidebar` capability has `create` ("New board"). */
  create: Record<string, never>;
}
export type SidebarCommand = keyof SidebarCommandArgs;
export const SIDEBAR_COMMANDS: readonly SidebarCommand[] = ["activate", "close", "snooze", "move", "action", "create"];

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
   * other than `undefined` supplies the `commandResult` output. A view that is at work on something else answers `activate` or
   * `create` with `{another: params}`: Mini opens another view of the app on those params and this one goes on hidden. With a
   * `context` too, `{another: params, context}`, it opens in that context, in a pane beside.
   * Returns an unsubscribe function.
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

/** The row this view shows, of the ones it marks active: a row that names its view counts only for that view. */
const shownIn = (rows: readonly SidebarEntry[], me: string | undefined): string | undefined => {
  const active = rows.filter((e) => e.state?.active);
  return (active.find((e) => !!e.ownerInstance && e.ownerInstance === me) ?? active.find((e) => !e.ownerInstance))?.id;
};

/**
 * Two views of one app publish one list between them, so an active mark alone cannot say which view shows the row. Each view
 * therefore tells the shell its own (`sidebar.shows`), only when it changes, and nothing until it first marks a row.
 */
function makeShows(tell: (id: string | null) => void, me: () => string | undefined) {
  let shown: string | null = null;
  const say = (id: string | null) => { if (id !== shown) { shown = id; tell(id); } };
  return {
    set: (rows: readonly SidebarEntry[]) => say(shownIn(rows, me()) ?? null),
    upsert: (rows: readonly SidebarEntry[]) => {
      const id = shownIn(rows, me());
      if (id !== undefined) say(id);
      else if (rows.some((e) => e.id === shown)) say(null);
    },
    remove: (ids: readonly string[]) => { if (shown !== null && ids.includes(shown)) say(null); },
  };
}

export function makeSidebar(c: CapCaller, handle: Handle, tell: (id: string | null) => void = () => {}, me: () => string | undefined = () => undefined): MiniSidebar {
  const shows = makeShows(tell, me);
  type Listener = (args: any) => unknown;
  const listeners = new Map<SidebarCommand, Set<Listener>>();
  const unhandle = new Map<SidebarCommand, () => void>();
  return {
    async set(entries) { shows.set(entries); const r = await c.cap<{ count?: number }>("shell.sidebar", "set", { entries }); return r?.count ?? entries.length; },
    async upsert(entries) { shows.upsert(entries); const r = await c.cap<{ count?: number }>("shell.sidebar", "upsert", { entries }); return r?.count ?? 0; },
    async remove(ids) { shows.remove(ids); const r = await c.cap<{ count?: number }>("shell.sidebar", "remove", { ids }); return r?.count ?? 0; },
    async list() { const r = await c.cap<{ entries?: SidebarEntry[] }>("shell.sidebar", "list", {}); return r?.entries ?? []; },
    on(command, fn) {
      let set = listeners.get(command);
      if (!set) {
        const s = new Set<Listener>();
        set = s;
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
